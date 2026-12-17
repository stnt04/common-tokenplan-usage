/**
 * cookie-capture.test.mjs — 千问 Cookie 一键获取（aliyun-cookie-capture.js）离线测试：零网络、零依赖。
 * 覆盖：Cookie 选择规则 / 浏览器候选发现 / CDP 客户端 / 捕获引擎（成功、取消、超时、窗口关闭、
 * 无浏览器、启动失败）以及 profile 临时目录清理；另附宿主接线与包清单静态守卫。
 * 运行：node test/cookie-capture.test.mjs
 */
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  ALI_CONSOLE_URL,
  captureQwenCookie,
  cookieDomainMatches,
  cookiePathMatches,
  isCookieExpired,
  cookieHeaderForUrl,
  hasQwenLoginTicket,
  browserCandidatePaths,
  findBrowserCandidates,
  openCdpConnection,
  LOGIN_TICKET_COOKIE,
} from "../aliyun-cookie-capture.js"

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
let passed = 0
async function ok(name, fn) {
  try { await fn(); passed++; console.log("  ✓ " + name) }
  catch (e) { console.error("  ✗ " + name + "\n    " + ((e && e.stack) || e)); process.exitCode = 1 }
}

const NOW = 1_800_000_000_000
const COOKIES = [
  { name: "cna", value: "track1", domain: ".qianwenai.com", path: "/", expires: -1, session: true, httpOnly: false, secure: true },
  { name: "login_qianwenai_ticket", value: "ticket-abc", domain: ".qianwenai.com", path: "/", expires: NOW / 1000 + 3600, session: false, httpOnly: true, secure: true },
  { name: "other_site", value: "nope", domain: ".example.com", path: "/", expires: -1, secure: true },
  { name: "host_only_platform", value: "yes", domain: "platform.qianwenai.com", path: "/", expires: -1, secure: true },
  { name: "old", value: "expired", domain: ".qianwenai.com", path: "/", expires: NOW / 1000 - 400 * 86400, session: false, secure: true },
  { name: "insecure_only", value: "no", domain: ".qianwenai.com", path: "/", expires: -1, secure: false },
  { name: "deep", value: "deep", domain: ".qianwenai.com", path: "/home/analytics", expires: -1, secure: true },
  { name: "sibling_path", value: "no", domain: ".qianwenai.com", path: "/homepage", expires: -1, secure: true },
  { name: "partitioned_other", value: "no", domain: ".qianwenai.com", path: "/", expires: -1, secure: true, partitionKey: { topLevelSite: "https://example.com", hasCrossSiteAncestor: false } },
  { name: "partitioned_same", value: "yes", domain: ".qianwenai.com", path: "/", expires: -1, secure: true, partitionKey: { topLevelSite: "https://platform.qianwenai.com", hasCrossSiteAncestor: false } },
]

console.log("aliyun-cookie-capture.js — Cookie 规则")

await ok("cookieDomainMatches：域 Cookie 匹配子域，host-only 精确匹配，不误匹配后缀", () => {
  assert.equal(cookieDomainMatches(".qianwenai.com", "platform.qianwenai.com"), true)
  assert.equal(cookieDomainMatches("qianwenai.com", "cs-data.qianwenai.com"), true)
  assert.equal(cookieDomainMatches("platform.qianwenai.com", "cs-data.qianwenai.com"), false)
  assert.equal(cookieDomainMatches(".qianwenai.com", "evilqianwenai.com"), false)
  assert.equal(cookieDomainMatches("", "platform.qianwenai.com"), false)
})

await ok("cookiePathMatches：/ 全匹配、目录边界匹配、/homepage 不被 /home 匹配", () => {
  assert.equal(cookiePathMatches("/", "/home/analytics/token-plan/individual"), true)
  assert.equal(cookiePathMatches("/home", "/home"), true)
  assert.equal(cookiePathMatches("/home", "/home/analytics"), true)
  assert.equal(cookiePathMatches("/home/", "/home/analytics"), true)
  assert.equal(cookiePathMatches("/home", "/homepage"), false)
  assert.equal(cookiePathMatches("/other", "/home"), false)
  assert.equal(cookiePathMatches("", "/anything"), true)
})

