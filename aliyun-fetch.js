/**
 * aliyun-fetch.js — 阿里云·千问 Token Plan（个人版）额度抓取（宿主半侧，ESM）。
 *
 * 契约来源（逆向 + 实测的开源实现，非官方公开文档）：
 *   · https://github.com/magpie-community/plugins/blob/main/packages/qwen-token-plan-cookie/index.mjs
 *     （完整网关请求链：info.json → usage → subscription → quota-config）
 *   · https://github.com/xinghe-1018/dsh-token-plan-quota/blob/main/docs/upstream-contracts.md
 *     （2026-09/11 真账号实测：月度形态 per1Month*、ConsoleNeedLogin/NotLogined 分流、
 *      quota-config 偶发超时、浏览器 UA 门禁）
 *
 * 站点：platform.qianwenai.com（千问平台个人版）。Cookie 只发往下面两个固定主机，
 * 绝不跨站（百炼 bailian.console.aliyun.com 是另一套网关，本模块不支持）。
 *
 * 硬约束（照抄参考实现）：
 *   · 必须浏览器 UA —— 网关人机校验拒自定义 UA（PostonlyOrTokenError）；
 *   · redirect:"error"，HTML/空响应 = 会话过期；
 *   · 信封判 data.DataV2.ret[0] 以 "SUCCESS::" 开头；
 *   · set-cookie 按域合并回写（同一轮请求链内传递）；
 *   · 请求串行 + ≥1.2s 节流；subscription / quota-config 失败不阻断 usage。
 *
 * 口径：usage.per1MonthPercentage 等为「已用比例」；实测 0~1 小数，兼容 0~100 百分数
 * （>1 时 ÷100，与 oh-my-pi parseUsedFraction 同款容错）。剩余 Credits = 档位额度 × (1−比例)，
 * 是折算值（官方只给比例）；quota-config 拿不到时百分比照报、折算行标失败。
 */

export const ALI_CONSOLE = "https://platform.qianwenai.com/home/analytics/token-plan/individual"
export const ALI_USER_INFO = "https://platform-home.qianwenai.com/tool/user/info.json"
export const ALI_GATEWAY = "https://cs-data.qianwenai.com/data/api.json"
export const ALI_API_PREFIX = "zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/"
// 网关人机校验拒自定义 UA：必须用浏览器 UA（xinghe 实测 PostonlyOrTokenError）
export const ALI_BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

const MAX_COOKIE = 64 * 1024
const MIN_INTERVAL_MS = 1200

// 窗口定义：usage 字段 → 插件统一窗口键 + quota-config 档位字段
// （magpie WINDOWS 同款；「一条计量只在该窗口真回读数时才存在」——xinghe 原则）
// 4.0.2：实测 usage 响应**自带绝对额度**（per1MonthUsedCredits / per1MonthTotalCredits），
// 比从 quota-config 折算更准，因此优先用它们，quota-config 退为兜底。
export const ALI_WINDOWS = [
  { field: "per5HourPercentage", reset: "per5HourResetTime", quota: "five_hour", usedField: "per5HourUsedCredits", totalField: "per5HourTotalCredits", key: "rolling" },
  { field: "per1WeekPercentage", reset: "per1WeekResetTime", quota: "weekly", usedField: "per1WeekUsedCredits", totalField: "per1WeekTotalCredits", key: "weekly" },
  { field: "per1MonthPercentage", reset: "per1MonthResetTime", quota: "monthly", usedField: "per1MonthUsedCredits", totalField: "per1MonthTotalCredits", key: "monthly" },
]

const PLAN_TITLES = { lite: "Lite", essential: "Essential", standard: "Standard", pro: "Pro" }

function isRecord(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }
function numberOr(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null
  if (typeof v === "string" && v.trim()) { const n = Number(v.trim()); return Number.isFinite(n) ? n : null }
  return null
}

