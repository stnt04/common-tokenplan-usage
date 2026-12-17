// @deepseek-ai/schemastery：DSH 设置表单依赖 Config 的原生 schema（toJSON + volatile 元数据）。
// 静态 ESM import 一旦在某个运行环境解析失败，会让整棵插件树加载失败，因此这里做两段式动态解析
// （createRequire → ESM 动态 import）。注意：解析失败时的最小 shim / looseConfig 只能保证模块可
// 加载，无法提供 toJSON 与 volatile 元数据 → settings.describe()/update() 都会失效、插件不可用。
// 因此 apply 入口会检测 zReal 缺失并显式报错、跳过激活（绝不静默降级成“看似加载成功但不可用”）。
async function resolveSchemaFactory() {
  try {
    const { createRequire } = await import("node:module");
    const anchor = typeof process.argv[1] === "string" && process.argv[1] !== "" ? process.argv[1] : process.execPath;
    const factory = createRequire(anchor)("@deepseek-ai/schemastery");
    if (factory != null && typeof factory.object === "function") return factory;
  } catch (e) { /* 落到 ESM 动态 import */ }
  try {
    // 第二段：从插件自身位置解析（profile 把 peer 装在本包旁边时走这条）
    const { createRequire: cr2 } = await import("node:module");
    const selfAnchor = new URL(import.meta.url);
    const req2 = cr2(selfAnchor);
    const factory2 = req2("@deepseek-ai/schemastery");
    if (factory2 != null && typeof factory2.object === "function") return factory2;
  } catch (e) { /* 落到 ESM 动态 import */ }
  try {
    const resolved = await import("@deepseek-ai/schemastery");
    const factory = (resolved && (resolved.default || resolved.Schema)) || null;
    return factory != null && typeof factory.object === "function" ? factory : null;
  } catch (e) { return null; }
}
const zReal = await resolveSchemaFactory();
// 内部构造用的兜底：真库缺失时用最小 shim，只为让模块能加载；宿主 schema 不导出（见下方 Config）
function makeSchemaShim() {
  var node = function () {
    var self = {
      default: function () { return self; }, volatile: function () { return self; }, role: function () { return self; },
      description: function () { return self; }, min: function () { return self; }, max: function () { return self; },
      optional: function () { return self; }, required: function () { return self; }, deprecated: function () { return self; },
      hidden: function () { return self; }, nullable: function () { return self; }
    };
    return self;
  };
  return { object: node, string: node, number: node, boolean: node, array: node, dict: node, any: node, union: node, "const": node, enum: node };
}
const z = zReal || makeSchemaShim();
import { GO_DATA_SNAPSHOT, fetchGoModelsLive, fetchFxLive, USER_AGENT as GO_USER_AGENT } from "./go-fetch.js"
import { fetchCommandCode } from "./cc-fetch.js"
import { fetchAliyun } from "./aliyun-fetch.js"
import { captureQwenCookie } from "./aliyun-cookie-capture.js"

export const name = "common-tokenplan-usage"
export const inject = ["settings", "timer"]

// ── 官方契约（DSH 0.3.x；最后实测 0.3.0-rc.3）──────────────────────────────────
// 插件导出 Config，Loader 解析后以第二个参数传给 apply；字段必须标记 `.volatile()`
// 才能被设置页读写，并在不重启插件的前提下就地生效。设置表单的 ns = 本行 patch 的 id
// （settings.describe() 按 entry.options.id 投影），因此 id 必须与客户端读取的 ns 一致。
//
// 本插件自带 settings.section 页面，因此禁用了自动生成的表单页（见 apply 内
// settings.configure({ auto: false })）——否则会出现两个重复的配置界面。

