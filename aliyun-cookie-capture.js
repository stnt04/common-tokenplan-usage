/**
 * aliyun-cookie-capture.js — 千问 Token Plan 控制台 Cookie「一键获取」（宿主半侧，ESM，零依赖）。
 *
 * 思路：
 *   1. 启动本机受控的 Edge / Chrome（独立临时 user-data-dir，不碰用户日常浏览器配置），
 *      用 `--remote-debugging-port=0` 打开千问控制台订阅页；
 *   2. 从 user-data-dir/DevToolsActivePort 读端口与浏览器级 WebSocket 路径，连上 CDP；
 *   3. 轮询 `Storage.getCookies`，按 RFC 6265 的 domain / path / secure / 过期规则组出
 *      「platform.qianwenai.com 会发送的整行 Cookie」（包含 HttpOnly，页面 JS 的
 *      document.cookie 拿不到）；
 *   4. 出现登录票据（login_qianwenai_ticket）或 Cookie 集合稳定后，把候选 Cookie 交给
 *      调用方注入的 validate（即现有 fetchAliyun）做真实接口校验；只有校验通过才返回；
 *   5. 无论成功、失败、取消还是超时，都关闭浏览器并清理临时目录。
 *
 * 安全约束：
 *   · Cookie 只通过返回值交给宿主写入 DSH 凭据库；本模块不打印 Cookie，也不把 Cookie 放进错误消息；
 *   · 浏览器只打开固定的千问控制台 URL（见 aliyun-fetch.js 的 ALI_CONSOLE）；
 *   · 临时配置目录使用系统临时目录下的随机目录，结束后删除；不读取任何现有浏览器 Cookie 数据库；
 *   · CDP 只连 127.0.0.1 上本次启动浏览器写出的临时端口。
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ALI_CONSOLE, cleanCookie } from "./aliyun-fetch.js";

export const CAPTURE_TIMEOUT_MS = 10 * 60 * 1000;
export const CAPTURE_POLL_INTERVAL_MS = 1500;
export const CAPTURE_PORT_TIMEOUT_MS = 20000;
export const CAPTURE_RETRY_VALIDATE_MS = 8000;
export const LOGIN_TICKET_COOKIE = "login_qianwenai_ticket";
export const ALI_CONSOLE_URL = ALI_CONSOLE;

function captureError(code, message) {
  const e = new Error(message);
  e.captureCode = code;
  return e;
}

function abortError() {
  const e = new Error("已取消获取 Cookie");
  e.name = "AbortError";
  e.captureCode = "cancelled";
  return e;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}

function delay(ms, signal) {
  return new Promise(function (resolve, reject) {
    if (signal && signal.aborted) { reject(abortError()); return; }
    let timer = null;
    const onAbort = function () { clearTimeout(timer); reject(abortError()); };
    timer = setTimeout(function () {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

// ── Cookie → Cookie 请求头（与浏览器对目标 URL 的发送规则一致）──────────────────

/** RFC 6265 domain-match：`.qianwenai.com` 匹配子域；host-only Cookie 只匹配精确主机。 */
export function cookieDomainMatches(cookieDomain, host) {
  const d = String(cookieDomain || "").replace(/^\./, "").trim().toLowerCase();
  const h = String(host || "").trim().toLowerCase();
  if (!d || !h) return false;
  return h === d || h.endsWith("." + d);
}

/** RFC 6265 path-match：`/` 匹配全部；`/home` 匹配 `/home` 与 `/home/...`，不匹配 `/homepage`。 */
export function cookiePathMatches(cookiePath, requestPath) {
  const p = String(cookiePath || "/");
  const rp = String(requestPath || "/");
  if (rp === p) return true;
  if (!rp.startsWith(p)) return false;
  if (p.endsWith("/")) return true;
  return rp.charAt(p.length) === "/";
}