await ok("isCookieExpired：会话 Cookie 不过期；-1 不过期；过期秒级时间戳判过期", () => {
  assert.equal(isCookieExpired({ session: true, expires: -1 }, NOW), false)
  assert.equal(isCookieExpired({ expires: -1 }, NOW), false)
  assert.equal(isCookieExpired({ expires: NOW / 1000 + 1 }, NOW), false)
  assert.equal(isCookieExpired({ expires: NOW / 1000 - 1 }, NOW), true)
  assert.equal(isCookieExpired({ expires: null }, NOW), false)
})

await ok("cookieHeaderForUrl：选对域名/路径/HTTPS/未过期/分区 Cookie，包含 HttpOnly，结果稳定", () => {
  const header = cookieHeaderForUrl(COOKIES, ALI_CONSOLE_URL, NOW)
  const pairs = header.split("; ")
  assert.ok(pairs.includes("cna=track1"))
  assert.ok(pairs.includes("login_qianwenai_ticket=ticket-abc"))   // HttpOnly 也包含
  assert.ok(pairs.includes("host_only_platform=yes"))
  assert.ok(pairs.includes("deep=deep"))
  assert.ok(pairs.includes("partitioned_same=yes"))
  assert.ok(pairs.includes("insecure_only=no"))   // Secure=false 的 Cookie 在 HTTPS 下照常发送
  assert.ok(!pairs.includes("other_site=nope"))
  assert.ok(!pairs.includes("old=expired"))
  assert.ok(!pairs.includes("sibling_path=no"))
  assert.ok(!pairs.includes("partitioned_other=no"))
  // 路径更长的排前面，同长度按名字排序；结果与入参顺序无关
  assert.equal(pairs[0], "deep=deep")
  assert.deepEqual(pairs.slice(1), [...pairs.slice(1)].sort((a, b) => a.split("=")[0].localeCompare(b.split("=")[0])))
  assert.equal(cookieHeaderForUrl([...COOKIES].reverse(), ALI_CONSOLE_URL, NOW), header)
  assert.equal(cookieHeaderForUrl([], ALI_CONSOLE_URL, NOW), "")
  assert.equal(cookieHeaderForUrl(null, ALI_CONSOLE_URL, NOW), "")
  // 非 HTTPS：secure Cookie 不发送
  assert.ok(!cookieHeaderForUrl(COOKIES, "http://platform.qianwenai.com/home/analytics/token-plan/individual", NOW).includes("login_qianwenai_ticket"))
})

await ok("hasQwenLoginTicket：只认非空、未过期、属于 qianwenai.com 的票据", () => {
  assert.equal(hasQwenLoginTicket(COOKIES, NOW), true)
  assert.equal(hasQwenLoginTicket(COOKIES.filter((c) => c.name !== LOGIN_TICKET_COOKIE), NOW), false)
  assert.equal(hasQwenLoginTicket([{ name: LOGIN_TICKET_COOKIE, value: " ", domain: ".qianwenai.com", expires: -1 }], NOW), false)
  assert.equal(hasQwenLoginTicket([{ name: LOGIN_TICKET_COOKIE, value: "x", domain: ".qianwenai.com", expires: NOW / 1000 - 1 }], NOW), false)
  assert.equal(hasQwenLoginTicket([{ name: LOGIN_TICKET_COOKIE, value: "x", domain: ".evil.com", expires: -1 }], NOW), false)
})

console.log("aliyun-cookie-capture.js — 浏览器发现与 CDP 客户端")

