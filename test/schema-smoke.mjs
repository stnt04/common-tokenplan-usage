// schema-smoke.mjs — 用宿主真实的 @deepseek-ai/schemastery 构造本插件 Config，
// 断言：① 构造不抛错（否则降级 looseConfig → volatile 全丢 → 设置页读写挂）；② 所有预期
// volatile 字段确实被投影出来；③ 默认值可被 schema 校验通过。
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import os from "node:os"
import path from "node:path"

// 用法：node test/schema-smoke.mjs [profileDir] [pluginDir]
// profileDir 默认取 DSH_PROFILE_DIR；未设置时回退到 ~/.dsh/profiles/<DSH_PROFILE 或 desktop>
// （用于解析宿主真实的 @deepseek-ai/schemastery）；pluginDir 默认本仓库根。
const profile = process.argv[2]
  || process.env.DSH_PROFILE_DIR
  || path.join(os.homedir(), ".dsh", "profiles", process.env.DSH_PROFILE || "desktop")
const pkgDir = process.argv[3] || path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
let z
try {
  const req = createRequire(path.join(profile, "package.json"))
  z = req("@deepseek-ai/schemastery")
} catch (e) {
  console.error("无法从 DSH profile 解析 @deepseek-ai/schemastery：" + profile)
  console.error("请传入 profile 目录：node test/schema-smoke.mjs <profileDir>，或设置 DSH_PROFILE_DIR")
  console.error((e && e.message) || e)
  process.exit(1)
}
console.log("schemastery loaded, has nullable:", typeof z.number().nullable)

// 直接从源码取 buildConfigSchema（模块顶层有 await import，不能直接 import index.js 而不带插件环境）
const fs = await import("node:fs")
const src = fs.readFileSync(path.join(pkgDir, "index.js"), "utf8")
const start = src.indexOf("function buildConfigSchema()")
const end = src.indexOf("\n// 仅用于“没有真 schemastery")
if (start < 0 || end < 0) throw new Error("未找到 buildConfigSchema 片段")
// 去掉模块级 import（本片段不依赖），只保留函数体
const fnSrc = src.slice(start, end)
const makeSchema = new Function("z", fnSrc + "\nreturn buildConfigSchema()")

const built = makeSchema(z)
const std = built && built["~standard"]
if (!std || typeof std.validate !== "function") throw new Error("Config 缺 ~standard，会降级 looseConfig ✗")
console.log("✓ Config 构造成功（未被降级）")

// schemastery：对象字段挂在 .dict，volatile 标记在字段 .meta.volatile
const dict = built.dict || {}
const keys = Object.keys(dict)
console.log("schema 字段数:", keys.length)
const isVol = (k) => !!(dict[k] && dict[k].meta && dict[k].meta.volatile)

const expectVolatile = [
  "activeProvider", "apiKey", "deepseekApiKey", "commandcodeApiKey", "aliyunCookie", "aliyunSecToken",
  "keyStatus", "usageError", "balance", "goModels", "fxUsdCny",
  "ccKeyStatus", "ccError", "ccUsage", "ccPlan", "ccCredits", "ccUserName",
  "aliKeyStatus", "aliError", "aliUsage", "aliPlan", "aliQuota",
  "aliCaptureRequest", "aliCaptureCancel", "aliCaptureState", "aliCaptureMessage",
]
const missing = expectVolatile.filter((k) => !keys.includes(k))
if (missing.length) { console.error("✗ 缺字段:", missing.join(", ")); process.exitCode = 1 }
else console.log("✓ 关键字段齐备（" + expectVolatile.length + " 项）")

// volatile 是否仍在：schemastery 把 meta 挂在字段上
const vols = keys.filter(isVol)
console.log("volatile 字段数:", vols.length)
const notVol = expectVolatile.filter((k) => !isVol(k))
if (notVol.length) { console.error("✗ 未标记 volatile:", notVol.join(", ")); process.exitCode = 1 }
else console.log("✓ 关键字段全部 volatile")

// 默认值校验：空对象应被接受（schemastery 的 validate 只做「值类型」校验，
// 默认值由 Loader 在投影时套用；这里断言不产生 issues 即可）
const r = std.validate({})
if (r && r.issues) { console.error("✗ 默认值校验失败:", JSON.stringify(r.issues).slice(0, 400)); process.exitCode = 1 }
else console.log("✓ 空对象校验通过（无 issues）")

// 嵌套对象也必须是 object schema（否则设置页无法展开子字段）
const nested = ["ccPlan", "ccCredits", "aliPlan", "aliQuota", "usage", "ccUsage", "aliUsage", "balance"]
const badNested = nested.filter((k) => !(dict[k] && dict[k].type === "object"))
if (badNested.length) { console.error("✗ 嵌套字段非 object:", badNested.join(", ")); process.exitCode = 1 }
else console.log("✓ 嵌套快照字段类型正确（" + nested.length + " 项）")