// 已用比例归一：0~1 小数为主，兼容 0~100 百分数（oh-my-pi parseUsedFraction 容错）
export function parseUsedFraction(v) {
  const n = numberOr(v)
  if (n === null || n < 0) return null
  return Math.min(1, n > 1 ? n / 100 : n)
}

function toIsoMs(v) {
  const ms = numberOr(v)
  if (ms === null || ms <= 0 || ms > 8_640_000_000_000_000) return ""
  return new Date(ms < 1e12 ? ms * 1000 : ms).toISOString()
}

/** Cookie 清洗：去 "Cookie:" 前缀、单行可打印 ASCII、≤64KB（magpie cleanCookie 同款）。 */
export function cleanCookie(raw) {
  let value = typeof raw === "string" ? raw.trim() : ""
  if (/^cookie\s*:/i.test(value)) value = value.replace(/^cookie\s*:/i, "").trim()
  if (!value) { const e = new Error("请粘贴已登录千问控制台的 Cookie 请求头"); e.aliCode = "empty"; throw e }
  if (value.length > MAX_COOKIE) { const e = new Error("Cookie 内容过大"); e.aliCode = "oversized"; throw e }
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    if (c < 0x20 || c > 0x7e) { const e = new Error("Cookie 必须是单行可打印 ASCII，不能包含换行或控制字符"); e.aliCode = "invalid"; throw e }
  }
  return value
}

function aliError(code, message) { const e = new Error(message); e.aliCode = code; return e }

// ── set-cookie 合并（magpie mergedCookie 移植：按域过滤、过期删除）─────────────
function setCookieHeaders(headers) {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie()
  const joined = headers.get("set-cookie") || ""
  if (!joined) return []
  return joined.split(/,(?=\s*[^;,\s]+=)/).map(function (s) { return s.trim() }).filter(Boolean)
}
function cookiePairs(header) {
  const pairs = new Map()
  for (const part of header.split(";")) {
    const text = part.trim()
    const at = text.indexOf("=")
    if (at <= 0) continue
    const name = text.slice(0, at).trim()
    const value = text.slice(at + 1).trim()
    if (!name || /[\u0000-\u001f\u007f]/.test(name + value)) continue
    pairs.set(name, value)
  }
  return pairs
}
export function mergedCookie(header, replies, responseHost) {
  const pairs = cookiePairs(header)
  for (const reply of replies) {
    const first = reply.split(";", 1)[0]
    const at = first.indexOf("=")
    if (at <= 0) continue
    const name = first.slice(0, at).trim()
    const value = first.slice(at + 1).trim()
    if (!name || /[\u0000-\u001f\u007f]/.test(name + value)) continue
    const attrs = {}
    for (const part of reply.split(";").slice(1)) {
      const kv = part.trim().split("=", 2)
      if (kv[0]) attrs[kv[0].toLowerCase()] = kv[1] || ""
    }
    const domain = (attrs.domain || "").replace(/^\./, "").toLowerCase()
    if (domain && responseHost !== domain && !responseHost.endsWith("." + domain)) continue
    const expired = attrs["max-age"] === "0" || (attrs.expires && Date.parse(attrs.expires) <= Date.now())
    if (expired) pairs.delete(name)
    else pairs.set(name, value)
  }
  const out = []
  pairs.forEach(function (v, k) { out.push(k + "=" + v) })
  return out.join("; ")
}

// ── 信封解析（可离线断言）────────────────────────────────────────────────────

/**
 * 网关业务信封：data.DataV2.ret[0] 须以 "SUCCESS::" 开头，取 DataV2.data.data。
 * 失败时把上游错误码带进 e.aliCode（ConsoleNeedLogin / NotLogined / PostonlyOrTokenError 分流）。
 */