await ok("browserCandidatePaths：环境变量覆盖优先；Windows/macOS/Linux 候选路径生成", () => {
  const env = { COMMON_TOKENPLAN_USAGE_BROWSER: "D:\\MyBrowser\\browser.exe", PROGRAMFILES: "C:\\PF", "PROGRAMFILES(X86)": "C:\\PF86", LOCALAPPDATA: "C:\\LAD", PATH: "" }
  const win = browserCandidatePaths({ platform: "win32", env })
  assert.equal(win[0], "D:\\MyBrowser\\browser.exe")
  assert.ok(win.some((p) => p.endsWith("chrome.exe") && p.startsWith("C:\\PF")))
  assert.ok(win.some((p) => p.endsWith("msedge.exe")))
  assert.ok(new Set(win).size === win.length)
  const mac = browserCandidatePaths({ platform: "darwin", env: { HOME: "/Users/me" } })
  assert.ok(mac.some((p) => p.includes("Google Chrome.app/Contents/MacOS/Google Chrome")))
  const linux = browserCandidatePaths({ platform: "linux", env: { PATH: "/usr/bin:/snap/bin", HOME: "/home/me" } })
  assert.ok(linux.includes("/usr/bin/google-chrome"))
  assert.ok(linux.includes("/snap/bin/chromium"))
})

await ok("findBrowserCandidates：过滤不存在的候选，没有则返回空数组", () => {
  const found = findBrowserCandidates({ platform: "win32", env: { PROGRAMFILES: "C:\\PF", PATH: "" }, fileExists: (p) => p === "C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe" })
  assert.deepEqual(found, ["C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe"])
  assert.deepEqual(findBrowserCandidates({ platform: "win32", env: { PATH: "" }, fileExists: () => false }), [])
})

class FakeWs {
  constructor(url) { this.url = url; this.sent = []; this.listeners = {}; FakeWs.last = this }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn) }
  emit(type, ev) { for (const fn of this.listeners[type] || []) fn(ev || {}) }
  send(raw) {
    const msg = JSON.parse(raw)
    this.sent.push(msg)
    if (msg.method === "Storage.getCookies") this.emit("message", { data: JSON.stringify({ id: msg.id, result: { cookies: [{ name: "a", value: "1" }] } }) })
    else if (msg.method === "Fail") this.emit("message", { data: JSON.stringify({ id: msg.id, error: { message: "boom" } }) })
  }
  close() { this.emit("close", {}) }
}

await ok("openCdpConnection：请求/响应按 id 关联；错误与断开以明确 captureCode 拒绝", async () => {
  const p = openCdpConnection("ws://127.0.0.1:1/devtools/browser/x", { wsFactory: (url) => new FakeWs(url), timeoutMs: 200 })
  const ws = FakeWs.last
  assert.equal(ws.url, "ws://127.0.0.1:1/devtools/browser/x")
  ws.emit("open", {})
  const conn = await p
  const res = await conn.send("Storage.getCookies", {})
  assert.equal(res.cookies[0].name, "a")
  assert.equal(ws.sent[0].method, "Storage.getCookies")
  await assert.rejects(() => conn.send("Fail"), (e) => e.captureCode === "cdp" && /boom/.test(e.message))
  conn.close()
  await assert.rejects(() => conn.send("Storage.getCookies"), (e) => e.captureCode === "closed")
})

await ok("openCdpConnection：连接前报错会以 captureCode=browser 拒绝", async () => {
  const p = openCdpConnection("ws://x", { wsFactory: (url) => new FakeWs(url), timeoutMs: 200 })
  FakeWs.last.emit("error", {})
  await assert.rejects(() => p, (e) => e.captureCode === "browser")
})

// ── 捕获引擎测试替身 ──────────────────────────────────────────────────────────
function makeFakeChild() {
  const listeners = {}
  return {
    exitCode: null,
    signalCode: null,
    once(type, fn) { (listeners[type] = listeners[type] || []).push(fn) },
    removeListener() {},
    emit(type, ...args) { for (const fn of listeners[type] || []) fn(...args) },
    kill() { if (this.exitCode !== null) return; this.exitCode = 0; this.emit("exit", 0) },
  }
}

