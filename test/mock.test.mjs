/**
 * mock.test.mjs — fetchCommandCode / fetchAliyun 全链路本地 mock 联调（不出网）。
 * 运行：node test/mock.test.mjs     （千问链路自带 ≥1.2s 串行节流，全程约 8~10 秒）
 *
 * 上游形态取自参考实现的样例（MAXeaglet mock_server.py / magpie 网关信封），
 * base 通过 opts 注入，验证请求头、表单参数、信封解析、降级路径与 cookie 滚动。
 */
import assert from "node:assert/strict"
import http from "node:http"
import { fetchCommandCode } from "../cc-fetch.js"
import { fetchAliyun } from "../aliyun-fetch.js"

const NOW_MS = Date.now()
const captured = {}   // 断言用：最后一次收到的请求细节

// ── 共用样例数据 ──────────────────────────────────────────────────────────────
const WHOAMI = { user: { id: "u_1", name: "Max", userName: "maxeagle" }, org: { id: "org_9" } }
const CREDITS = {
  credits: { monthlyCredits: 18.5, purchasedCredits: 0, freeCredits: 2, planId: "individual-goat", belowThreshold: false, creditThreshold: 1 },
  windowLimits: {
    limited: false, exceeded: null,
    fiveHour: { used: 1.23, cap: 5, exceeded: false, resetAt: NOW_MS + 3600e3 },
    weekly: { used: 12.5, cap: 40, exceeded: false, resetAt: NOW_MS + 3 * 864e5 },
  },
}
const SUBSCRIPTIONS = {
  success: true,
  data: { planId: "individual-goat", status: "active", currentPeriodStart: NOW_MS - 18 * 864e5, currentPeriodEnd: NOW_MS + 12 * 864e5, cancelAtPeriodEnd: false, pendingPhase: null },
}
const aliEnv = (payload) => JSON.stringify({ code: "200", data: { DataV2: { ret: ["SUCCESS::调用成功"], data: { success: true, code: "SUCCESS", data: payload } } } })
const ALI_USAGE = { per1MonthPercentage: 0.39, per1MonthResetTime: NOW_MS + 6 * 864e5 }
const ALI_SUB = { specCode: "standard", status: "active", endTime: NOW_MS + 21 * 864e5, remainingDays: 21 }
const ALI_QUOTA = { standard: { monthly: 20000, weekly: 5000, five_hour: 3000 } }

