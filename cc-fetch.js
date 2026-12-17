/**
 * cc-fetch.js — Command Code（commandcode.ai）订阅额度抓取（宿主半侧，ESM）。
 *
 * 契约来源（均为开源实现，非官方公开文档，字段做防御性兼容）：
 *   · https://github.com/MAXeaglet/commandcode-usage （worker.js + mock_server.py）
 *   · https://github.com/gaigaichao/dsh-commandcode-usage （lib/index.js）
 *
 * 端点（均 GET + Bearer，Key 从 commandcode.ai/settings 获取）：
 *   /alpha/whoami                → { user:{id,name,userName}, org?:{id} }
 *   /alpha/billing/credits       → { credits:{monthlyCredits(=剩余),purchasedCredits,freeCredits,planId?},
 *                                    windowLimits:{limited,exceeded,fiveHour:{used,cap,exceeded,resetAt}, weekly:{…}} }
 *   /alpha/billing/subscriptions[?orgId=…] → { data:{planId,status,currentPeriodStart,currentPeriodEnd,…} }
 *
 * 口径：
 *   · windowLimits 的 used/cap 是 **Credits**，percent = used/cap×100（已用）；
 *   · credits.monthlyCredits 是「本月剩余 Credits」（MAXeaglet 面板 monthly_left 同源）；
 *   · 官方没有「月度窗口」端点：月度总额按 planId 查社区 KNOWN_PLANS 映射折算，
 *     未知套餐不猜总额（月度环空态，credits 原值照显）；
 *   · resetAt 兼容 epoch 秒 / 毫秒 / ISO 字符串。
 */

export const CC_BASE = "https://api.commandcode.ai"

// 已知套餐的月度信用额（来自社区 CLI 的 planId 映射，抄自 MAXeaglet/commandcode-usage；
// 未知套餐返回 null —— 绝不猜）
export const KNOWN_PLANS = {
  "individual-go":       { name: "Go",         monthlyCredits: 10 },
  "individual-goat":     { name: "GOAT",       monthlyCredits: 70 },
  "individual-pro":      { name: "Pro",        monthlyCredits: 30 },
  "individual-pro-v1":   { name: "Pro",        monthlyCredits: 80 },
  "individual-provider": { name: "Provider",   monthlyCredits: 15 },
  "individual-max":      { name: "Max",        monthlyCredits: 150 },
  "individual-ultra":    { name: "Ultra",      monthlyCredits: 300 },
  "teams-pro":           { name: "Teams Pro",  monthlyCredits: 40 },
}
// 最长前缀优先：individual-pro-v1 应胜过 individual-pro
const PLAN_PREFIXES = Object.keys(KNOWN_PLANS).sort(function (a, b) { return b.length - a.length })

export function planInfo(planId) {
  if (!planId) return null
  const norm = String(planId).toLowerCase().replace(/_/g, "-")
  for (const p of PLAN_PREFIXES) if (norm.startsWith(p)) return KNOWN_PLANS[p]
  return null
}

function isRecord(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }
function num(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v
  if (typeof v === "string" && v.trim() !== "") { const n = Number(v); if (Number.isFinite(n)) return n }
  return null
}
function str(v) { return typeof v === "string" ? v : "" }

// 毫秒时间戳兼容：数字（epoch ms 或秒）或 ISO 字符串 → ISO 8601（失败回空串）
export function toIso(v) {
  let ms = null
  if (typeof v === "number" && Number.isFinite(v)) ms = v < 1e12 ? v * 1000 : v
  else if (typeof v === "string" && v) {
    const n = Number(v)
    if (Number.isFinite(n) && v.trim() !== "" && /^\d+(\.\d+)?$/.test(v.trim())) ms = n < 1e12 ? n * 1000 : n
    else { const t = Date.parse(v); if (!Number.isNaN(t)) ms = t }
  }
  if (ms === null || !(ms > 0)) return ""
  return new Date(ms).toISOString()
}

// 窗口对象防御性归一（字段别名抄自 MAXeaglet normalizeWindow / pickWindow）
function pickWindow(wl, names) {
  for (const n of names) if (isRecord(wl[n])) return wl[n]
  return null
}
export function normalizeWindow(raw) {
  if (!isRecord(raw)) return null
  const used = num(raw.used) ?? num(raw.usage) ?? num(raw.usedCredits) ?? num(raw.used_credits)
  const cap = num(raw.cap) ?? num(raw.limit) ?? num(raw.capCredits) ?? num(raw.cap_credits) ?? num(raw.limit_credits)
  const exceeded = raw.exceeded === true || raw.exceeded === "true" ||
    (used !== null && cap !== null && cap > 0 && used >= cap)
  const resetsAt = toIso(raw.resetAt ?? raw.reset_at ?? raw.resetsAt)
  return {
    used: used ?? 0,
    cap: cap ?? 0,
    exceeded,
    resetsAt,
  }
}

