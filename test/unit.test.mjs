/**
 * unit.test.mjs — cc-fetch.js / aliyun-fetch.js 纯函数离线断言（零网络、零依赖）。
 * 运行：node test/unit.test.mjs
 */
import assert from "node:assert/strict"
import {
  KNOWN_PLANS, planInfo, toIso, normalizeWindow, parseCredits, parseSubscription, buildCcSnapshot,
} from "../cc-fetch.js"
import {
  cleanCookie, parseUsedFraction, businessPayload, secTokenOf, buildAliSnapshot, mergedCookie, ALI_WINDOWS,
} from "../aliyun-fetch.js"

let passed = 0
const ok = (name, fn) => {
  try { fn(); passed++; console.log("  ✓ " + name) }
  catch (e) { console.error("  ✗ " + name + "\n    " + (e && e.stack || e)); process.exitCode = 1 }
}

console.log("cc-fetch.js")

ok("toIso：毫秒 / 秒 / ISO 字符串 / 非法值", () => {
  assert.equal(toIso(1765000000000), new Date(1765000000000).toISOString())
  assert.equal(toIso(1765000000), new Date(1765000000000).toISOString())   // 秒级自动 ×1000
  assert.equal(toIso("1765000000000"), new Date(1765000000000).toISOString()) // 数字字符串
  assert.equal(toIso("2026-12-11T08:11:31.000Z"), "2026-12-11T08:11:31.000Z")
  assert.equal(toIso(""), "")
  assert.equal(toIso(null), "")
  assert.equal(toIso("not-a-date"), "")
  assert.equal(toIso(0), "")
})

ok("planInfo：最长前缀优先 + 大小写/下划线归一", () => {
  assert.equal(planInfo("individual-pro-v1").monthlyCredits, 80)   // 不能被 individual-pro=30 抢走
  assert.equal(planInfo("individual-pro").monthlyCredits, 30)
  assert.equal(planInfo("INDIVIDUAL_GOAT").name, "GOAT")
  assert.equal(planInfo("individual-go-2026q4").name, "Go")
  assert.equal(planInfo("mystery-plan"), null)
  assert.equal(planInfo(""), null)
})

ok("normalizeWindow：camel/snake 字段别名 + used>=cap 判超额 + 时间戳兼容", () => {
  const w = normalizeWindow({ used: 2.5, cap: 5, reset_at: 1765000000 })
  assert.equal(w.used, 2.5)
  assert.equal(w.cap, 5)
  assert.equal(w.exceeded, false)
  assert.ok(w.resetsAt.endsWith("Z"))
  const x = normalizeWindow({ usage: 5, limit: 5 })
  assert.equal(x.exceeded, true)          // used>=cap 推导超额
  assert.equal(x.resetsAt, "")
  assert.equal(normalizeWindow(null), null)
  assert.equal(normalizeWindow({ used: 1 }).cap, 0)
})

const CREDITS_OK = {
  credits: { monthlyCredits: 18.5, purchasedCredits: 0, freeCredits: 2, planId: "individual-goat", belowThreshold: false, creditThreshold: 1 },
  windowLimits: {
    limited: false, exceeded: null,
    fiveHour: { used: 1.23, cap: 5, exceeded: false, resetAt: 1765200000000 },
    weekly: { used: 12.5, cap: 40, exceeded: false, resetAt: 1765600000000 },
  },
}

ok("parseCredits：标准形态 → percent 折算", () => {
  const p = parseCredits(CREDITS_OK)
  assert.equal(p.credits.monthlyLeft, 18.5)
  assert.equal(p.fiveHour.used, 1.23)
  assert.equal(p.planIdFallback, "individual-goat")
})

ok("parseCredits：data. 信封 + snake_case 变体", () => {
  const p = parseCredits({ data: { credits: { monthly_credits: 3, plan_id: "individual-go" }, windowLimits: { five_hour: { used_credits: 1, cap_credits: 5, resetsAt: 1765000000000 }, week: { used: 2, cap: 10 } } } })
  assert.equal(p.credits.monthlyLeft, 3)
  assert.equal(p.planIdFallback, "individual-go")
  assert.equal(p.fiveHour.cap, 5)
  assert.ok(p.weekly)
})

ok("parseCredits：结构不符抛错", () => {
  assert.throws(() => parseCredits({}), /结构不符合预期/)
  assert.throws(() => parseCredits("<html>login</html>"), /结构不符合预期/)
})

const SUB_OK = { data: { planId: "individual-goat", status: "active", currentPeriodStart: 1763000000000, currentPeriodEnd: 1766000000000, cancelAtPeriodEnd: false } }