/** Cookie 是否已过期（CDP：expires 为 Unix 秒；-1 / 非有限值 / session=true 表示会话 Cookie）。 */
export function isCookieExpired(cookie, nowMs) {
  if (!cookie || cookie.session === true) return false;
  const exp = cookie.expires;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp < 0) return false;
  return exp * 1000 <= (typeof nowMs === "number" ? nowMs : Date.now());
}

/** 把分区 Cookie（CHIPS）的 topLevelSite 归一成 origin 以便比较。 */
function sameTopLevelSite(cookie, origin) {
  const key = cookie && cookie.partitionKey;
  if (!key) return true;
  if (cookie.partitionKeyOpaque === true) return false;
  if (!key.topLevelSite) return false;
  let site = String(key.topLevelSite);
  try { site = new URL(site).origin; } catch (e) { site = site.replace(/\/$/, ""); }
  return site === origin;
}

/**
 * 从 CDP `Storage.getCookies` 返回的全部 Cookie 中，选出浏览器向 `url` 发送的那些，
 * 组成 `name=value; name2=value2` 的 Cookie 请求头。包含 HttpOnly Cookie。
 * 不修改入参；顺序按路径长度降序再按名字，保证结果稳定（服务端不依赖顺序）。
 */
export function cookieHeaderForUrl(cookies, url, nowMs) {
  const u = new URL(url);
  const secure = u.protocol === "https:";
  const host = u.hostname;
  const reqPath = u.pathname || "/";
  const now = typeof nowMs === "number" ? nowMs : Date.now();
  const list = Array.isArray(cookies) ? cookies : [];
  const selected = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || typeof c.name !== "string" || !c.name || typeof c.value !== "string") continue;
    if (!cookieDomainMatches(c.domain, host)) continue;
    if (!cookiePathMatches(c.path, reqPath)) continue;
    if (c.secure === true && !secure) continue;
    if (isCookieExpired(c, now)) continue;
    if (!sameTopLevelSite(c, u.origin)) continue;
    selected.push(c);
  }
  selected.sort(function (a, b) {
    const dp = String(b.path || "/").length - String(a.path || "/").length;
    if (dp !== 0) return dp;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  return selected.map(function (c) { return c.name + "=" + c.value; }).join("; ");
}

/** 是否出现千问控制台的登录票据（名为 login_qianwenai_ticket、非空、未过期、属于 qianwenai.com）。 */
export function hasQwenLoginTicket(cookies, nowMs) {
  const list = Array.isArray(cookies) ? cookies : [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || c.name !== LOGIN_TICKET_COOKIE) continue;
    if (typeof c.value !== "string" || !c.value.trim()) continue;
    if (!cookieDomainMatches(c.domain, "platform.qianwenai.com")) continue;
    if (isCookieExpired(c, nowMs)) continue;
    return true;
  }
  return false;
}

// ── 浏览器发现（只查找，不读取任何浏览器数据）──────────────────────────────────

function envUpper(env) {
  const out = {};
  if (!env) return out;
  for (const k of Object.keys(env)) {
    if (typeof env[k] === "string" && env[k]) out[k.toUpperCase()] = env[k];
  }
  return out;
}

/**
 * 返回候选浏览器可执行文件路径（按优先级去重，不检查是否存在）。
 * 支持 env.COMMON_TOKENPLAN_USAGE_BROWSER 覆盖（优先级最高）。
 */