// ── 服务器 ───────────────────────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x")
  const seg = u.pathname.split("/").filter(Boolean)
  const send = (code, body, type, headers) => {
    res.writeHead(code, Object.assign({ "Content-Type": type || "application/json" }, headers || {}))
    res.end(body)
  }

  // CC 形态：/ok /subfail /unauth /garbage /snake（后续路径 /alpha/…；seg[1] 必须是 alpha，
  // 否则 /ok/info.json 之类会被误捕进 CC 分支）
  if (["ok", "subfail", "unauth", "garbage", "snake"].includes(seg[0]) && seg[1] === "alpha") {
    const shape = seg[0]
    const endpoint = "/" + seg.slice(1).join("/")
    captured.ccAuth = req.headers.authorization
    captured.ccUA = req.headers["user-agent"]
    if (shape === "unauth") return send(401, JSON.stringify({ error: "unauthorized" }))
    if (endpoint === "/alpha/whoami") return send(200, JSON.stringify(WHOAMI))
    if (endpoint === "/alpha/billing/credits") {
      if (shape === "garbage") return send(200, "<html>login page</html>", "text/html")
      if (shape === "snake") return send(200, JSON.stringify({
        data: {
          credits: { monthly_credits: 3.5, plan_id: "individual-go" },
          windowLimits: { five_hour: { used_credits: 1, cap_credits: 10, reset_at: NOW_MS + 7200e3 }, week: { used: 2, cap: 15 } },
        },
      }))
      return send(200, JSON.stringify(CREDITS))
    }
    if (endpoint === "/alpha/billing/subscriptions") {
      captured.ccSubQuery = u.search
      if (shape === "subfail" || shape === "snake") return send(500, JSON.stringify({ error: "internal" }))
      return send(200, JSON.stringify(SUBSCRIPTIONS))
    }
    return send(404, JSON.stringify({ error: "not found" }))
  }

  // 千问形态：/ok /needlogin /htmllogin /notlogined /quotafail
  const aliShape = seg[0]
  if (u.pathname.endsWith("/info.json")) {
    captured.aliInfoCookie = req.headers.cookie
    captured.aliInfoUA = req.headers["user-agent"]
    if (aliShape === "needlogin") return send(200, JSON.stringify({ code: "ConsoleNeedLogin", data: {} }))
    if (aliShape === "htmllogin") return send(200, "<html><body>login</body></html>", "text/html")
    return send(200, JSON.stringify({ code: "200", data: { secToken: "tok-abc" } }))
  }
  if (u.pathname.endsWith("/gateway")) {
    let body = ""
    req.on("data", (c) => { body += c })
    req.on("end", () => {
      const form = new URLSearchParams(body)
      const parsed = JSON.parse(form.get("params") || "{}")
      captured.aliForm = { action: u.searchParams.get("action"), secToken: form.get("sec_token"), api: parsed.Api, consoleSite: parsed.Data && parsed.Data.cornerstoneParam && parsed.Data.cornerstoneParam.consoleSite }
      captured.aliGatewayCookie = req.headers.cookie
      if (aliShape === "notlogined") return send(200, JSON.stringify({ code: "NotLogined" }))
      const api = String(parsed.Api || "")
      if (api.endsWith("/usage")) {
        // 带 Set-Cookie 验证滚动合并（无域属性 = 同主机收）
        return send(200, aliEnv(ALI_USAGE), "application/json", { "Set-Cookie": "sess-roll=42; Path=/" })
      }
      if (api.endsWith("/subscription")) return send(200, aliEnv(ALI_SUB))
      if (api.endsWith("/quota-config")) {
        if (aliShape === "quotafail") return send(500, JSON.stringify({ error: "timeout-ish" }))
        return send(200, aliEnv(ALI_QUOTA))
      }
      return send(200, aliEnv({}))
    })
    return
  }
  send(404, JSON.stringify({ error: "no shape" }))
})

await new Promise((r) => server.listen(0, "127.0.0.1", r))
const BASE = "http://127.0.0.1:" + server.address().port
const aliBase = (shape) => ({ userInfo: BASE + "/" + shape + "/info.json", gateway: BASE + "/" + shape + "/gateway" })

let passed = 0
const ok = async (name, fn) => {
  try { await fn(); passed++; console.log("  ✓ " + name) }
  catch (e) { console.error("  ✗ " + name + "\n    " + (e && e.stack || e)); process.exitCode = 1 }
}

console.log("cc-fetch 联调（mock）")

await ok("全量正常：三窗口 + 套餐 + 账号", async () => {
  const snap = await fetchCommandCode("cc-key-1", { base: BASE + "/ok", userAgent: "test-agent/1.0", timeoutMs: 8000 })
  assert.equal(snap.usage.rolling.percent, 24.6)
  assert.equal(snap.usage.weekly.percent, 31.3)
  assert.equal(snap.usage.monthly.percent, 73.6)
  assert.equal(snap.plan.name, "GOAT")
  assert.equal(snap.userName, "maxeagle")
  assert.equal(captured.ccAuth, "Bearer cc-key-1")
  assert.equal(captured.ccUA, "test-agent/1.0")
  assert.match(captured.ccSubQuery, /orgId=org_9/)   // whoami 的 orgId 传递到订阅端点
})

await ok("subscriptions 500：planId 走 credits 兜底，月环有百分比但无重置时间", async () => {
  const snap = await fetchCommandCode("cc-key-1", { base: BASE + "/subfail", timeoutMs: 8000 })
  assert.equal(snap.usage.monthly.percent, 73.6)
  assert.equal(snap.usage.monthly.resetsAt, "")
  assert.equal(snap.plan.name, "GOAT")
  assert.equal(snap.plan.status, "")
})

await ok("whoami 401 → unauthorized（不继续打其余端点）", async () => {
  try { await fetchCommandCode("bad", { base: BASE + "/unauth", timeoutMs: 8000 }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.ccCode, "unauthorized"); assert.match(e.message, /401/) }
})