ok("parseSubscription：正常 / 缺失回 null", () => {
  const s = parseSubscription(SUB_OK)
  assert.equal(s.planId, "individual-goat")
  assert.ok(s.currentPeriodEnd.endsWith("Z"))
  assert.equal(parseSubscription({}), null)
  assert.equal(parseSubscription(null), null)
})

ok("buildCcSnapshot：GOAT 月环折算 + 5h/周窗口", () => {
  const snap = buildCcSnapshot(parseCredits(CREDITS_OK), parseSubscription(SUB_OK), { user: { userName: "maxeagle" } })
  // 月度：70 − 18.5 = 51.5 已用 → 73.571 → 73.6
  assert.equal(snap.usage.monthly.percent, 73.6)
  assert.equal(snap.usage.monthly.status, "ok")
  assert.equal(snap.usage.monthly.resetsAt, new Date(1766000000000).toISOString())
  // 5h：1.23/5 = 24.6；周：12.5/40 = 31.25 → 31.3
  assert.equal(snap.usage.rolling.percent, 24.6)
  assert.equal(snap.usage.weekly.percent, 31.3)
  assert.equal(snap.plan.name, "GOAT")
  assert.equal(snap.plan.monthlyTotal, 70)
  assert.equal(snap.credits.monthlyLeft, 18.5)
  assert.equal(snap.userName, "maxeagle")
})

ok("buildCcSnapshot：未知套餐 → 月环空态（无 status/resetsAt，客户端画 --）", () => {
  const parsed = parseCredits({ ...CREDITS_OK, credits: { ...CREDITS_OK.credits, planId: "individual-mystery" } })
  const snap = buildCcSnapshot(parsed, parseSubscription({ data: { ...SUB_OK.data, planId: "individual-mystery" } }), null)
  assert.deepEqual(snap.usage.monthly, { status: "", percent: 0, resetsAt: "" })
  assert.equal(snap.plan.monthlyTotal, -1)   // -1 哨兵 = 未知套餐不折算
  assert.equal(snap.credits.monthlyLeft, 18.5)  // credits 原值照显
})

ok("buildCcSnapshot：subscriptions 失败不阻断（planId 走 credits 兜底）", () => {
  const snap = buildCcSnapshot(parseCredits(CREDITS_OK), null, null)
  assert.equal(snap.usage.monthly.percent, 73.6)
  assert.equal(snap.usage.monthly.resetsAt, "")     // 账期未知
  assert.equal(snap.plan.name, "GOAT")
})

console.log("aliyun-fetch.js")

ok("cleanCookie：去 Cookie: 前缀 / 拒换行 / 拒空 / 拒超大", () => {
  assert.equal(cleanCookie("Cookie: a=1; b=2"), "a=1; b=2")
  assert.equal(cleanCookie("  cna=xyz  "), "cna=xyz")
  assert.throws(() => cleanCookie(""), (e) => e.aliCode === "empty")
  assert.throws(() => cleanCookie("a=1\nb=2"), /单行可打印 ASCII/)
  assert.throws(() => cleanCookie("x".repeat(64 * 1024 + 1)), /过大/)
})

ok("parseUsedFraction：0~1 直取 / 0~100 归一 / 负数与垃圾拒收", () => {
  assert.equal(parseUsedFraction(0.24), 0.24)
  assert.equal(parseUsedFraction("0.5"), 0.5)
  assert.equal(parseUsedFraction(24), 0.24)
  assert.equal(parseUsedFraction(100), 1)
  assert.equal(parseUsedFraction(-1), null)
  assert.equal(parseUsedFraction("abc"), null)
  assert.equal(parseUsedFraction(null), null)
})

const env = (payload) => ({ code: "200", data: { DataV2: { ret: ["SUCCESS::调用成功"], data: { success: true, code: "SUCCESS", data: payload } } } })

ok("businessPayload：SUCCESS 信封取到业务层", () => {
  assert.deepEqual(businessPayload(env({ per1MonthPercentage: 0.39 })), { per1MonthPercentage: 0.39 })
})

ok("businessPayload：ConsoleNeedLogin → expired（要用户重新登录）", () => {
  try { businessPayload({ code: "ConsoleNeedLogin", data: {} }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "expired") }
})

ok("businessPayload：NotLogined → not-logined（提示抄错域）", () => {
  try { businessPayload({ code: "NotLogined" }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "not-logined") }
})

ok("businessPayload：ret 里藏 SESSION_EXPIRED → expired", () => {
  try { businessPayload({ data: { DataV2: { ret: ["FAIL_SYS_SESSION_EXPIRED::令牌过期"] } } }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "expired") }
})