// 所有 schema 一律放进函数里构造：即便宿主包被解析到不兼容版本，也只会在函数里抛，
// 由调用处捕获并降级，绝不会让整个模块求值失败（模块求值失败会让整棵插件树加载失败）。
function buildConfigSchema() {
const UsageWindow = z.object({
  // 官方接口每个窗口返回的 status（正常为 "ok"）
  status: z.string().default(""),
  // 已用百分比（0~100，官方语义为 used）
  percent: z.number().default(0),
  // 窗口重置时间（ISO 8601 字符串；缺失时为空串）
  resetsAt: z.string().default(""),
})

const UsageSnapshot = z.object({
  rolling: UsageWindow.default({}),
  weekly: UsageWindow.default({}),
  monthly: UsageWindow.default({}),
})

// DeepSeek 官方余额（沿用原余额插件的字段形状与语义）
const BalanceInfo = z.object({
  isAvailable: z.boolean().default(false),
  currency: z.string().default(""),
  totalBalance: z.string().default(""),
  grantedBalance: z.string().default(""),
  toppedUpBalance: z.string().default(""),
})

// ── CommandCode 派生快照（cc-fetch.js buildCcSnapshot 的形状）──
const CcPlan = z.object({
  planId: z.string().default(""),
  name: z.string().default(""),
  status: z.string().default(""),
  periodStart: z.string().default(""),
  periodEnd: z.string().default(""),
  cancelAtPeriodEnd: z.boolean().default(false),
  monthlyTotal: z.number().default(-1),
})
// -1 哨兵 = 上游没给读数（界面显示 --；本宿主 schemastery 无 .nullable()，4.0.1 起禁用 nullable，
// 否则整个 Config 构造失败降级 looseConfig → volatile 元数据丢失 → 设置页读写全挂；0 是合法读数）
const CcCredits = z.object({
  monthlyLeft: z.number().default(-1),
  purchased: z.number().default(-1),
  free: z.number().default(-1),
  monthlyTotal: z.number().default(-1),
  belowThreshold: z.boolean().default(false),
  creditThreshold: z.number().default(-1),
})

// ── 阿里云·千问 Token Plan 派生快照（aliyun-fetch.js buildAliyunSnapshot 的形状）──
const AliPlan = z.object({
  specCode: z.string().default(""),
  name: z.string().default(""),
  status: z.string().default(""),
  endTime: z.string().default(""),
  remainingDays: z.number().default(-1),
})
const AliWindowNums = z.object({
  rolling: z.number().default(-1),
  weekly: z.number().default(-1),
  monthly: z.number().default(-1),
})
const AliQuota = z.object({
  limits: AliWindowNums.default({}),
  remaining: AliWindowNums.default({}),
  used: AliWindowNums.default({}),
  exact: z.boolean().default(false),
  denominatorFailed: z.boolean().default(false),
})

return z.object({
  // ── 用户可改 ──
  // 当前激活的用量源：opencode = OpenCode Go / commandcode = Command Code / aliyun = 阿里云·千问 Token Plan。
  // 三环 / 进度条 / 走势图始终显示激活源；每轮只拉激活源 + DeepSeek 余额。
  activeProvider: z.string().default("opencode").volatile(),
  // 旧版「手动覆盖」字段（保留读取以兼容已有配置）：
  // 0.3.x 客户端设置页的保存/清空已改走 DSH 凭据库（remote.credentials），不再写入这里；
  // 在设置页重新保存/清空时会把这些旧字段清空。凭据解析顺序：
  //   旧版手动字段 → 本插件独立凭据（COMMON_TOKENPLAN_USAGE_*，设置页保存到这里）→ 共享引用
  //   （OpenCode Go：OPENCODE_GO_API_KEY / OPENCODE_API_KEY；DeepSeek：DEEPSEEK_API_KEY；
  //    Command Code：COMMANDCODE_API_KEY；千问 Cookie：QIANWENAI_CONSOLE_COOKIE / BAILIAN_CONSOLE_COOKIE；
  //    千问 sec_token：QIANWENAI_CONSOLE_SEC_TOKEN）→ 环境变量
  apiKey: z.string().role("secret").default("").volatile(),
  deepseekApiKey: z.string().role("secret").default("").volatile(),
  commandcodeApiKey: z.string().role("secret").default("").volatile(),
  // 千问平台登录 Cookie（整行，单行 ASCII；只发往 qianwenai.com 两个固定主机）
  aliyunCookie: z.string().role("secret").default("").volatile(),
  // 可选 sec_token 旧版手动兜底（正常全自动从 info.json 取；会话过期时手配也无效）
  aliyunSecToken: z.string().role("secret").default("").volatile(),
  // 自动刷新间隔（分钟）：一次刷新同时更新「余额」与「OCG 用量」
  refreshMinutes: z.number().default(5).volatile(),
  // 浮窗显示开关
  widgetVisible: z.boolean().default(true).volatile(),
  // 浮窗大小：1 = 默认；0.9 小 / 1.1 大 / 1.2 更大 / 1.3 最大（客户端整体等比缩放）
  widgetScale: z.number().default(1).volatile(),
  sidebarEntry: z.boolean().default(false).volatile(),
  // 浮窗上是否显示左侧那一行余额（默认关：极简形态只留三环）
  showBalance: z.boolean().default(false).volatile(),
  // 浮窗左侧余额的数据来源：deepseek = DeepSeek 官方余额；quota = 按参考模型折算的 OCG 配额剩余
  pillBalanceSource: z.string().default("deepseek").volatile(),
  // 浮窗左侧选 OCG 配额剩余时，具体显示哪个参考模型的配额（空 = 已选中的第一个）
  pillQuotaModel: z.string().default("").volatile(),
  // 鼠标悬停浮层里两段余额各自是否显示（都不选则浮层只留进度条）
  tipShowBalance: z.boolean().default(true).volatile(),
  tipShowQuota: z.boolean().default(true).volatile(),
  tipShowPace: z.boolean().default(true).volatile(),
  // 用量进度口径：used = 显示已使用（默认），left = 显示剩余
  percentMode: z.string().default("used").volatile(),
  // 配额参考模型（模型 ID）：用「月度已用百分比 × 该模型的 Go 档月度配额」折算金额
  quotaRefModel: z.string().default("deepseek-v4.1-flash").volatile(),
  // 多选参考模型（最多 5 个）；空数组时回退到旧的单值 quotaRefModel
  quotaRefModels: z.array(z.string()).default([]).volatile(),
  // 计价币种：auto = 中文界面用 ¥ / 英文界面用 $；cny / usd 为强制
  currencyMode: z.string().default("auto").volatile(),
  // 极简模式（默认开）：三环嵌套（外 M / 中 W / 内 R）+ 环旁余额（只到元）
  minimalMode: z.boolean().default(true).volatile(),
  // 极简模式下外 / 中 / 内三环各显示哪个窗口（rolling = R 5 小时 / weekly = W 本周 / monthly = M 本月），
  // 三个值互不相同；设置页里选到已占用的窗口会与另一环自动交换
  ringOuter: z.string().default("monthly").volatile(),
  ringMiddle: z.string().default("weekly").volatile(),
  ringInner: z.string().default("rolling").volatile(),
  // 配色（3.5.0）：每一处进度条都有「正常 / 警告 / 危险」三档颜色。
  // 统一配色开（默认）= 一整套三档颜色同时覆盖「环状进度」（浮窗三环，含极简嵌套）与
  // 「条状进度」（悬停浮层 + 设置页「用量数据」的三根条）；关闭后两处各自独立、各有三档。
  // 空字符串 = 该档的主题默认色（正常 = 主题成功绿；警告 = 橙；危险 = 红）。
  // colorFollowHost = 正常档改用宿主强调色（--dsw-alias-brand-primary，随宿主主题实时变化），
  // 警告 / 危险保持不变；用户一旦手动给正常档选色，客户端会自动取消跟随。
  colorUnified: z.boolean().default(true).volatile(),
  colorFollowHost: z.boolean().default(false).volatile(),
  colorAll: z.string().default("").volatile(),
  colorAllWarn: z.string().default("").volatile(),
  colorAllDanger: z.string().default("").volatile(),
  colorRing: z.string().default("").volatile(),
  colorRingWarn: z.string().default("").volatile(),
  colorRingDanger: z.string().default("").volatile(),
  colorBar: z.string().default("").volatile(),
  colorBarWarn: z.string().default("").volatile(),
  colorBarDanger: z.string().default("").volatile(),
  // 浮窗锚定（「最近锚线」模型）：拖动松手时只记「锚线 + 偏移」，窗口或输入框
  // 尺寸变化时按锚线重算像素位置，而不是记住绝对坐标。
  // 默认 = 窗口左下角（贴左边 7px、距底 9.2px）—— 「重置位置」按钮回到这里。
  // 水平锚线：card-left | card-right | view-left | view-right
  // 垂直锚线：card-top | card-bottom | view-top | view-bottom
  // 默认位置 = 窗口左下角（贴左边 7px、距底 9.2px）；「重置位置」与「恢复默认设置」都回到这里
  widgetAnchorX: z.string().default("view-left").volatile(),
  widgetOffsetX: z.number().default(7).volatile(),
  widgetAnchorY: z.string().default("view-bottom").volatile(),
  widgetOffsetY: z.number().default(-9.2).volatile(),
  // 手动刷新请求计数：客户端递增以触发宿主立即重新拉取
  refreshRequest: z.number().default(0).volatile(),
  // 「更新中」信号：宿主每轮真正开始拉取前自增。宿主是拉取完成后才写 lastUpdated 的，
  // 客户端看不到自动刷新的更新中阶段；靠这个字段，自动刷新也能亮起与手动点击同一套边框流光。
  refreshTick: z.number().default(0).volatile(),
  // ── 千问 Cookie 一键获取（4.1.0）──
  // 客户端递增 aliCaptureRequest 触发宿主打开受控浏览器（独立临时配置，不碰日常浏览器）并自动抓取
  // 千问控制台整行 Cookie；递增 aliCaptureCancel 取消。aliCaptureState / aliCaptureMessage 由宿主
  // 回写供设置页展示状态，绝不包含 Cookie 值。
  aliCaptureRequest: z.number().default(0).volatile(),
  aliCaptureCancel: z.number().default(0).volatile(),
  aliCaptureState: z.string().default("idle").volatile(),
  aliCaptureMessage: z.string().default("").volatile(),
  // ── 以下为宿主写入的派生快照（客户端经 remote.settings.describe() 读取）──
  // keyStatus 的默认值必须是「尚未探测」而不是「未配置」：客户端把 missing 当警告态，
  // 拿它做默认值会让浮窗在拿到真实快照之前就先画成错误色。
  keyStatus: z.string().default("loading").volatile(),
  keyHint: z.string().default("").volatile(),
  usageError: z.string().default("").volatile(),
  usage: UsageSnapshot.default({}).volatile(),
  balanceKeyStatus: z.string().default("loading").volatile(),
  balanceKeyHint: z.string().default("").volatile(),
  balanceError: z.string().default("").volatile(),
  balance: BalanceInfo.default({}).volatile(),
  // 本轮刷新的时间（余额与用量同一轮更新）
  lastUpdated: z.string().default("").volatile(),
  // 当前插件版本（设置页标题右侧显示的小字）
  pluginVersion: z.string().default("").volatile(),
  // ── OpenCode Go 模型表（Go 档月度配额，美元）与 USD/CNY 汇率 ──
  // 抓取成功 source = live；失败回退内置快照 source = snapshot，并把错误原样留在 error 里
  // go：>0 = 月度配额美元数；0 = 免费模型；-1 = 无限制
  goModels: z.array(z.object({
    id: z.string().default(""),
    name: z.string().default(""),
    go: z.number().default(0),
  })).default([]).volatile(),
  goModelsAt: z.string().default("").volatile(),
  goModelsSource: z.string().default("").volatile(),
  goModelsError: z.string().default("").volatile(),
  fxUsdCny: z.number().default(0).volatile(),
  fxAt: z.string().default("").volatile(),
  // 汇率数据本身的日期（第三方源提供：er-api 给 UTC 时间戳，frankfurter 给 ECB 参考日）
  fxRateDate: z.string().default("").volatile(),
  fxSource: z.string().default("").volatile(),
  fxError: z.string().default("").volatile(),
  // ── Command Code 派生快照（宿主写入，客户端只读）──
  ccKeyStatus: z.string().default("loading").volatile(),
  ccKeyHint: z.string().default("").volatile(),
  ccError: z.string().default("").volatile(),
  ccUsage: UsageSnapshot.default({}).volatile(),
  ccPlan: CcPlan.default({}).volatile(),
  ccCredits: CcCredits.default({}).volatile(),
  ccUserName: z.string().default("").volatile(),
  ccLimited: z.boolean().default(false).volatile(),
  ccExceededWindow: z.string().default("").volatile(),
  // ── 阿里云·千问 Token Plan 派生快照（宿主写入，客户端只读）──
  aliKeyStatus: z.string().default("loading").volatile(),
  aliKeyHint: z.string().default("").volatile(),
  aliError: z.string().default("").volatile(),
  aliUsage: UsageSnapshot.default({}).volatile(),
  aliPlan: AliPlan.default({}).volatile(),
  aliQuota: AliQuota.default({}).volatile(),
})
}