export function browserCandidatePaths(opts) {
  const o = opts || {};
  const platform = o.platform || process.platform;
  const env = envUpper(o.env || process.env);
  const home = env.HOME || env.USERPROFILE || os.homedir();
  // 按目标平台拼接路径（离线测试可在任意宿主上模拟 win32 / darwin / linux）
  const joinFor = platform === "win32"
    ? function () { return path.win32.join.apply(path.win32, arguments); }
    : function () { return path.posix.join.apply(path.posix, arguments); };
  const out = [];
  const add = function (p) { if (p && out.indexOf(p) < 0) out.push(p); };
  if (env.COMMON_TOKENPLAN_USAGE_BROWSER) add(env.COMMON_TOKENPLAN_USAGE_BROWSER);
  if (platform === "win32") {
    const sources = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean);
    const rels = [
      ["Google", "Chrome", "Application", "chrome.exe"],
      ["Microsoft", "Edge", "Application", "msedge.exe"],
      ["Chromium", "Application", "chrome.exe"],
      ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
    ];
    for (const rel of rels) for (const base of sources) add(joinFor(base, ...rel));
  } else if (platform === "darwin") {
    add("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    add("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
    add("/Applications/Chromium.app/Contents/MacOS/Chromium");
    add("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser");
    if (home) {
      add(joinFor(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
      add(joinFor(home, "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"));
    }
  } else {
    // Linux：按 PATH 中各目录拼接常见命令名
    const names = ["google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable", "chromium", "chromium-browser", "brave-browser"];
    const pathSep = platform === "win32" ? ";" : ":";
    for (const dir of String(env.PATH || "").split(pathSep)) {
      if (!dir) continue;
      for (const n of names) add(joinFor(dir, n));
    }
    if (home) add(joinFor(home, ".local/bin/google-chrome"));
  }
  return out;
}

export function findBrowserCandidates(opts) {
  const o = opts || {};
  const exists = typeof o.fileExists === "function" ? o.fileExists : function (p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
  return browserCandidatePaths(o).filter(function (p) { return exists(p); });
}

// ── 极简 CDP 客户端（浏览器级 WebSocket，仅用 Node 自带 WebSocket）──────────────

function listen(ws, type, fn) {
  if (typeof ws.addEventListener === "function") ws.addEventListener(type, fn);
  else if (typeof ws.on === "function") ws.on(type, fn);
  else ws["on" + type] = fn;
}

/**
 * 连接浏览器级 DevTools WebSocket，返回 `{ send(method, params), close() }`。
 * wsFactory 可注入用于离线测试；默认用运行时全局 WebSocket（Node >= 22）。
 */
export function openCdpConnection(url, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || 8000;
  let ws;
  try {
    if (typeof o.wsFactory === "function") ws = o.wsFactory(url);
    else if (typeof globalThis.WebSocket === "function") ws = new globalThis.WebSocket(url);
    else throw new Error("当前运行时缺少 WebSocket（需要 Node 22+ / DSH 0.3.x）");
  } catch (e) {
    return Promise.reject(captureError("browser", "无法连接受控浏览器：" + ((e && e.message) || String(e))));
  }
  if (!ws) return Promise.reject(captureError("browser", "无法连接受控浏览器：WebSocket 未创建"));
  return new Promise(function (resolve, reject) {
    let opened = false;
    let closed = false;
    let nextId = 1;
    const pending = new Map();
    let openTimer = null;

    const rejectAll = function (err) {
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(err); }
      pending.clear();
    };
    const failOpen = function (err) {
      if (opened) return;
      opened = true;
      if (openTimer) { clearTimeout(openTimer); openTimer = null; }
      reject(err);
    };
    const onOpen = function () {
      if (opened) return;
      opened = true;
      if (openTimer) { clearTimeout(openTimer); openTimer = null; }
      resolve({
        send: function (method, params) {
          return new Promise(function (res, rej) {
            if (closed) { rej(captureError("closed", "浏览器调试连接已断开")); return; }
            const id = nextId++;
            const timer = setTimeout(function () {
              pending.delete(id);
              rej(captureError("timeout", "浏览器调试命令超时"));
            }, timeoutMs);
            pending.set(id, { resolve: res, reject: rej, timer: timer });
            try {
              ws.send(JSON.stringify(Object.assign({ id: id, method: method }, params ? { params: params } : {})));
            } catch (e) {
              clearTimeout(timer);
              pending.delete(id);
              rej(captureError("browser", "发送浏览器调试命令失败：" + ((e && e.message) || String(e))));
            }
          });
        },
        close: function () { try { ws.close(); } catch (e) { /* ignore */ } },
        isClosed: function () { return closed; },
      });
    };
    const onMessage = function (ev) {
      let msg;
      try {
        const raw = ev && typeof ev.data === "string" ? ev.data : Buffer.from(ev && ev.data ? ev.data : "").toString("utf8");
        msg = JSON.parse(raw);
      } catch (e) { return; }
      if (!msg || typeof msg.id !== "number") return;
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(captureError("cdp", "浏览器调试命令失败：" + ((msg.error && msg.error.message) || "unknown")));
      else p.resolve(msg.result || {});
    };
    const onClose = function () {
      closed = true;
      const err = captureError("closed", "浏览器调试连接已断开");
      rejectAll(err);
      if (!opened) failOpen(err);
    };
    const onError = function () {
      if (!opened) failOpen(captureError("browser", "无法连接受控浏览器调试端口"));
    };
    openTimer = setTimeout(function () { failOpen(captureError("browser", "连接受控浏览器调试端口超时")); }, timeoutMs);
    listen(ws, "open", onOpen);
    listen(ws, "message", onMessage);
    listen(ws, "close", onClose);
    listen(ws, "error", onError);
  });
}

// ── 子进程与临时目录清理 ───────────────────────────────────────────────────────

function processAlive(child) {
  if (!child) return false;
  if (child.exitCode !== null && child.exitCode !== undefined) return false;
  if (child.signalCode) return false;
  return true;
}

function waitForExit(child, ms) {
  if (!processAlive(child)) return Promise.resolve(true);
  return new Promise(function (resolve) {
    let done = false;
    let timer = null;
    const finish = function (v) {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { if (typeof child.removeListener === "function") child.removeListener("exit", onExit); } catch (e) { /* ignore */ }
      resolve(v);
    };
    const onExit = function () { finish(true); };
    if (typeof child.once === "function") child.once("exit", onExit);
    timer = setTimeout(function () { finish(!processAlive(child)); }, Math.max(1, ms));
  });
}

async function closeChild(child, exitGraceMs) {
  if (!child) return;
  try { if (processAlive(child) && typeof child.kill === "function") child.kill(); } catch (e) { /* ignore */ }
  await waitForExit(child, exitGraceMs);
}

async function removeProfile(dir) {
  if (!dir) return;
  try { await fsp.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); } catch (e) { /* 临时目录清理失败不影响结果 */ }
}

function browserArgs(profileDir, url) {
  return [
    "--remote-debugging-port=0",
    "--remote-allow-origins=*",
    "--user-data-dir=" + profileDir,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-extensions",
    "--new-window",
    url,
  ];
}

async function waitForDevToolsActivePort(file, opts) {
  const o = opts || {};
  const deadline = Date.now() + (o.timeoutMs || CAPTURE_PORT_TIMEOUT_MS);
  for (;;) {
    throwIfAborted(o.signal);
    if (o.getSpawnError && o.getSpawnError()) {
      throw captureError("browser", "无法启动浏览器：" + ((o.getSpawnError().message) || String(o.getSpawnError())));
    }
    if (!processAlive(o.child)) throw captureError("browser", "浏览器启动后立即退出，未能打开本地调试端口");
    try {
      const text = await fsp.readFile(file, "utf8");
      const lines = text.split(/\r?\n/);
      const port = Number(lines[0]);
      const wsPath = String(lines[1] || "").trim();
      if (Number.isInteger(port) && port > 0 && port <= 65535 && wsPath) return { port: port, wsPath: wsPath };
    } catch (e) { /* DevToolsActivePort 尚未写出，继续等待 */ }
    if (Date.now() >= deadline) throw captureError("browser", "等待浏览器本地调试端口超时");
    await delay(Math.min(150, Math.max(1, deadline - Date.now())), o.signal);
  }
}

/**
 * 打开受控浏览器窗口，等待用户登录千问控制台并返回通过 validate 校验的整行 Cookie。
 *
 * @param {object} options
 * @param {(cookie:string)=>Promise<any>} options.validate 用现有 fetchAliyun 做真实校验；抛错表示尚未就绪，继续等
 * @param {(state:string,message:string)=>any} [options.onState] 状态回调（starting/waiting/validating）
 * @param {AbortSignal} [options.signal] 取消信号
 * @param {number} [options.timeoutMs=CAPTURE_TIMEOUT_MS] 总等待超时（默认 10 分钟）
 * @param {number} [options.pollIntervalMs=CAPTURE_POLL_INTERVAL_MS] Cookie 轮询间隔
 * @param {string[]} [options.browsers] 指定候选浏览器路径（默认自动发现）
 * @param {string} [options.profileRoot] 临时配置目录的父目录（默认 os.tmpdir()）
 * @param {number} [options.exitGraceMs=2500] 要求浏览器退出时的等待时间
 * @returns {Promise<{cookie:string, snapshot:any}>}
 */
export async function captureQwenCookie(options) {
  const o = options || {};
  if (typeof o.validate !== "function") throw captureError("internal", "captureQwenCookie 需要 validate 回调");
  const signal = o.signal;
  const timeoutMs = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : CAPTURE_TIMEOUT_MS;
  const pollIntervalMs = Number.isFinite(o.pollIntervalMs) && o.pollIntervalMs > 0 ? o.pollIntervalMs : CAPTURE_POLL_INTERVAL_MS;
  const retryValidateMs = Number.isFinite(o.retryValidateMs) && o.retryValidateMs >= 0 ? o.retryValidateMs : CAPTURE_RETRY_VALIDATE_MS;
  const exitGraceMs = Number.isFinite(o.exitGraceMs) && o.exitGraceMs >= 0 ? o.exitGraceMs : 2500;
  const portTimeoutMs = Number.isFinite(o.portTimeoutMs) && o.portTimeoutMs > 0 ? o.portTimeoutMs : CAPTURE_PORT_TIMEOUT_MS;
  const spawnImpl = typeof o.spawnImpl === "function" ? o.spawnImpl : spawn;
  const connect = typeof o.connect === "function" ? o.connect : function (url) { return openCdpConnection(url, o); };
  const profileRoot = o.profileRoot || os.tmpdir();
  const deadline = Date.now() + timeoutMs;

  const emit = async function (state, message) {
    try { if (typeof o.onState === "function") await o.onState(state, message); } catch (e) { /* 状态回写失败不影响捕获 */ }
  };

  let candidates = Array.isArray(o.browsers) ? o.browsers.slice() : findBrowserCandidates(o);
  if (candidates.length === 0) {
    throw captureError("browser", "未找到本机可用的 Edge 或 Chrome 浏览器。请安装其一，或设置环境变量 COMMON_TOKENPLAN_USAGE_BROWSER 指定浏览器可执行文件路径。");
  }

  await emit("starting", "正在启动受控浏览器并打开千问控制台…");

  let child = null;
  let cdp = null;
  let profileDir = "";
  let spawnError = null;

  const teardownBrowser = async function () {
    if (cdp) {
      try {
        const send = cdp.send("Browser.close");
        await Promise.race([send.catch(function () {}), delay(1200)]);
      } catch (e) { /* ignore */ }
      try { cdp.close(); } catch (e) { /* ignore */ }
      cdp = null;
    }
    if (child) {
      await waitForExit(child, exitGraceMs);
      await closeChild(child, Math.max(5, exitGraceMs));
      child = null;
    }
    if (profileDir) {
      await removeProfile(profileDir);
      profileDir = "";
    }
  };

  try {
    let lastLaunchError = null;
    let connected = false;
    for (let i = 0; i < candidates.length && !connected; i++) {
      throwIfAborted(signal);
      const exe = candidates[i];
      try {
        profileDir = await fsp.mkdtemp(path.join(profileRoot, "dsh-qwen-cookie-"));
      } catch (e) {
        throw captureError("browser", "无法创建浏览器临时配置目录：" + ((e && e.message) || String(e)));
      }
      spawnError = null;
      try {
        child = spawnImpl(exe, browserArgs(profileDir, ALI_CONSOLE), { stdio: "ignore", windowsHide: false });
        if (child && typeof child.once === "function") child.once("error", function (e) { spawnError = e; });
      } catch (e) {
        lastLaunchError = captureError("browser", "无法启动浏览器：" + ((e && e.message) || String(e)));
        child = null;
        await removeProfile(profileDir); profileDir = "";
        continue;
      }
      try {
        const remainingPort = Math.max(1000, Math.min(portTimeoutMs, deadline - Date.now()));
        const active = await waitForDevToolsActivePort(path.join(profileDir, "DevToolsActivePort"), {
          timeoutMs: remainingPort, signal: signal, child: child, getSpawnError: function () { return spawnError; },
        });
        const wsUrl = "ws://127.0.0.1:" + active.port + (active.wsPath.charAt(0) === "/" ? active.wsPath : "/" + active.wsPath);
        cdp = await connect(wsUrl);
        connected = true;
      } catch (e) {
        if (signal && signal.aborted) throw abortError();
        lastLaunchError = e;
        await teardownBrowser();
      }
    }
    if (!connected || !cdp) {
      throw captureError("browser", "无法打开受控浏览器的本地调试连接：" + ((lastLaunchError && lastLaunchError.message) || "未知错误") + "。可设置环境变量 COMMON_TOKENPLAN_USAGE_BROWSER 指定浏览器可执行文件路径后重试。");
    }

    await emit("waiting", "登录窗口已打开：请在受控浏览器窗口中完成登录（扫码或账号密码）；登录成功后会自动保存 Cookie。请勿关闭该窗口。");

    let lastHeader = "";
    let lastValidatedHeader = "";
    let lastValidatedAt = 0;
    let stablePolls = 0;
    let lastFailure = "";

    for (;;) {
      throwIfAborted(signal);
      if (!processAlive(child)) throw captureError("closed", "登录窗口已关闭，未获取到 Cookie");
      let cookies;
      try {
        const res = await cdp.send("Storage.getCookies", {});
        cookies = res && Array.isArray(res.cookies) ? res.cookies : [];
      } catch (e) {
        throwIfAborted(signal);
        if (e && (e.captureCode === "closed" || e.captureCode === "cancelled") || !processAlive(child)) {
          throw captureError("closed", "登录窗口已关闭，未获取到 Cookie");
        }
        throw captureError("browser", "读取受控浏览器 Cookie 失败：" + ((e && e.message) || String(e)));
      }
      const now = Date.now();
      const header = cookieHeaderForUrl(cookies, ALI_CONSOLE, now);
      if (!header) { stablePolls = 0; lastHeader = ""; }
      else if (header === lastHeader) stablePolls++;
      else { lastHeader = header; stablePolls = 0; }

      const ticket = hasQwenLoginTicket(cookies, now);
      const headerChanged = header !== "" && header !== lastValidatedHeader;
      const retryDue = header !== "" && header === lastValidatedHeader && now - lastValidatedAt >= retryValidateMs;
      if (header && (ticket || stablePolls >= 1) && (headerChanged || retryDue)) {
        const candidate = cleanCookie(header); // 格式/长度校验；只抛出不带 Cookie 内容的错误
        lastValidatedHeader = header;
        lastValidatedAt = now;
        await emit("validating", "检测到千问控制台 Cookie，正在验证额度接口…");
        try {
          const snapshot = await o.validate(candidate);
          throwIfAborted(signal);
          return { cookie: candidate, snapshot: snapshot };
        } catch (e) {
          if (signal && signal.aborted) throw abortError();
          if (e && (e.name === "AbortError" || e.captureCode === "cancelled")) throw e;
          lastFailure = (e && e.message) || String(e);
          await emit("waiting", "已检测到 Cookie，但千问额度接口尚未通过验证（" + lastFailure + "）；请确认已在窗口中完成登录，仍将自动重试。");
        }
      }

      if (Date.now() >= deadline) {
        throw captureError("timeout", "等待登录超时（" + Math.round(timeoutMs / 60000) + " 分钟），未获取到可用 Cookie。请重试。");
      }
      await delay(Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())), signal);
    }
  } finally {
    await teardownBrowser();
  }
}