// 归一成插件统一的 UsageWindow：{status, percent(已用 0~100), resetsAt(ISO)}
// 没有任何读数（used/cap 皆缺或 cap≤0）时返回全空窗口 —— 界面画空态环（--），
// 绝不带着 resetsAt 画成 0%（会被当成「真读数」误导）。
function toUsageWindow(w) {
  if (!w || !(w.cap > 0)) return { status: "", percent: 0, resetsAt: "" }
  const percent = Math.min(100, Math.max(0, Math.round((w.used / w.cap) * 1000) / 10))
  return { status: w.exceeded ? "exceeded" : "ok", percent, resetsAt: w.resetsAt }
}

// ── 纯解析（可离线断言）──────────────────────────────────────────────────────

/**
 * 解析 /alpha/billing/credits 响应 → { credits, windows, planIdFallback }
 * 结构完全不符时抛错（调用方保留 lastGood 并点名报错）。
 */
export function parseCredits(json) {
  const root = isRecord(json) ? json : {}
  const credits = isRecord(root.credits) ? root.credits
    : (isRecord(root.data) && isRecord(root.data.credits) ? root.data.credits : null)
  const wl = isRecord(root.windowLimits) ? root.windowLimits
    : (isRecord(root.data) && isRecord(root.data.windowLimits) ? root.data.windowLimits : null)
  if (!credits && !wl) throw new Error("Credits 接口返回结构不符合预期")
  const c = credits || {}
  const five = normalizeWindow(pickWindow(wl || {}, ["fiveHour", "five_hour", "rolling5h", "5h"]))
  const weekly = normalizeWindow(pickWindow(wl || {}, ["weekly", "week"]))
  return {
    credits: {
      // -1 哨兵 = 上游没给读数（宿主 Config 不用 nullable，见 index.js；0 是合法值＝额度用光）
      monthlyLeft: num(c.monthlyCredits) ?? num(c.monthly_credits) ?? -1,
      purchased: num(c.purchasedCredits) ?? num(c.purchased_credits) ?? -1,
      free: num(c.freeCredits) ?? num(c.free_credits) ?? -1,
      belowThreshold: c.belowThreshold === true,
      creditThreshold: num(c.creditThreshold) ?? -1,
    },
    limited: wl ? wl.limited === true : false,
    exceededWindow: wl ? str(wl.exceeded) : "",
    fiveHour: five,
    weekly,
    planIdFallback: str(c.planId) || str(c.plan_id),
  }
}

/** 解析 /alpha/billing/subscriptions 响应（失败可容忍，返回 null）。 */
export function parseSubscription(json) {
  const root = isRecord(json) ? json : {}
  const data = isRecord(root.data) ? root.data : (isRecord(root.subscription) ? root.subscription : null)
  if (!data) return null
  return {
    planId: str(data.planId) || str(data.plan_id),
    status: str(data.status),
    currentPeriodStart: toIso(data.currentPeriodStart ?? data.current_period_start),
    currentPeriodEnd: toIso(data.currentPeriodEnd ?? data.current_period_end),
    cancelAtPeriodEnd: data.cancelAtPeriodEnd === true,
  }
}

/**
 * 汇总为插件统一快照。
 * @returns {{usage:{rolling,weekly,monthly}, plan:{planId,name,status,periodStart,periodEnd,cancelAtPeriodEnd},
 *            credits:{monthlyLeft,purchased,free,monthlyTotal,belowThreshold,creditThreshold},
 *            limited:boolean, exceededWindow:string, userName:string}}
 */