function makeHarness(opts) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-qwen-capture-test-"))
  const log = { spawns: [], states: [], cdpCalls: [], validateCalls: [], closed: false }
  let cookiePolls = 0
  const child = makeFakeChild()
  let cdp = null
  const spawnImpl = function (exe, args, o) {
    log.spawns.push({ exe: exe, args: args, opts: o })
    const dirArg = args.find((a) => a.startsWith("--user-data-dir="))
    const dir = dirArg.slice("--user-data-dir=".length)
    if (!opts || opts.writePort !== false) fs.writeFileSync(path.join(dir, "DevToolsActivePort"), "43123\n/devtools/browser/test\n")
    if (opts && typeof opts.onSpawn === "function") opts.onSpawn(exe, args, child, dir)
    return child
  }
  const connect = async function (url) {
    log.wsUrl = url
    const view = {
      send: async function (method) {
        log.cdpCalls.push(method)
        if (method === "Storage.getCookies") {
          cookiePolls++
          const list = (opts && opts.cookiesAt) ? opts.cookiesAt(cookiePolls) : []
          if (opts && opts.onPoll) opts.onPoll(cookiePolls, list)
          return { cookies: list }
        }
        if (method === "Browser.close") {
          log.closed = true
          if (opts && opts.closeExitsChild !== false) child.kill()
          return {}
        }
        return {}
      },
      close() { view.closed = true },
    }
    cdp = view
    return view
  }
  const validate = async function (cookie) {
    log.validateCalls.push(cookie)
    if (opts && typeof opts.validate === "function") return opts.validate(cookie, log)
    return { ok: true }
  }
  const run = function (extra) {
    return captureQwenCookie(Object.assign({
      validate: validate,
      onState: (state, message) => { log.states.push({ state, message }) },
      browsers: ["fake-browser"],
      spawnImpl: spawnImpl,
      connect: connect,
      profileRoot: root,
      pollIntervalMs: 5,
      timeoutMs: 600,
      exitGraceMs: 5,
      retryValidateMs: 20,
    }, extra || {}))
  }
  const cleanup = function () { try { fs.rmSync(root, { recursive: true, force: true }) } catch (e) {} }
  return { root, log, child, run, cleanup, get cdp() { return cdp } }
}

console.log("aliyun-cookie-capture.js — 捕获引擎（离线替身）")

await ok("成功：启动参数正确 → 等待登录 → Cookie 变化 → 校验通过 → 关闭浏览器并清理临时目录", async () => {
  const h = makeHarness({
    cookiesAt: (n) => n <= 2 ? COOKIES.filter((c) => c.name === "cna") : COOKIES,
    validate: (cookie) => {
      if (!cookie.includes("login_qianwenai_ticket=ticket-abc")) throw new Error("NotLogined")
      return { ok: true }
    },
  })
  try {
    const result = await h.run()
    assert.equal(result.cookie, "deep=deep; cna=track1; host_only_platform=yes; insecure_only=no; login_qianwenai_ticket=ticket-abc; partitioned_same=yes")
    assert.deepEqual(result.snapshot, { ok: true })
    // 启动参数：临时 profile、随机调试端口、仅本地允许来源、打开固定控制台 URL
    assert.equal(h.log.spawns.length, 1)
    const args = h.log.spawns[0].args
    assert.equal(h.log.spawns[0].exe, "fake-browser")
    assert.ok(args.includes("--remote-debugging-port=0"))
    assert.ok(args.includes("--remote-allow-origins=*"))
    assert.ok(args.some((a) => a.startsWith("--user-data-dir=") && a.includes("dsh-qwen-cookie-")))
    assert.equal(args[args.length - 1], ALI_CONSOLE_URL)
    assert.equal(h.log.wsUrl, "ws://127.0.0.1:43123/devtools/browser/test")
    // 状态序列：starting → waiting →（未登录校验失败回到 waiting）→ validating → success 由宿主写；引擎内返回前不写 success
    const states = h.log.states.map((s) => s.state)
    assert.equal(states[0], "starting")
    assert.ok(states.includes("waiting"))
    assert.ok(states.includes("validating"))
    // 前两次只有 tracking cookie（第 2 次稳定且无票据）也会尝试校验并失败，但不会泄露为成功
    assert.ok(h.log.validateCalls.length >= 2)
    assert.equal(h.log.validateCalls.at(-1).includes("login_qianwenai_ticket=ticket-abc"), true)
    assert.equal(h.log.cdpCalls.includes("Storage.getCookies"), true)
    assert.equal(h.log.closed, true)
    assert.equal(h.child.exitCode, 0)
    assert.deepEqual(fs.readdirSync(h.root), [])   // 临时 profile 已清理
  } finally { h.cleanup() }
})