await ok("credits 返回 HTML → 非 JSON 报错", async () => {
  try { await fetchCommandCode("k", { base: BASE + "/garbage", timeoutMs: 8000 }); assert.fail("应抛错") }
  catch (e) { assert.match(e.message, /非 JSON/) }
})

await ok("snake_case + data 信封 + 无订阅端点：go=10 折算 65%", async () => {
  const snap = await fetchCommandCode("k", { base: BASE + "/snake", timeoutMs: 8000 })
  assert.equal(snap.usage.rolling.percent, 10)               // 1/10
  assert.equal(snap.usage.weekly.percent, 13.3)              // 2/15
  assert.equal(snap.usage.monthly.percent, 65)               // (10-3.5)/10
  assert.ok(snap.usage.rolling.resetsAt)                     // reset_at 别名生效
  assert.equal(snap.credits.monthlyLeft, 3.5)
})

console.log("aliyun-fetch 联调（mock）")

await ok("全量正常：sec_token 提取 → 三网关调用 → 月度折算", async () => {
  const snap = await fetchAliyun("Cookie: login_qianwenai_ticket=T1; cna=x", { base: aliBase("ok"), timeoutMs: 8000 })
  assert.equal(snap.usage.monthly.percent, 39)
  assert.equal(snap.usage.weekly.status, "")                 // 月度独档：周/5h 空态
  assert.equal(snap.plan.name, "Standard")
  assert.equal(Math.round(snap.quota.remaining.monthly), 12200)
  assert.equal(snap.quota.denominatorFailed, false)
  // 请求头纪律：浏览器 UA + 原 Cookie（"Cookie:" 前缀已剥离）
  assert.match(captured.aliInfoUA, /^Mozilla\/5\.0/)
  assert.equal(captured.aliInfoCookie, "login_qianwenai_ticket=T1; cna=x")
  // 网关表单：action / sec_token / 内层 Api / consoleSite
  assert.equal(captured.aliForm.action, "BroadScopeAspnGateway")
  assert.equal(captured.aliForm.secToken, "tok-abc")
  assert.match(captured.aliForm.api, /tokenplan\/personal\/api\/v2\/quota-config$/)
  assert.equal(captured.aliForm.consoleSite, "QIANWENAI")
  // set-cookie 滚动：quota-config（最后一次）请求带上了 usage 响应的 sess-roll=42
  assert.match(captured.aliGatewayCookie, /sess-roll=42/)
})

await ok("info.json ConsoleNeedLogin → expired（重新登录提示）", async () => {
  try { await fetchAliyun("a=1", { base: aliBase("needlogin"), timeoutMs: 8000 }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "expired"); assert.match(e.message, /重新登录/) }
})

await ok("info.json 返回 HTML 登录页 → expired", async () => {
  try { await fetchAliyun("a=1", { base: aliBase("htmllogin"), timeoutMs: 8000 }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "expired") }
})

await ok("网关 NotLogined → not-logined（提示重抄 Cookie）", async () => {
  try { await fetchAliyun("cna=only-antibot", { base: aliBase("notlogined"), timeoutMs: 8000 }); assert.fail("应抛错") }
  catch (e) { assert.equal(e.aliCode, "not-logined") }
})

await ok("quota-config 500：百分比照报，denominatorFailed=true", async () => {
  const snap = await fetchAliyun("a=1", { base: aliBase("quotafail"), timeoutMs: 8000 })
  assert.equal(snap.usage.monthly.percent, 39)
  assert.equal(snap.quota.denominatorFailed, true)
  assert.equal(snap.plan.name, "Standard")   // subscription 仍成功
})

await ok("空 Cookie / 含换行：不发请求直接拒", async () => {
  await assert.rejects(() => fetchAliyun("", { base: aliBase("ok") }), (e) => e.aliCode === "empty")
  await assert.rejects(() => fetchAliyun("a=1\nb=2", { base: aliBase("ok") }), (e) => e.aliCode === "invalid")
})

server.close()
console.log("\nmock: " + passed + " passed" + (process.exitCode ? " (有失败)" : ""))