export function businessPayload(root) {
  if (!isRecord(root)) throw aliError("invalid", "千问返回了无法识别的额度数据")
  const code = root.code !== undefined ? String(root.code) : ""
  if (code === "ConsoleNeedLogin") throw aliError("expired", "千问控制台会话已过期：请重新登录订阅页，刷新后重抄整行 Cookie")
  if (code === "NotLogined") throw aliError("not-logined", "千问网关拒绝登录态（NotLogined）：请确认复制的是 platform.qianwenai.com / cs-data.qianwenai.com 域请求的整行 Cookie（只抄到 cna/tfstk 等反爬 Cookie 会这样）")
  if (code === "PostonlyOrTokenError") throw aliError("invalid", "千问网关人机校验拒绝了请求（PostonlyOrTokenError），稍后重试")
  if (code && code !== "200") throw aliError("invalid", "千问返回了失败状态（" + code + "）")
  const outer = root.data
  const dataV2 = outer && outer.DataV2
  const ret = dataV2 && dataV2.ret
  const result = dataV2 && dataV2.data
  if (!dataV2 || !Array.isArray(ret) || typeof ret[0] !== "string" || !ret[0].startsWith("SUCCESS::")) {
    // ret[0] 里也可能藏着登录态错误（如 FAIL_SYS_SESSION_EXPIRED）
    const retMsg = Array.isArray(ret) && typeof ret[0] === "string" ? ret[0] : ""
    if (/SESSION_EXPIRED|NEED_LOGIN|NOT_LOGIN/i.test(retMsg)) throw aliError("expired", "千问控制台会话已过期：请重新登录订阅页并重抄 Cookie")
    throw aliError("invalid", "千问返回了无法识别的额度信封")
  }
  if (!isRecord(result)) throw aliError("invalid", "千问返回了无法识别的额度信封")
  if (result.success === false) {
    const rc = String(result.code || "")
    if (rc === "ConsoleNeedLogin" || /NeedLogin/i.test(rc)) throw aliError("expired", "千问控制台会话已过期：请重新登录订阅页并重抄 Cookie")
    if (rc === "NotLogined") throw aliError("not-logined", "千问网关拒绝登录态（NotLogined）：请重抄 platform.qianwenai.com 域请求的整行 Cookie")
    throw aliError("invalid", "千问额度查询没有成功" + (rc ? "（" + rc + "）" : ""))
  }
  if (result.code !== undefined && result.code !== "SUCCESS" && String(result.code) !== "200") {
    throw aliError("invalid", "千问额度查询没有成功（" + String(result.code) + "）")
  }
  if (!isRecord(result.data)) throw aliError("invalid", "千问没有返回额度内容")
  return result.data
}

/** info.json → data.secToken（缺失单独报 no-token，不混进 Cookie 问题）。 */
export function secTokenOf(root) {
  if (isRecord(root) && String(root.code || "") === "ConsoleNeedLogin") {
    throw aliError("expired", "千问控制台会话已过期（ConsoleNeedLogin）：请重新登录订阅页，刷新后重抄整行 Cookie")
  }
  const token = isRecord(root) && isRecord(root.data) ? root.data.secToken : null
  if (typeof token !== "string" || !token.trim() || token.length > 8192) {
    throw aliError("no-token", "千问没有返回可用的短期查询令牌（sec_token）：请重新登录控制台并重抄 Cookie")
  }
  return token.trim()
}

/**
 * 汇总三个网关响应 → 插件统一快照（纯函数，可离线断言）。
 * @param usage usage 接口业务数据（必需）
 * @param subscription subscription 业务数据（可 null）
 * @param quota quota-config 业务数据（可 null → denominatorFailed）
 */