export function buildCcSnapshot(creditsParsed, sub, whoami) {
  const planId = (sub && sub.planId) || creditsParsed.planIdFallback || ""
  const info = planInfo(planId)
  const monthlyLeft = creditsParsed.credits.monthlyLeft
  const monthlyTotal = info ? info.monthlyCredits : -1
  // 月度环：只有「已知套餐总额 + 剩余读数」同时在场才折算；未知套餐不猜（空态环，
  // 且不带 resetsAt —— 否则客户端会把空环画成 0% 的「真读数」）
  let monthly = { status: "", percent: 0, resetsAt: "" }
  if (monthlyTotal > 0 && monthlyLeft >= 0) {
    const used = Math.min(monthlyTotal, Math.max(0, monthlyTotal - monthlyLeft))
    monthly = {
      status: "ok",
      percent: Math.min(100, Math.max(0, Math.round((used / monthlyTotal) * 1000) / 10)),
      resetsAt: sub ? sub.currentPeriodEnd : "",
    }
  }
  const user = isRecord(whoami) && isRecord(whoami.user) ? whoami.user
    : (isRecord(whoami) && isRecord(whoami.data) && isRecord(whoami.data.user) ? whoami.data.user : {})
  return {
    usage: {
      rolling: toUsageWindow(creditsParsed.fiveHour),
      weekly: toUsageWindow(creditsParsed.weekly),
      monthly,
    },
    plan: {
      planId,
      name: info ? info.name : planId,
      status: sub ? sub.status : "",
      periodStart: sub ? sub.currentPeriodStart : "",
      periodEnd: sub ? sub.currentPeriodEnd : "",
      cancelAtPeriodEnd: sub ? sub.cancelAtPeriodEnd : false,
      monthlyTotal,
    },
    credits: {
      monthlyLeft,
      purchased: creditsParsed.credits.purchased,
      free: creditsParsed.credits.free,
      monthlyTotal,
      belowThreshold: creditsParsed.credits.belowThreshold,
      creditThreshold: creditsParsed.credits.creditThreshold,
    },
    limited: creditsParsed.limited,
    exceededWindow: creditsParsed.exceededWindow,
    userName: str(user.userName) || str(user.username) || str(user.name),
  }
}

// ── 网络层 ──────────────────────────────────────────────────────────────────

async function getJson(base, path, key, userAgent, timeoutMs) {
  const res = await fetch(base + path, {
    method: "GET",
    headers: { Authorization: "Bearer " + key, Accept: "application/json", "User-Agent": userAgent },
    // 不跟随重定向：避免把 API Key 交给别的源
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs || 20000),
  })
  let bodyText = ""
  try { bodyText = await res.text() } catch (e) { /* 保留空串 */ }
  if (res.status === 401) { const e = new Error("Command Code API Key 无效或已失效（HTTP 401）"); e.ccCode = "unauthorized"; throw e }
  if (res.status === 403) { const e = new Error("该 Key 没有 Command Code 订阅（HTTP 403）"); e.ccCode = "no-subscription"; throw e }
  if (!res.ok) {
    let detail = bodyText.slice(0, 200)
    try { const j = JSON.parse(bodyText); if (j && j.error) detail = typeof j.error === "string" ? j.error : (j.error.message || detail) } catch (e) { /* 非 JSON */ }
    throw new Error("HTTP " + res.status + (detail ? "：" + detail : ""))
  }
  try { return JSON.parse(bodyText) } catch (e) {
    throw new Error("接口返回非 JSON：" + bodyText.slice(0, 120))
  }
}

/**
 * 抓取 Command Code 全量快照。whoami / subscriptions 失败不阻断（credits 是核心）。
 * @param {string} key
 * @param {{base?:string, userAgent?:string, timeoutMs?:number}} [opts] base 仅供离线 mock 测试注入
 */
export async function fetchCommandCode(key, opts) {
  const base = (opts && opts.base) || CC_BASE
  const ua = (opts && opts.userAgent) || "common-tokenplan-usage/1.1.2"
  const timeoutMs = (opts && opts.timeoutMs) || 20000

  // 1. whoami：尽力而为；401/403 在这里就抛（密钥无效无需再打其余端点）
  let whoami = null
  let orgId = ""
  try {
    whoami = await getJson(base, "/alpha/whoami", key, ua, timeoutMs)
    if (isRecord(whoami) && isRecord(whoami.org)) orgId = str(whoami.org.id)
  } catch (e) {
    if (e && (e.ccCode === "unauthorized" || e.ccCode === "no-subscription")) throw e
    whoami = null
  }

  // 2. credits：核心数据，失败即整体失败
  const creditsJson = await getJson(base, "/alpha/billing/credits", key, ua, timeoutMs)
  const parsed = parseCredits(creditsJson)

  // 3. subscriptions：可失败（planId 有 credits 兜底；账期缺失时月度环无重置时间）
  let sub = null
  try {
    const subJson = await getJson(base, "/alpha/billing/subscriptions" + (orgId ? "?orgId=" + encodeURIComponent(orgId) : ""), key, ua, timeoutMs)
    sub = parseSubscription(subJson)
  } catch (e) {
    if (e && (e.ccCode === "unauthorized" || e.ccCode === "no-subscription")) throw e
    sub = null
  }

  return buildCcSnapshot(parsed, sub, whoami)
}