// 仅用于“没有真 schemastery 时让模块能加载”的占位（零宿主依赖）：它只满足 ~standard 校验器，
// 没有 toJSON / volatile 元数据，DSH 的 settings 表单会拒绝它。因此 applyImpl 会在 zReal 缺失时
// 显式报错并跳过激活；不要把这个 fallback 当成可用的配置能力。
const looseConfig = {
  "~standard": {
    version: 1,
    vendor: "common-tokenplan-usage",
    validate: function (value) {
      return { value: value && typeof value === "object" && !Array.isArray(value) ? value : {} };
    }
  }
};

let realConfig = null;
if (zReal) {
  try {
    const built = buildConfigSchema();
    const std = built && built["~standard"];
    if (std && typeof std.validate === "function") realConfig = built;
    else console.warn("[common-tokenplan-usage] Config schema 缺少 ~standard，已降级为宽松校验");
  } catch (e) {
    console.warn("[common-tokenplan-usage] 构造 Config schema 失败，已降级为宽松校验：" + ((e && e.message) || e));
  }
}
export const Config = realConfig || looseConfig;

const OCG_ENDPOINT = "https://opencode.ai/zen/go/v1/usage"
const DS_ENDPOINT = "https://api.deepseek.com/user/balance"
// 凭据名按顺序尝试：本插件自己的独立条目排第一（设置页「保存」写入这里，不会覆盖
// 用户给 DSH 其它功能配置的共享凭据）；之后回退到共享的 DSH 凭据 / 环境变量。
const PLUGIN_CRED_PREFIX = "COMMON_TOKENPLAN_USAGE_"
const OCG_CREDENTIALS = [PLUGIN_CRED_PREFIX + "OPENCODE_GO_API_KEY", "OPENCODE_GO_API_KEY", "OPENCODE_API_KEY"]
const DS_CREDENTIALS = [PLUGIN_CRED_PREFIX + "DEEPSEEK_API_KEY", "DEEPSEEK_API_KEY"]
const CC_CREDENTIALS = [PLUGIN_CRED_PREFIX + "COMMANDCODE_API_KEY", "COMMANDCODE_API_KEY"]
// 千问平台登录 Cookie：本插件条目 → QIANWENAI_CONSOLE_COOKIE → 兼容 dsh-token-plan-quota 的 BAILIAN_CONSOLE_COOKIE
const ALI_CREDENTIALS = [PLUGIN_CRED_PREFIX + "QIANWENAI_COOKIE", "QIANWENAI_CONSOLE_COOKIE", "BAILIAN_CONSOLE_COOKIE"]
// 千问 sec_token 的可选兜底（手配仅用于 info.json 取不到 token 的场景）
const ALI_TOKEN_CREDENTIALS = [PLUGIN_CRED_PREFIX + "QIANWENAI_SEC_TOKEN", "QIANWENAI_CONSOLE_SEC_TOKEN"]
const PROVIDERS = ["opencode", "commandcode", "aliyun"]
function normProvider(v) {
  const s = String(v || "")
  return PROVIDERS.indexOf(s) >= 0 ? s : "opencode"
}
// 官方文档明确要求客户端自报身份（"Identify itself with its own user agent, such as
// my-coding-agent/1.0, rather than a generic SDK or HTTP-library name"）；两个接口都带上。
const USER_AGENT = GO_USER_AGENT
// 版本号唯一来源：从 UA 里解析，避免在第四处再写一遍字面量
const PLUGIN_VERSION = (USER_AGENT.match(/common-tokenplan-usage\/([0-9.]+)/) || [, ""])[1]
// 单请求总超时。跨国链路偶发慢连接，15s 偏紧，放宽到 20s（inflight 去重，不会叠加请求）。
const REQUEST_TIMEOUT_MS = 20000

// 把网络层失败的真实内因摊开：undici 只抛 `TypeError: fetch failed`，
// 真正的 DNS / 连接超时 / TLS / 连接重置都藏在 error.cause 里（如 UND_ERR_CONNECT_TIMEOUT）。
// 不带出来就无法判断到底是"接口挂了"还是"本机网络抖了"。
function describeError(e) {
  const msg = (e && e.message) || String(e)
  const cause = e && e.cause
  if (!cause) return msg
  const code = cause.code || cause.name || ""
  let cmsg = String(cause.message || cause)
  // 去掉 undici 附带的冗长地址列表，只留可读结论
  cmsg = cmsg.replace(/\s*\(attempted addresses?:[^)]*\)/i, "").trim()
  if (cmsg.length > 120) cmsg = cmsg.slice(0, 120) + "…"
  const detail = code && cmsg && cmsg !== code ? code + "：" + cmsg : (code || cmsg)
  return detail ? msg + "（" + detail + "）" : msg
}

function maskKey(key) {
  if (!key) return ""
  // 短 Key 只留尾 2 位：8~11 位的 Key 若用「前 3 + 后 4」会暴露 7 位
  if (key.length < 12) return "****" + key.slice(-2)
  return key.slice(0, 3) + "****" + key.slice(-4)
}

// Cookie 脱敏：绝不露出任何 Cookie 值，只报「已配置 + 长度」（客户端 hint 只显示这个）
function maskCookie(cookie) {
  if (!cookie) return ""
  return "Cookie ****（" + cookie.length + " 字符）"
}

// 读取 volatile 配置引用：Loader 在 volatile 路径放的是稳定引用（.get() 取当前快照），
// 非 volatile 或缺失字段则可能是普通值，两者都要能读。
function vget(ref, fallback) {
  if (ref && typeof ref.get === "function") {
    const v = ref.get()
    return v === undefined ? fallback : v
  }
  return ref === undefined || ref === null ? fallback : ref
}

function toNumber(v) {
  if (typeof v === "number" && isFinite(v)) return v
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v)
    if (isFinite(n)) return n
  }
  return null
}

function normalizeIso(value) {
  if (typeof value !== "string" || !value) return ""
  const ts = Date.parse(value)
  if (!isFinite(ts)) return ""
  return new Date(ts).toISOString()
}