export function buildAliSnapshot(usage, subscription, quota) {
  if (!isRecord(usage)) throw aliError("invalid", "千问没有返回可用的 Token Plan 额度窗口")
  const spec = isRecord(subscription) && typeof subscription.specCode === "string" ? subscription.specCode.trim() : ""
  const specQuota = isRecord(quota) ? (quota[spec] || quota[String(spec).toLowerCase()] || null) : null
  const windows = { rolling: { status: "", percent: 0, resetsAt: "" }, weekly: { status: "", percent: 0, resetsAt: "" }, monthly: { status: "", percent: 0, resetsAt: "" } }
  // 数值一律 -1 哨兵 = 无读数（宿主 Config 不用 nullable，见 index.js；0 是合法值）
  const limits = { rolling: -1, weekly: -1, monthly: -1 }
  const remaining = { rolling: -1, weekly: -1, monthly: -1 }
  const used = { rolling: -1, weekly: -1, monthly: -1 }
  let exact = false
  let any = false
  for (const def of ALI_WINDOWS) {
    // 「一条计量只在该窗口真回读数时才存在」：字段缺席/为 null 一律不造环
    if (!(def.field in usage) || usage[def.field] === null || usage[def.field] === undefined) continue
    const ratio = parseUsedFraction(usage[def.field])
    if (ratio === null) continue
    any = true
    windows[def.key] = {
      status: ratio >= 1 ? "exceeded" : "ok",
      percent: Math.round(ratio * 1000) / 10,
      resetsAt: toIsoMs(usage[def.reset]),
    }
    // 优先 usage 自带的绝对额度（精确，且与百分比同源同刻）；缺失才回退 quota-config
    const uTotal = numberOr(usage[def.totalField])
    const uUsed = numberOr(usage[def.usedField])
    const qLimit = specQuota ? numberOr(specQuota[def.quota]) : null
    const limit = (uTotal !== null && uTotal > 0) ? uTotal : qLimit
    if (limit !== null && limit > 0) {
      limits[def.key] = limit
      if (uUsed !== null) {
        used[def.key] = uUsed
        remaining[def.key] = Math.max(0, limit - uUsed)
        exact = true
      } else {
        remaining[def.key] = Math.max(0, (1 - ratio) * limit)
      }
    }
  }
  if (!any) throw aliError("invalid", "千问没有返回可用的 Token Plan 额度窗口")
  const endTime = isRecord(subscription) ? toIsoMs(subscription.endTime) : ""
  const remainingDays = isRecord(subscription) ? (numberOr(subscription.remainingDays) ?? -1) : -1
  return {
    usage: windows,
    plan: {
      specCode: spec,
      name: PLAN_TITLES[String(spec).toLowerCase()] || (spec || "Token Plan"),
      status: isRecord(subscription) && typeof subscription.status === "string" ? subscription.status : "",
      endTime,
      remainingDays,
    },
    quota: {
      limits,
      remaining,
      used,
      // true = 剩余量来自 usage 自带的绝对额度（精确）；false = 由档位额度×比例折算
      exact,
      // quota-config 偶发超时（xinghe 实测）：百分比照报，折算标失败，绝不拿孤立配置值造数
      denominatorFailed: !specQuota && !exact,
    },
  }
}

// ── 网络层 ──────────────────────────────────────────────────────────────────

async function requestJson(url, opts) {
  const headers = {
    Cookie: opts.cookie,
    Accept: "application/json, text/plain, */*",
    "Cache-Control": "no-cache, no-store, max-age=0",
    Referer: ALI_CONSOLE,
    Origin: "https://platform.qianwenai.com",
    "User-Agent": ALI_BROWSER_UA,
  }
  if (opts.contentType) headers["Content-Type"] = opts.contentType
  let res
  try {
    res = await fetch(url, {
      method: opts.method || "GET",
      headers,
      body: opts.body,
      redirect: "error",
      signal: AbortSignal.timeout(opts.timeoutMs || 20000),
    })
  } catch (e) {
    if (e && (e.name === "TimeoutError" || e.name === "AbortError")) throw aliError("timeout", "千问控制台请求超时")
    throw aliError("network", "无法连接千问控制台（" + ((e && e.message) || e) + "）")
  }
  const setCookies = setCookieHeaders(res.headers)
  const host = new URL(url).hostname
  let text = ""
  try { text = await res.text() } catch (e) { /* 空串 */ }
  if (res.status === 401 || res.status === 403) throw aliError("expired", "千问官网 Cookie 已失效，请重新登录并粘贴新的 Cookie")
  if (res.status === 429) throw aliError("rate", "千问暂时限制了额度查询请求，稍后再试")
  if (!res.ok) throw aliError("http", "千问控制台 HTTP " + res.status)
  if (!text.trim() || text.trimStart().startsWith("<")) throw aliError("expired", "千问返回了登录页或空响应，请重新登录并粘贴 Cookie")
  let json
  try { json = JSON.parse(text) } catch (e) { throw aliError("invalid", "千问控制台返回了无效数据") }
  return { json, cookie: mergedCookie(opts.cookie, setCookies, host) }
}