await ok("取消：AbortSignal 中止等待，不保存 Cookie；关闭浏览器并清理临时目录", async () => {
  const controller = new AbortController()
  const h = makeHarness({
    cookiesAt: () => COOKIES.filter((c) => c.name === "cna"),
    validate: async () => { throw new Error("NotLogined") },
    onPoll: (n) => { if (n >= 2) controller.abort() },
  })
  try {
    await assert.rejects(() => h.run({ signal: controller.signal, timeoutMs: 2000 }), (e) => e.captureCode === "cancelled" && e.name === "AbortError")
    assert.equal(h.log.closed, true)
    assert.deepEqual(fs.readdirSync(h.root), [])
  } finally { h.cleanup() }
})

await ok("超时：到总时限后以 captureCode=timeout 失败并完成清理", async () => {
  const h = makeHarness({
    cookiesAt: () => COOKIES.filter((c) => c.name === "cna"),
    validate: async () => { throw new Error("still waiting") },
  })
  try {
    await assert.rejects(() => h.run({ timeoutMs: 45 }), (e) => e.captureCode === "timeout" && /等待登录超时/.test(e.message))
    assert.equal(h.log.closed, true)
    assert.deepEqual(fs.readdirSync(h.root), [])
  } finally { h.cleanup() }
})

await ok("窗口被用户关闭：子进程退出后以 captureCode=closed 失败并清理", async () => {
  const h = makeHarness({
    cookiesAt: () => [],
    onPoll: (n, list) => { if (n === 2) h.child.kill() },
  })
  try {
    await assert.rejects(() => h.run({ timeoutMs: 2000 }), (e) => e.captureCode === "closed" && /登录窗口已关闭/.test(e.message))
    assert.deepEqual(fs.readdirSync(h.root), [])
  } finally { h.cleanup() }
})

await ok("没有可用浏览器：立即以 captureCode=browser 失败，提示安装或指定环境变量，不启动任何进程", async () => {
  let spawned = 0
  await assert.rejects(
    () => captureQwenCookie({ validate: async () => ({}), browsers: [], spawnImpl: () => { spawned++; return null } }),
    (e) => e.captureCode === "browser" && /未找到本机可用的 Edge 或 Chrome/.test(e.message) && /COMMON_TOKENPLAN_USAGE_BROWSER/.test(e.message),
  )
  assert.equal(spawned, 0)
})

await ok("浏览器启动失败：error 事件转成可读失败信息并清理临时目录", async () => {
  const h = makeHarness({
    writePort: false,
    onSpawn: (exe, args, child) => { setImmediate(() => child.emit("error", new Error("spawn ENOENT"))) },
  })
  try {
    await assert.rejects(() => h.run({ timeoutMs: 1000 }), (e) => e.captureCode === "browser" && /无法启动浏览器：spawn ENOENT/.test(e.message))
    assert.deepEqual(fs.readdirSync(h.root), [])
  } finally { h.cleanup() }
})

