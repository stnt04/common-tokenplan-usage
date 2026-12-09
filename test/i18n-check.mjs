/**
 * i18n-check.mjs — client.js 文案键覆盖自检：
 * ① 抽出 I18N.zh / I18N.en 两个字典；② 抽出源码中所有 t('键') 字面调用 + 本次新增的
 * 动态族（provider.* / err.usage.* / float.noKey.*）；③ 报告「引用了但字典缺失」与
 * 「zh/en 互缺」的键。零依赖零出网。运行：node test/i18n-check.mjs
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../client.js"), "utf8")

// ── 切出 I18N 的 zh / en 两个块（以顶层 `zh: {` / `en: {` 为界，括号配平）──
function extractDict(id) {
  const start = src.indexOf("\n    " + id + ": {")
  if (start < 0) throw new Error("找不到字典块 " + id)
  let depth = 0, i = src.indexOf("{", start)
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++
    else if (src[j] === "}") { depth--; if (depth === 0) { i = j; break } }
  }
  const body = src.slice(start, i + 1)
  const keys = new Set()
  // 不限行首：值以单/双引号开始均收（含撇号的英文值用双引号）；键可含连字符（anchor.card-left）
  for (const m of body.matchAll(/'([A-Za-z0-9._-]+)':\s*['"]/g)) keys.add(m[1])
  return keys
}
const zh = extractDict("zh")
const en = extractDict("en")

// ── 源码引用的字面键（t('x') / t("x")，含三元里的两个分支）──
const used = new Set()
for (const m of src.matchAll(/\bt\(\s*'([A-Za-z0-9._]+)'/g)) used.add(m[1])
for (const m of src.matchAll(/\bt\(\s*"([A-Za-z0-9._]+)"/g)) used.add(m[1])
// 动态拼接前缀（t('anchor.' + x)）无法静态展开：剔除裸前缀，改为校验其成员族
const dynamic = [...used].filter((k) => k.endsWith("."))
for (const k of dynamic) used.delete(k)
// 已知的动态族成员（值域来自代码常量：providers / windows / ring roles / anchors）
for (const p of ["opencode", "commandcode", "aliyun"]) {
  used.add("provider." + p); used.add("provider." + p + ".short")
  used.add("err.usage." + p); used.add("float.noKey." + p)
}
for (const w of ["rolling", "weekly", "monthly"]) { used.add("win." + w); used.add("ring.w." + w) }
for (const r of ["outer", "middle", "inner"]) used.add("ring." + r)
for (const a of ["card-left", "card-right", "view-left", "view-right", "card-top", "card-bottom", "view-top", "view-bottom"]) used.add("anchor." + a)
console.log("动态前缀（按成员族校验）: " + dynamic.join(", "))

let bad = 0
for (const k of [...used].sort()) {
  if (!zh.has(k)) { console.log("✗ zh 缺失: " + k); bad++ }
  if (!en.has(k)) { console.log("✗ en 缺失: " + k); bad++ }
}
// zh/en 互缺（未引用也算不对称，便于后续维护）
for (const k of [...zh].sort()) if (!en.has(k)) console.log("· en 未对齐: " + k)
for (const k of [...en].sort()) if (!zh.has(k)) console.log("· zh 未对齐: " + k)

console.log("i18n: 引用 " + used.size + " 键 / zh " + zh.size + " / en " + en.size + (bad ? "，缺失 " + bad : "，全部覆盖"))
process.exitCode = bad ? 1 : 0