// 单个 OCG 窗口的容错解析。官方当前返回 { status, percent, resetsAt }，
// 但该端点并非长期冻结的公开契约：这里同时接受「剩余百分比」「已用/额度金额」
// 以及「距重置秒数」等常见变体，避免接口微调就让整条链路失效。
function pickWindow(raw) {
  const w = raw && typeof raw === "object" ? raw : {}
  const status = typeof w.status === "string" ? w.status : ""

  let percent = null
  for (const k of ["percent", "usedPercent", "used_percent", "usagePercent", "usage_percent"]) {
    const n = toNumber(w[k])
    if (n !== null) { percent = n; break }
  }
  if (percent === null) {
    for (const k of ["remainingPercent", "remaining_percent", "leftPercent", "left_percent"]) {
      const n = toNumber(w[k])
      if (n !== null) { percent = 100 - n; break }
    }
  }
  if (percent === null) {
    const used = toNumber(w.used) ?? toNumber(w.usedDollars) ?? toNumber(w.spend) ?? toNumber(w.spent)
    const limit = toNumber(w.limit) ?? toNumber(w.limitDollars) ?? toNumber(w.cap)
    if (used !== null && limit !== null && limit > 0) percent = (used / limit) * 100
  }
  if (percent === null) percent = 0
  // 夹到 0~100，保留一位小数（进度条宽度用得上）
  percent = Math.min(100, Math.max(0, Math.round(percent * 10) / 10))

  let resetsAt = ""
  for (const k of ["resetsAt", "resets_at", "resetAt", "reset_at"]) {
    resetsAt = normalizeIso(w[k])
    if (resetsAt) break
  }
  if (!resetsAt) {
    for (const k of ["resetInSec", "resetsInSeconds", "resetsInSec", "resetInSeconds", "secondsUntilReset"]) {
      const n = toNumber(w[k])
      if (n !== null) { resetsAt = new Date(Date.now() + n * 1000).toISOString(); break }
    }
  }
  return { status, percent, resetsAt }
}