await ok("校验失败不泄露 Cookie 值：错误文案只来自接口错误消息", async () => {
  const secret = "super-secret-ticket-value"
  const h = makeHarness({
    cookiesAt: () => [{ name: "login_qianwenai_ticket", value: secret, domain: ".qianwenai.com", path: "/", expires: -1, secure: true, httpOnly: true }],
    validate: async () => { throw new Error("千问控制台会话已过期") },
  })
  try {
    await assert.rejects(() => h.run({ timeoutMs: 35, pollIntervalMs: 10 }), (e) => {
      assert.equal(JSON.stringify(h.log.states).includes(secret), false)
      assert.equal(String(e.message).includes(secret), false)
      return e.captureCode === "timeout"
    })
  } finally { h.cleanup() }
})

console.log("宿主接线与包清单（静态守卫）")

await ok("index.js：导入捕获模块、接入 volatile 字段、loader 事件、校验后写入插件凭据并清理旧字段", () => {
  const src = fs.readFileSync(path.join(repo, "index.js"), "utf8")
  for (const token of [
    'import { captureQwenCookie } from "./aliyun-cookie-capture.js"',
    "aliCaptureRequest: z.number().default(0).volatile()",
    "aliCaptureCancel: z.number().default(0).volatile()",
    "aliCaptureState: z.string().default(\"idle\").volatile()",
    "aliCaptureMessage: z.string().default(\"\").volatile()",
    "if (next.aliCaptureCancel !== prev.aliCaptureCancel) cancelAliCapture()",
    "if (next.aliCaptureRequest !== prev.aliCaptureRequest)",
    "await credentials.set(PLUGIN_CRED_PREFIX + \"QIANWENAI_COOKIE\", result.cookie)",
    "validate: function (cookie) { return fetchAliyun(cookie, { secToken: secToken, timeoutMs: REQUEST_TIMEOUT_MS }) }",
    "settings.update(ENTRY_ID, { aliyunCookie: \"\", refreshRequest: (current.refreshRequest || 0) + 1 })",
    "cancelAliCapture()",
  ]) assert.ok(src.includes(token), "index.js 缺少: " + token)
})

await ok("client.js：设置页提供一键获取/取消按钮与进度文案，且文案键 zh/en 对称", () => {
  const src = fs.readFileSync(path.join(repo, "client.js"), "utf8")
  for (const token of [
    "captureAliCookie",
    "cancelAliCookieCapture",
    "aliCaptureRequest: (cur.aliCaptureRequest || 0) + 1",
    "aliCaptureCancel: (cur.aliCaptureCancel || 0) + 1",
    "value.aliCaptureState",
    "value.aliCaptureMessage",
    "'btn.captureCookie'",
    "'btn.cancelCapture'",
    "t('capture.starting')",
    "t('capture.waiting')",
    "t('capture.validating')",
    "t('capture.saving')",
    "t('capture.success')",
    "t('capture.failed')",
    "t('capture.cancelled')",
  ]) assert.ok(src.includes(token), "client.js 缺少: " + token)
})

await ok("package.json：版本 1.1.2、新模块在 files/exports 可分发；UA 版本同步", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"))
  assert.equal(pkg.version, "1.1.2")
  assert.ok(pkg.files.includes("aliyun-cookie-capture.js"))
  assert.equal(pkg.files.filter((f) => f === "aliyun-cookie-capture.js").length, 1)
  const go = fs.readFileSync(path.join(repo, "go-fetch.js"), "utf8")
  assert.ok(go.includes("common-tokenplan-usage/1.1.2"))
  const cc = fs.readFileSync(path.join(repo, "cc-fetch.js"), "utf8")
  assert.ok(cc.includes("common-tokenplan-usage/1.1.2"))
})

console.log("cookie-capture: " + passed + " passed")