/**
 * 抓取千问 Token Plan 全量快照：info.json → usage →（subscription）→（quota-config）。
 * 串行 + ≥1.2s 节流；subscription/quota-config 失败不阻断（expired 除外）。
 * @param {string} rawCookie 整行 Cookie
 * @param {{secToken?:string, timeoutMs?:number, base?:{userInfo?:string, gateway?:string}}} [opts]
 *        secToken = 手配兜底；base 仅供离线 mock 测试注入
 */
export async function fetchAliyun(rawCookie, opts) {
  const o = opts || {}
  const userInfoUrl = (o.base && o.base.userInfo) || ALI_USER_INFO
  const gatewayUrl = (o.base && o.base.gateway) || ALI_GATEWAY
  const timeoutMs = o.timeoutMs || 20000
  let cookie = cleanCookie(rawCookie)
  let lastCall = 0
  const throttle = async function () {
    const wait = lastCall + MIN_INTERVAL_MS - Date.now()
    if (wait > 0) await new Promise(function (r) { setTimeout(r, wait) })
    lastCall = Date.now()
  }

  // 1. sec_token：自动从 info.json 取；ConsoleNeedLogin 直接判过期（手配 token 也救不回死会话）
  let token = ""
  const info = await requestJson(userInfoUrl, { cookie, timeoutMs })
  cookie = info.cookie
  try {
    token = secTokenOf(info.json)
  } catch (e) {
    if (e.aliCode === "expired") throw e
    if (typeof o.secToken === "string" && o.secToken.trim()) token = o.secToken.trim()
    else throw e
  }

  async function gateway(action, extra) {
    await throttle()
    const api = ALI_API_PREFIX + action
    const url = gatewayUrl + "?" + new URLSearchParams({
      product: "sfm_bailian",
      action: "BroadScopeAspnGateway",
      api,
      _t: String(Date.now()),
    }).toString()
    const data = {
      cornerstoneParam: {
        domain: "platform.qianwenai.com",
        consoleSite: "QIANWENAI",
        console: "ONE_CONSOLE",
        xsp_lang: "zh-CN",
        protocol: "V2",
        productCode: "p_efm",
      },
    }
    if (extra) Object.assign(data, extra)
    const form = new URLSearchParams({
      product: "sfm_bailian",
      action: "BroadScopeAspnGateway",
      sec_token: token,
      region: "cn-beijing",
      params: JSON.stringify({ Api: api, Data: data, V: "1.0" }),
      api,
    })
    const r = await requestJson(url, {
      method: "POST", cookie, body: form,
      contentType: "application/x-www-form-urlencoded", timeoutMs,
    })
    cookie = r.cookie
    return businessPayload(r.json)
  }
  async function optionalGateway(action, extra) {
    try { return await gateway(action, extra) }
    catch (e) {
      if (e && e.aliCode === "expired") throw e
      return null
    }
  }

  // 2. usage：核心，失败即整体失败
  const usage = await gateway("usage", {})
  // 3. subscription / quota-config：可失败（折算行标 denominatorFailed）
  const subscription = await optionalGateway("subscription", { commodityCode: "sfm_tokenplansolo_public_cn" })
  const quota = await optionalGateway("quota-config", {})
  return buildAliSnapshot(usage, subscription, quota)
}