async function fetchUsage(key) {
  const res = await fetch(OCG_ENDPOINT, {
    method: "GET",
    headers: { Authorization: "Bearer " + key, Accept: "application/json", "User-Agent": USER_AGENT },
    // 不跟随重定向：避免把 API Key 交给别的源（key 只发往规范主机）
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  let bodyText = ""
  try {
    bodyText = await res.text()
  } catch (e) { /* 保留空串 */ }
  if (res.status === 401) throw new Error("API Key 无效或已失效（HTTP 401）")
  if (res.status === 403) throw new Error("该 Key 没有 OpenCode Go 订阅（HTTP 403）")
  if (!res.ok) {
    let detail = bodyText.slice(0, 200)
    try {
      const j = JSON.parse(bodyText)
      if (j && j.error && j.error.message) detail = j.error.message
    } catch (e) { /* 非 JSON 错误体 */ }
    throw new Error("HTTP " + res.status + (detail ? "：" + detail : ""))
  }
  let parsed
  try {
    parsed = JSON.parse(bodyText)
  } catch (e) {
    throw new Error("用量接口返回非 JSON：" + bodyText.slice(0, 120))
  }
  const u = parsed && typeof parsed.usage === "object" && parsed.usage ? parsed.usage : parsed
  const hasAny = u && (u.rolling || u.weekly || u.monthly || u.fiveHour || u["5h"] || u.week || u.month || u.session)
  if (!hasAny) {
    throw new Error("用量接口返回结构不符合预期：" + bodyText.slice(0, 160))
  }
  return {
    rolling: pickWindow(u.rolling || u.fiveHour || u["5h"] || u.session),
    weekly: pickWindow(u.weekly || u.week),
    monthly: pickWindow(u.monthly || u.month),
  }
}

async function fetchBalance(key) {
  const res = await fetch(DS_ENDPOINT, {
    method: "GET",
    headers: { Authorization: "Bearer " + key, Accept: "application/json", "User-Agent": USER_AGENT },
    // 与其它带鉴权请求一致：不跟随重定向，避免把 API Key 带到非预期主机
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  let bodyText = ""
  try {
    bodyText = await res.text()
  } catch (e) { /* 保留空串 */ }
  if (!res.ok) {
    let detail = bodyText.slice(0, 200)
    try {
      const j = JSON.parse(bodyText)
      if (j && j.error && j.error.message) detail = j.error.message
    } catch (e) { /* 非 JSON 错误体 */ }
    throw new Error("HTTP " + res.status + (detail ? "：" + detail : ""))
  }
  let parsed
  try {
    parsed = JSON.parse(bodyText)
  } catch (e) {
    throw new Error("余额接口返回非 JSON：" + bodyText.slice(0, 120))
  }
  const infos = Array.isArray(parsed.balance_infos) ? parsed.balance_infos : []
  const row = infos.find((i) => i && i.currency === "CNY") || infos[0] || null
  return {
    isAvailable: !!parsed.is_available,
    currency: row && row.currency != null ? String(row.currency) : "",
    totalBalance: row && row.total_balance != null ? String(row.total_balance) : "",
    grantedBalance: row && row.granted_balance != null ? String(row.granted_balance) : "",
    toppedUpBalance: row && row.topped_up_balance != null ? String(row.topped_up_balance) : "",
  }
}

// configEditor.edit() 内部走 hmr.runExclusive()，而事务不可嵌套；「客户端写配置 →
// Loader 就地提交 volatile 值并派发 loader/volatile-update → 插件回写快照」这条链路
// 本身就处在那次写入的事务里，直接回写会被拒（HMR transactions cannot be nested），
// 刷新结果因此永远落不了盘。这里用 hmr 自己的 AsyncLocalStorage.exit() 起一个干净
// 上下文，让回写作为独立顶层事务排进 HMR 队列；无 hmr 时直接执行。
function outsideTransaction(ctx, run) {
  const hmr = ctx.get("hmr")
  const executing = hmr && hmr.executing
  if (executing && typeof executing.exit === "function") return executing.exit(run)
  return run()
}

function applyImpl(ctx, config) {
  // 没有真实的 schemastery 就没有可用的 Config schema：settings 无法投影 volatile 字段，
  // describe/update 都会失败。与其静默加载一个“看起来在、实际读不到也写不回”的空壳，
  // 不如明确报错并跳过激活（不显示浮窗 / 不写配置）。
  if (!zReal) {
    const msg = "[common-tokenplan-usage] 无法解析宿主包 @deepseek-ai/schemastery：本插件需要它的原生 Config schema 才能读写设置，已跳过激活。请确认运行环境可解析 @deepseek-ai/schemastery ^3.18.5（或更新本插件）。"
    const logger = typeof ctx.logger === "function" ? ctx.logger("common-tokenplan-usage") : null
    if (logger && typeof logger.error === "function") logger.error(msg)
    else console.error(msg)
    return
  }
  // ── 启动能力自检（护栏）─────────────────────────────────────────────────────
  // 宿主 API 契约变更时给出可读警告并安全跳过，而不是抛 TypeError 让整条目静默不激活。
  // 校验项 = 本插件实际使用的宿主契约。
  const missing = []
  if (!ctx.settings || typeof ctx.settings.configure !== "function" || typeof ctx.settings.update !== "function") missing.push("ctx.settings.configure()/update()")
  if (typeof ctx.effect !== "function") missing.push("ctx.effect()")
  if (typeof ctx.on !== "function") missing.push("ctx.on()")
  if (typeof ctx.get !== "function") missing.push("ctx.get()")
  if (typeof ctx.timeout !== "function" || typeof ctx.interval !== "function") missing.push("ctx.timeout()/ctx.interval()")
  if (missing.length > 0) {
    const msg = `[common-tokenplan-usage] 宿主契约不匹配，已跳过激活（本插件按 DSH 0.3.x 插件契约编写，最后实测 0.3.0-rc.3）。缺失：${missing.join("、")}。请把 DSH 回退到已验证版本，或更新本插件。`
    const logger = typeof ctx.logger === "function" ? ctx.logger("common-tokenplan-usage") : null
    if (logger && typeof logger.warn === "function") logger.warn(msg)
    else console.warn(msg)
    return
  }
  // 附加核对：客户端经 remote.settings 读写本行配置，依赖这两个方法存在。
  // 它们缺失时插件自身的刷新 / 回写链路仍能跑通，所以只告警、不跳过激活。
  const advisory = []
  if (!ctx.settings || typeof ctx.settings.describe !== "function") advisory.push("ctx.settings.describe()")
  if (!ctx.settings || typeof ctx.settings.replace !== "function") advisory.push("ctx.settings.replace()")
  if (advisory.length > 0) {
    const msg = `[common-tokenplan-usage] 宿主 settings 服务缺少 ${advisory.join("、")}：插件自身刷新仍可用，但设置页的读写可能失效，请核对 DSH 版本。`
    const logger = typeof ctx.logger === "function" ? ctx.logger("common-tokenplan-usage") : null
    if (logger && typeof logger.warn === "function") logger.warn(msg)
    else console.warn(msg)
  }
  const settings = ctx.settings

  // 表单 ns = 本行 patch 的 id
  function ownEntryId() {
    try {
      const id = ctx.fiber && ctx.fiber.entry && ctx.fiber.entry.options && ctx.fiber.entry.options.id
      if (typeof id === "string" && id) return id
    } catch (e) { /* 取不到则回退到 cordis.patch.yml 中声明的 id */ }
    return "common-tokenplan-usage"
  }
  const ENTRY_ID = ownEntryId()

  // 本插件自带 settings.section 页面，禁止为它再自动生成一个表单页。
  // 失败不致命（最多出现一个重复的自动页），所以只提示不抛出。
  ctx.effect(function () {
    try {
      return settings.configure({ auto: false }, ctx.fiber)
    } catch (e) {
      console.warn("[common-tokenplan-usage] 关闭自动配置页失败（可能出现重复页面）：" + ((e && e.message) || e))
      return undefined
    }
  })

  function readCfg() {
    return {
      activeProvider: normProvider(vget(config.activeProvider, "opencode")),
      apiKey: String(vget(config.apiKey, "") || ""),
      deepseekApiKey: String(vget(config.deepseekApiKey, "") || ""),
      commandcodeApiKey: String(vget(config.commandcodeApiKey, "") || ""),
      aliyunCookie: String(vget(config.aliyunCookie, "") || ""),
      aliyunSecToken: String(vget(config.aliyunSecToken, "") || ""),
      refreshMinutes: Number(vget(config.refreshMinutes, 5)),
      refreshRequest: Number(vget(config.refreshRequest, 0)) || 0,
      refreshTick: Number(vget(config.refreshTick, 0)) || 0,
      aliCaptureRequest: Number(vget(config.aliCaptureRequest, 0)) || 0,
      aliCaptureCancel: Number(vget(config.aliCaptureCancel, 0)) || 0,
      aliCaptureState: String(vget(config.aliCaptureState, "idle") || "idle"),
      aliCaptureMessage: String(vget(config.aliCaptureMessage, "") || ""),
    }
  }

  // 派生快照回写：写入本行 Config 后，客户端经 remote.settings.describe() 读到新值。
  const reportedWriteErrors = new Set()
  async function writeBack(patch) {
    try {
      await outsideTransaction(ctx, function () { return settings.update(ENTRY_ID, patch) })
    } catch (e) {
      const msg = (e && e.message) || String(e)
      // 不再把所有设置写入错误静音：每个不同的错误至少报一次，方便定位契约/时序问题。
      // （停机瞬间仍可能出现 "No configurable plugin entry" 之类的一次性噪音，去重后只打一行。）
      if (!reportedWriteErrors.has(msg)) {
        if (reportedWriteErrors.size >= 32) reportedWriteErrors.clear()
        reportedWriteErrors.add(msg)
        console.error("[common-tokenplan-usage] 写回快照失败（同一错误仅报一次）：" + msg)
      }
    }
  }

  // 取 Key：旧版手动字段优先（兼容旧配置），其次 DSH 凭据库（多个候选名依次尝试，库本身已含环境变量回落），最后进程环境变量
  // （COMMANDCODE_API_KEY 等常见 env 命名，参考 gaigaichao/dsh-commandcode-usage）。
  // answered=false 表示「凭据服务还没给出结论」（服务未挂载或解析异常），
  // 这种情况属于启动时序，不能据此判定「未配置」。
  // mask 可选：Cookie 类凭据用 maskCookie（绝不露出值）。
  async function resolveKey(manual, names, mask) {
    const maskOf = typeof mask === "function" ? mask : maskKey
    if (manual) return { key: manual, status: "manual", hint: maskOf(manual), answered: true }
    const credentials = ctx.get("credentials")
    let threw = false
    if (credentials && typeof credentials.resolve === "function") {
      for (const name of names) {
        try {
          const hit = await credentials.resolve(name)
          if (hit && hit.value) {
            return { key: hit.value, status: "auto", hint: maskOf(hit.value) + "（" + name + "）", answered: true }
          }
        } catch (e) {
          threw = true
        }
      }
    }
    // 凭据库没有 → 按同样顺序试进程环境变量（credentials 服务缺席时这是唯一的兜底）
    for (const envName of names) {
      const envVal = envName && process.env[envName]
      if (typeof envVal === "string" && envVal.length > 0) {
        return { key: envVal, status: "auto", hint: maskOf(envVal) + "（env " + envName + "）", answered: true }
      }
    }
    if (!credentials || typeof credentials.resolve !== "function") {
      return { key: "", status: "missing", hint: "", answered: false }
    }
    return { key: "", status: "missing", hint: "", answered: !threw }
  }

  // 未取到 Key / 凭据未就绪时的重试阶梯。credentials 服务在组合后期才注册，
  // 启动瞬间拿不到它属于正常时序；取到 Key 即归零。
  const MISSING_RETRY_DELAYS = [3000, 8000, 20000, 40000, 60000, 120000]
  let missingRetries = 0
  const retryDisposers = []
  function scheduleMissingRetry() {
    if (missingRetries >= MISSING_RETRY_DELAYS.length) return
    const delay = MISSING_RETRY_DELAYS[missingRetries]
    missingRetries++
    retryDisposers.push(ctx.timeout(function () { refreshAll().catch(function () {}) }, delay))
    trimRetries()
  }
  function trimRetries() {
    if (retryDisposers.length > 24) retryDisposers.splice(0, retryDisposers.length - 24)
  }

  // 拉取失败后的抗抖动重试：本机网络偶发抖动（DNS、连接超时、连接重置）不该让浮窗一直停在
  // 告警色，也不该等一整个刷新周期。四段共约 71 秒覆盖常见抖动窗口，成功即归零。
  const FETCH_RETRY_DELAYS = [3000, 8000, 20000, 40000]
  let fetchRetryStep = 0
  function scheduleFetchRetry() {
    if (fetchRetryStep >= FETCH_RETRY_DELAYS.length) return
    const delay = FETCH_RETRY_DELAYS[fetchRetryStep]
    fetchRetryStep++
    retryDisposers.push(ctx.timeout(function () { refreshAll().catch(function () {}) }, delay))
    trimRetries()
  }

  // 最后一份「成功快照」：① 启动早期凭据未就绪时挡住误判；
  // ② 单次拉取失败时保住浮窗上的数字。初值直接取配置里上一次成功写入的快照，
  // 因此刷新页面、重启宿主后立刻可用，不依赖任何一次新的网络往返。
  // 三个用量源各自独立保存（切源不丢各自的历史成功）。
  function readLastGood() {
    const out = { usage: null, balance: null, cc: null, ali: null }
    try {
      const u = vget(config.usage, null)
      const ks = String(vget(config.keyStatus, "") || "")
      if (u && typeof u === "object" && u.monthly && typeof u.monthly === "object" && ks && ks !== "missing") {
        out.usage = { keyStatus: ks, keyHint: String(vget(config.keyHint, "") || ""), usage: u }
      }
    } catch (e) { /* 读不到就当没有历史成功 */ }
    try {
      const b = vget(config.balance, null)
      const ks = String(vget(config.balanceKeyStatus, "") || "")
      if (b && typeof b === "object" && b.totalBalance && ks && ks !== "missing") {
        out.balance = { keyStatus: ks, keyHint: String(vget(config.balanceKeyHint, "") || ""), balance: b }
      }
    } catch (e) { /* 读不到就当没有历史成功 */ }
    try {
      const u = vget(config.ccUsage, null)
      const ks = String(vget(config.ccKeyStatus, "") || "")
      if (u && typeof u === "object" && (u.rolling || u.weekly || u.monthly) && ks && ks !== "missing" && ks !== "loading") {
        out.cc = {
          keyStatus: ks, keyHint: String(vget(config.ccKeyHint, "") || ""), usage: u,
          plan: vget(config.ccPlan, {}) || {}, credits: vget(config.ccCredits, {}) || {},
          userName: String(vget(config.ccUserName, "") || ""),
          limited: vget(config.ccLimited, false) === true,
          exceededWindow: String(vget(config.ccExceededWindow, "") || ""),
        }
      }
    } catch (e) { /* 同上 */ }
    try {
      const u = vget(config.aliUsage, null)
      const ks = String(vget(config.aliKeyStatus, "") || "")
      if (u && typeof u === "object" && (u.rolling || u.weekly || u.monthly) && ks && ks !== "missing" && ks !== "loading") {
        out.ali = {
          keyStatus: ks, keyHint: String(vget(config.aliKeyHint, "") || ""), usage: u,
          plan: vget(config.aliPlan, {}) || {}, quota: vget(config.aliQuota, {}) || {},
        }
      }
    } catch (e) { /* 同上 */ }
    return out
  }
  const lastGoodInit = readLastGood()
  let lastGoodUsage = lastGoodInit.usage
  let lastGoodBalance = lastGoodInit.balance
  let lastGoodCc = lastGoodInit.cc
  let lastGoodAli = lastGoodInit.ali

  // 模型表与汇率的进程内缓存：自动刷新按 TTL 复用，手动刷新（force）与 Key 变更强制重抓。
  // 抓取失败一律回退内置快照，并把错误原样带出去 —— 界面要明确点名是哪一项失败。
  const GO_TTL_MS = 24 * 3600 * 1000
  const FX_TTL_MS = 3600 * 1000
  let goCache = null
  let fxCache = null

  // 线上 API 对“无月度额度”的模型返回 monthly_usage: null（fetchGoModelsLive 归一为 go: null）。
  // 统一落成 -1，避免 schemastery 对 null 套用 default(0) 后，客户端把它显示成“免费”，
  // 与内置快照路径（null → -1 → 无限制）出现同一模型两套口径。
  function normalizeGoModels(list) {
    return (Array.isArray(list) ? list : []).map(function (x) {
      return {
        id: String(x && x.id || ""),
        name: String(x && x.name || x && x.id || ""),
        go: x && typeof x.go === "number" && isFinite(x.go) ? x.go : -1,
      }
    }).filter(function (x) { return x.id })
  }

  async function ensureGoModels(force) {
    if (!force && goCache && !goCache.error && Date.now() - goCache.atMs < GO_TTL_MS) return goCache
    try {
      const r = await fetchGoModelsLive(REQUEST_TIMEOUT_MS)
      goCache = { models: normalizeGoModels(r.models), at: r.at, atMs: Date.now(), source: "live", error: "" }
    } catch (e) {
      goCache = {
        models: normalizeGoModels(GO_DATA_SNAPSHOT.models),
        at: GO_DATA_SNAPSHOT.snapshotDate,
        atMs: Date.now(),
        source: "snapshot",
        error: describeError(e),
      }
    }
    return goCache
  }

  async function ensureFx(force) {
    if (!force && fxCache && !fxCache.error && Date.now() - fxCache.atMs < FX_TTL_MS) return fxCache
    try {
      const r = await fetchFxLive(REQUEST_TIMEOUT_MS)
      // at 用「本插件抓取成功的时刻」：第三方汇率的 date 是它自己的更新日（多为一天一次），
      // 直接拿来显示会让人误以为手动刷新没生效；它另存 rateDate，仅在小字提示里说明数据日期。
      fxCache = { usdCny: r.usdCny, rateDate: r.date, at: new Date().toISOString(), atMs: Date.now(), source: "live", error: "" }
    } catch (e) {
      fxCache = {
        usdCny: GO_DATA_SNAPSHOT.fx.usdCny,
        rateDate: GO_DATA_SNAPSHOT.fx.date,
        at: new Date().toISOString(),
        atMs: Date.now(),
        source: "snapshot",
        error: describeError(e),
      }
    }
    return fxCache
  }

  let inflight = null
  let pendingForce = false
  let pendingRun = null
  async function refreshAll(force) {
    if (inflight) return inflight
    inflight = (async function () {
      const cfg = readCfg()
      const provider = cfg.activeProvider
      // 只解析「激活源 + DeepSeek 余额」两路凭据：非激活源不消耗请求、不动字段。
      const resolved = await Promise.all([
        provider === "commandcode" ? resolveKey(cfg.commandcodeApiKey, CC_CREDENTIALS)
          : provider === "aliyun" ? resolveKey(cfg.aliyunCookie, ALI_CREDENTIALS, maskCookie)
          : resolveKey(cfg.apiKey, OCG_CREDENTIALS),
        resolveKey(cfg.deepseekApiKey, DS_CREDENTIALS),
      ])
      const src = resolved[0]
      const ds = resolved[1]

      // 模型表与汇率不依赖任何 Key：先抓落，保证「配额」与「币种换算」在任何情况下都有数据。
      // 手动刷新走 force（强制重抓），自动刷新按 TTL（模型表 24h / 汇率 1h）复用缓存。
      const go = await ensureGoModels(force)
      const fx = await ensureFx(force)
      const auxPatch = {
        pluginVersion: PLUGIN_VERSION,
        goModels: go.models,
        goModelsAt: go.at,
        goModelsSource: go.source,
        goModelsError: go.error,
        fxUsdCny: fx.usdCny,
        fxAt: fx.at,
        fxRateDate: fx.rateDate || "",
        fxSource: fx.source,
        fxError: fx.error,
      }

      // 两侧凭据都还没就绪：既不落盘也不改客户端状态，只按阶梯重试。
      // 否则会把上一次的良好快照覆盖成「未配置 Key」，浮窗一直报错。
      const srcNotReady = !src.key && !src.answered
      const dsNotReady = !ds.key && !ds.answered
      if (srcNotReady && dsNotReady) {
        await writeBack(auxPatch)
        scheduleMissingRetry()
        return
      }

      // 「更新中」先落盘：客户端见到 refreshTick 变化即点亮边框流光（自动刷新因此与手动点击同款动效），
      // 结果落盘后客户端再转全绿/全红 + 3 秒淡出。
      await writeBack({ refreshTick: cfg.refreshTick + 1 })

      const patch = {}

      // ── 激活源用量（三选一；各路字段独立，切源不清空其它源的历史快照）──────────
      if (provider === "opencode") {
        if (srcNotReady) {
          // 这一侧未就绪：本轮不动它的字段
        } else if (src.key) {
          missingRetries = 0
          fetchRetryStep = 0
          patch.keyStatus = src.status
          patch.keyHint = src.hint
          try {
            patch.usage = await fetchUsage(src.key)
            patch.usageError = ""
            lastGoodUsage = { keyStatus: src.status, keyHint: src.hint, usage: patch.usage }
          } catch (e) {
            patch.usageError = describeError(e)
            // 保住最后已知用量：一次抖动不该让进度条从「本月 2%」掉成「--」，
            // 更不该把这个空值写进配置持久化下来。
            patch.usage = lastGoodUsage ? lastGoodUsage.usage : {}
            scheduleFetchRetry()
          }
        } else {
          // 凭据服务已经明确回答“没有这个 Key”（answered=true）：立即清空状态。
          // 只有“凭据服务尚未就绪”的 srcNotReady 情况才保留旧状态（见上面的分支）。
          patch.keyStatus = "missing"
          patch.keyHint = ""
          patch.usageError = "未配置 OpenCode Go API Key（可在本插件设置页保存到 DSH 凭据库，或写入凭据库的 OPENCODE_GO_API_KEY）"
          patch.usage = {}
          scheduleMissingRetry()
        }
      } else if (provider === "commandcode") {
        if (srcNotReady) {
          // 未就绪：本轮不动 cc* 字段
        } else if (src.key) {
          missingRetries = 0
          fetchRetryStep = 0
          patch.ccKeyStatus = src.status
          patch.ccKeyHint = src.hint
          try {
            const snap = await fetchCommandCode(src.key, { userAgent: USER_AGENT, timeoutMs: REQUEST_TIMEOUT_MS })
            patch.ccUsage = snap.usage
            patch.ccPlan = snap.plan
            patch.ccCredits = snap.credits
            patch.ccUserName = snap.userName
            patch.ccLimited = snap.limited
            patch.ccExceededWindow = snap.exceededWindow
            patch.ccError = ""
            lastGoodCc = {
              keyStatus: src.status, keyHint: src.hint, usage: snap.usage, plan: snap.plan,
              credits: snap.credits, userName: snap.userName, limited: snap.limited, exceededWindow: snap.exceededWindow,
            }
          } catch (e) {
            patch.ccError = describeError(e)
            if (lastGoodCc) {
              patch.ccUsage = lastGoodCc.usage
              patch.ccPlan = lastGoodCc.plan
              patch.ccCredits = lastGoodCc.credits
              patch.ccUserName = lastGoodCc.userName
              patch.ccLimited = lastGoodCc.limited
              patch.ccExceededWindow = lastGoodCc.exceededWindow
            } else {
              patch.ccUsage = {}
            }
            scheduleFetchRetry()
          }
        } else {
          // 凭据服务已明确回答“没有 Key”：立即清空，不再用 lastGood 续显两个周期
          patch.ccKeyStatus = "missing"
          patch.ccKeyHint = ""
          patch.ccError = "未配置 Command Code API Key（可在本插件设置页保存到 DSH 凭据库，或写入凭据库的 COMMANDCODE_API_KEY；Key 从 commandcode.ai/settings 获取）"
          patch.ccUsage = {}
          scheduleMissingRetry()
        }
      } else {
        // aliyun（千问 Token Plan，Cookie 会话）
        if (srcNotReady) {
          // 未就绪：本轮不动 ali* 字段
        } else if (src.key) {
          missingRetries = 0
          fetchRetryStep = 0
          patch.aliKeyStatus = src.status
          patch.aliKeyHint = src.hint
          try {
            // sec_token 的旧版手动字段优先；否则读取 DSH 凭据库的 QIANWENAI_CONSOLE_SEC_TOKEN
            // （设置页的「保存」也写入这个引用；仍取不到时 fetchAliyun 会自动从 info.json 获取）
            const secTok = await resolveKey(cfg.aliyunSecToken, ALI_TOKEN_CREDENTIALS)
            const snap = await fetchAliyun(src.key, { secToken: secTok.key, timeoutMs: REQUEST_TIMEOUT_MS })
            patch.aliUsage = snap.usage
            patch.aliPlan = snap.plan
            patch.aliQuota = snap.quota
            patch.aliError = ""
            lastGoodAli = { keyStatus: src.status, keyHint: src.hint, usage: snap.usage, plan: snap.plan, quota: snap.quota }
          } catch (e) {
            patch.aliError = describeError(e)
            if (lastGoodAli) {
              patch.aliUsage = lastGoodAli.usage
              patch.aliPlan = lastGoodAli.plan
              patch.aliQuota = lastGoodAli.quota
            } else {
              patch.aliUsage = {}
            }
            // Cookie 过期/抄错主机是「要用户动手」的错误，不做网络抗抖动重试；
            // 其余（超时/网络/限流）按阶梯重试。
            const code = e && e.aliCode
            if (code !== "expired" && code !== "not-logined" && code !== "empty" && code !== "invalid" && code !== "oversized") {
              scheduleFetchRetry()
            }
          }
        } else {
          // 凭据服务已明确回答“没有 Cookie”：立即清空
          patch.aliKeyStatus = "missing"
          patch.aliKeyHint = ""
          patch.aliError = "未配置千问平台 Cookie（在本插件设置页粘贴并保存登录 platform.qianwenai.com 后复制的整行 Cookie，或写入 DSH 凭据库的 QIANWENAI_CONSOLE_COOKIE）"
          patch.aliUsage = {}
          scheduleMissingRetry()
        }
      }

      // ── DeepSeek 官方余额（三源通用，独立一路）─────────────────────────────
      if (dsNotReady) {
        // 这一侧未就绪：本轮不动它的字段
      } else if (ds.key) {
        missingRetries = 0
        fetchRetryStep = 0
        patch.balanceKeyStatus = ds.status
        patch.balanceKeyHint = ds.hint
        try {
          patch.balance = await fetchBalance(ds.key)
          patch.balanceError = ""
          lastGoodBalance = { keyStatus: ds.status, keyHint: ds.hint, balance: patch.balance }
        } catch (e) {
          patch.balanceError = describeError(e)
          patch.balance = lastGoodBalance ? lastGoodBalance.balance : {}
          scheduleFetchRetry()
        }
      } else {
        // 凭据服务已明确回答“没有 Key”：立即清空
        patch.balanceKeyStatus = "missing"
        patch.balanceKeyHint = ""
        patch.balanceError = "未配置 DeepSeek API Key（可在本插件设置页保存到 DSH 凭据库，或写入凭据库的 DEEPSEEK_API_KEY）"
        patch.balance = {}
        scheduleMissingRetry()
      }

      // 模型表与汇率总有结论（实时值或内置快照），因此本轮一定有内容可写
      Object.assign(patch, auxPatch)
      patch.lastUpdated = new Date().toISOString()
      await writeBack(patch)
    })().finally(function () { inflight = null })
    return inflight
  }

  // 切换激活源 / 手动刷新时如果正有一次拉取在飞，inflight 去重会把「新诉求」并进旧一轮
  // （旧一轮按旧源取数）。这里记下待办，并由唯一的 pendingRun 串行处理：只要还有在飞的轮次
  // 或新的强制诉求，就等它结束后按最新配置补跑，直到全部清空——不会因另一处 refreshAll
  // 抢先占住 inflight 而丢掉 force 标志。
  function refreshSoon(force) {
    if (!inflight && !pendingRun) return refreshAll(force).catch(function () {})
    pendingForce = pendingForce || force === true
    if (!pendingRun) {
      pendingRun = (async function () {
        try {
          while (inflight || pendingForce) {
            if (inflight) {
              try { await inflight } catch (e) { /* 本轮错误由 refreshAll 内部记录，这里只等它结束 */ }
              continue
            }
            const f = pendingForce
            pendingForce = false
            await refreshAll(f).catch(function () {})
          }
        } finally {
          pendingRun = null
        }
      })()
    }
    return pendingRun
  }

  // ── 千问 Cookie 一键获取：受控浏览器 + CDP 抓取 → 现有 fetchAliyun 校验 → 写入 DSH 凭据库 ──
  // 点击只负责启动；真正的登录（扫码/密码/验证码）始终由用户在浏览器窗口里完成，本插件不代办登录。
  let captureController = null
  let captureRun = null

  async function writeCaptureState(state, message) {
    await writeBack({ aliCaptureState: state, aliCaptureMessage: String(message || "") })
  }

  function cancelAliCapture() {
    if (captureController) {
      try { captureController.abort() } catch (e) { /* ignore */ }
    }
  }

  async function resetStaleCaptureState() {
    const cur = readCfg()
    // 重启 / 热重载后上一次的进度（包括 success / failed）已不代表本次运行，统一复位为 idle。
    if (cur.aliCaptureState !== "idle") {
      await writeBack({ aliCaptureState: "idle", aliCaptureMessage: "" })
    }
  }

  async function runAliCapture() {
    const controller = new AbortController()
    captureController = controller
    try {
      const credentials = ctx.get("credentials")
      if (!credentials || typeof credentials.set !== "function") {
        await writeCaptureState("failed", "当前宿主未提供凭据写入接口，无法保存 Cookie（需要 DSH 0.3.x 的凭据服务）")
        return
      }
      await writeCaptureState("starting", "正在启动受控浏览器并打开千问控制台…")
      const cfg = readCfg()
      // sec_token 旧版手动兜底与手动刷新路径保持一致；正常由 fetchAliyun 自动从 info.json 获取。
      let secToken = ""
      try {
        const st = await resolveKey(cfg.aliyunSecToken, ALI_TOKEN_CREDENTIALS)
        secToken = st.key || ""
      } catch (e) { /* 取不到就用自动获取 */ }
      const result = await captureQwenCookie({
        signal: controller.signal,
        validate: function (cookie) { return fetchAliyun(cookie, { secToken: secToken, timeoutMs: REQUEST_TIMEOUT_MS }) },
        onState: function (state, message) {
          // 其余状态（saving/success/failed/cancelled）由宿主在保存阶段写入。
          if (state === "starting" || state === "waiting" || state === "validating") return writeCaptureState(state, message)
          return undefined
        },
      })
      if (controller.signal.aborted) {
        await writeCaptureState("cancelled", "已取消获取 Cookie")
        return
      }
      await writeCaptureState("saving", "Cookie 验证通过，正在保存到 DSH 凭据库…")
      try {
        await credentials.set(PLUGIN_CRED_PREFIX + "QIANWENAI_COOKIE", result.cookie)
      } catch (e) {
        await writeCaptureState("failed", "Cookie 已验证，但写入 DSH 凭据库失败：" + describeError(e))
        return
      }
      await writeCaptureState("success", "Cookie 已获取并保存到 DSH 凭据库，正在刷新用量")
      // 旧版明文手动字段优先于凭据库：必须清掉，新 Cookie 才会生效；同时递增 refreshRequest 立即刷新。
      let legacyCleared = true
      let clearError = ""
      try {
        const current = readCfg()
        await outsideTransaction(ctx, function () {
          return settings.update(ENTRY_ID, { aliyunCookie: "", refreshRequest: (current.refreshRequest || 0) + 1 })
        })
      } catch (e) {
        legacyCleared = false
        clearError = describeError(e)
      }
      if (!legacyCleared) {
        await writeCaptureState("success", "Cookie 已保存到 DSH 凭据库，但清理旧版手动 Cookie 失败（旧值仍优先）：" + clearError)
      }
      refreshSoon(true).catch(function () {})
    } catch (e) {
      if (controller.signal.aborted || (e && (e.name === "AbortError" || e.captureCode === "cancelled"))) {
        await writeCaptureState("cancelled", "已取消获取 Cookie")
      } else {
        await writeCaptureState("failed", (e && e.message) || String(e))
      }
    } finally {
      if (captureController === controller) captureController = null
      captureRun = null
    }
  }

  function startAliCapture() {
    if (captureRun) return captureRun
    captureRun = runAliCapture()
    return captureRun
  }

  let autoDisposer = null
  function applyAutoRefresh() {
    if (autoDisposer) {
      autoDisposer()
      autoDisposer = null
    }
    const mins = readCfg().refreshMinutes
    const m = Number.isFinite(mins) ? Math.min(1440, Math.max(0.5, mins)) : 5
    autoDisposer = ctx.interval(function () { refreshAll().catch(function () {}) }, Math.max(30000, Math.round(m * 60000)))
  }

  // 客户端写入配置（激活源 / 四把凭据 / refreshMinutes / refreshRequest / 锚点）→ 响应。
  // 变更通知是 Loader 的 loader/volatile-update（写回快照也会触发，故按字段差异判断）。
  let lastCfg = readCfg()
  ctx.on("loader/volatile-update", function () {
    const next = readCfg()
    const prev = lastCfg
    lastCfg = next
    if (next.refreshMinutes !== prev.refreshMinutes) applyAutoRefresh()
    // 千问 Cookie 一键获取：取消号 → 中止正在进行的捕获；请求号 → 启动一次捕获。
    // 必须放在 activeProvider 的提前 return 之前，否则切源同帧的捕获请求会被跳过。
    if (next.aliCaptureCancel !== prev.aliCaptureCancel) cancelAliCapture()
    if (next.aliCaptureRequest !== prev.aliCaptureRequest) {
      startAliCapture().catch(function () {})
    }
    // 切源 = 立即拉新源（强制重抓，不吃 TTL）；在飞时排队补跑，保证切源诉求不被去重吞掉
    if (next.activeProvider !== prev.activeProvider) { refreshSoon(true); return }
    if (next.apiKey !== prev.apiKey || next.deepseekApiKey !== prev.deepseekApiKey
      || next.commandcodeApiKey !== prev.commandcodeApiKey
      || next.aliyunCookie !== prev.aliyunCookie || next.aliyunSecToken !== prev.aliyunSecToken) {
      refreshSoon(false)
    }
    // 手动刷新（客户端递增 refreshRequest）：强制重抓模型表与汇率，不吃 TTL 缓存
    if (next.refreshRequest !== prev.refreshRequest) refreshSoon(true)
  })

  ctx.effect(function () {
    refreshAll().catch(function () {})
    resetStaleCaptureState().catch(function () {})
    applyAutoRefresh()
    return function () {
      if (autoDisposer) {
        autoDisposer()
        autoDisposer = null
      }
      // 插件卸载/热重载时中止抓取并让受控浏览器收尾（捕获引擎的 finally 会关闭浏览器、清理临时目录）。
      cancelAliCapture()
      for (let i = 0; i < retryDisposers.length; i++) retryDisposers[i]()
      retryDisposers.length = 0
    }
  })
}

// 启动期安全包装：任何异常都只记日志、不让条目激活失败，更不让整棵插件树加载失败
// （dsh.so 的 L5.2_WEB_BOOT_READY 就报在「plugin tree failed to load」这一步）。
export function apply(ctx, config) {
  const cfg = config && typeof config === "object" ? config : {};
  try {
    applyImpl(ctx, cfg);
  } catch (e) {
    const msg = "[common-tokenplan-usage] 启动失败（已跳过激活，不影响宿主）：" + ((e && e.stack) || e);
    const logger = typeof ctx.logger === "function" ? ctx.logger("common-tokenplan-usage") : null;
    if (logger && typeof logger.error === "function") logger.error(msg);
    else console.error(msg);
  }
}