ok("businessPayload：无法识别信封 → invalid（不带 Cookie 原文）", () => {
  try { businessPayload({ data: { other: 1 } }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "invalid") }
})

ok("secTokenOf：正常取 / ConsoleNeedLogin → expired / 缺 token → no-token", () => {
  assert.equal(secTokenOf({ data: { secToken: " tok-9 " } }), "tok-9")
  try { secTokenOf({ code: "ConsoleNeedLogin" }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "expired") }
  try { secTokenOf({ data: {} }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "no-token") }
})

const USAGE_MONTHLY = { per1MonthPercentage: 0.39, per1MonthResetTime: 1765440000000 }
const SUB_MONTHLY = { specCode: "standard", status: "active", endTime: 1767000000000, remainingDays: 21 }
const QUOTA_MONTHLY = { standard: { monthly: 20000, weekly: 5000, five_hour: 3000 } }

ok("buildAliSnapshot：月度独档形态（2026-09 起新账期）", () => {
  const snap = buildAliSnapshot(USAGE_MONTHLY, SUB_MONTHLY, QUOTA_MONTHLY)
  assert.equal(snap.usage.monthly.percent, 39)
  assert.equal(snap.usage.monthly.status, "ok")
  assert.equal(snap.usage.monthly.resetsAt, new Date(1765440000000).toISOString())
  // 周 / 5h 无读数 → 空态环
  assert.deepEqual(snap.usage.weekly, { status: "", percent: 0, resetsAt: "" })
  assert.deepEqual(snap.usage.rolling, { status: "", percent: 0, resetsAt: "" })
  assert.equal(snap.plan.name, "Standard")
  assert.equal(snap.quota.remaining.monthly, 20000 * (1 - 0.39))
  assert.equal(snap.quota.denominatorFailed, false)
})

ok("buildAliSnapshot：旧周度形态 + 5h 配置值不造环（真回读数才存在）", () => {
  const snap = buildAliSnapshot(
    { per1WeekPercentage: 50, per1WeekResetTime: 1765600000000 },   // 0~100 形态也兼容
    { specCode: "lite", endTime: 1767000000000 },
    { lite: { weekly: 1000, five_hour: 3000 } },                    // five_hour 只是配置，无 usage 读数
  )
  assert.equal(snap.usage.weekly.percent, 50)
  assert.deepEqual(snap.usage.rolling, { status: "", percent: 0, resetsAt: "" })
  assert.equal(snap.quota.limits.weekly, 1000)
  assert.equal(snap.quota.remaining.rolling, -1)   // -1 哨兵 = 无读数
})

ok("buildAliSnapshot：quota-config 缺失 → denominatorFailed（百分比照报）", () => {
  const snap = buildAliSnapshot(USAGE_MONTHLY, SUB_MONTHLY, null)
  assert.equal(snap.usage.monthly.percent, 39)
  assert.equal(snap.quota.denominatorFailed, true)
  assert.equal(snap.quota.remaining.monthly, -1)   // -1 哨兵 = 无读数
})

ok("buildAliSnapshot：全窗口无读数 → invalid 抛错（绝不静默画 0）", () => {
  assert.throws(() => buildAliSnapshot({}, null, null), /窗口/)
})

ok("buildAliSnapshot：比例用满 → exceeded 状态", () => {
  const snap = buildAliSnapshot({ per1MonthPercentage: 1 }, null, null)
  assert.equal(snap.usage.monthly.status, "exceeded")
  assert.equal(snap.usage.monthly.percent, 100)
})

ok("mergedCookie：按域过滤 / 过期删除 / 新值覆盖", () => {
  const base = "a=1; b=2"
  const merged = mergedCookie(base, [
    "b=9; Path=/; Domain=qianwenai.com",
    "c=3; Path=/; Domain=.other.com",            // 异域不收
    "d=4; Max-Age=0",                             // 过期删除
    "a=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT", // 已过期删除
  ], "cs-data.qianwenai.com")
  assert.equal(merged, "b=9")
})

ok("窗口定义与参考实现对齐（field/quota 三键齐全）", () => {
  assert.equal(ALI_WINDOWS.length, 3)
  assert.deepEqual(ALI_WINDOWS.map(w => w.key), ["rolling", "weekly", "monthly"])
  assert.ok(ALI_WINDOWS.every(w => w.field && w.reset && w.quota))
})

console.log("\nunit: " + passed + " passed" + (process.exitCode ? " (有失败)" : ""))