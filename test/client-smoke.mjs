// client-smoke.mjs — 零依赖的浏览器 bundle 离线 smoke：
// 1) 以假宿主加载 client.js，确认模块 id 正确、factory 返回插件、apply 能注册预期槽位，
//    且客户端声明了 remote.credentials（设置页凭据写入能力）；
// 2) 静态守卫 PaceChart 的 Hooks 顺序（useLayoutEffect 必须在 forecast===null 提前 return 之前）。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const code = fs.readFileSync(path.join(repo, 'client.js'), 'utf8');

// --- 静态守卫：PaceChart 的所有 hooks 必须先于条件 return ---
const paceStart = code.indexOf('function PaceChart(props) {');
const paceEnd = code.indexOf('function UsageRow(props)', paceStart);
if (paceStart < 0 || paceEnd < 0) throw new Error('未找到 PaceChart 函数');
const paceBody = code.slice(paceStart, paceEnd);
const firstConditionalReturn = paceBody.indexOf('if (!pace || pace.forecast === null) return null;');
const measurementHook = paceBody.indexOf('React.useLayoutEffect(function () {');
if (firstConditionalReturn < 0 || measurementHook < 0 || measurementHook > firstConditionalReturn) {
  throw new Error('PaceChart 的 useLayoutEffect 必须位于 forecast===null 的提前 return 之前（React Hooks 规则）');
}

// --- 静态守卫：悬停浮层必须按真实 DOM 尺寸上下翻转，不得保留固定的 140px 估算 ---
if (code.includes('r.bottom + 140 >')) throw new Error('悬停浮层仍在使用固定的 140px 高度估算（下方空间不够时不会翻转）');
for (const token of [
  'var tipElRef = React.useRef(null);',
  "ref: tipElRef, className: 'ocgu-tip'",
  'var natural = tip.getBoundingClientRect();',
  'var below = vh - margin - (rootRect.bottom + gap);',
  'var above = rootRect.top - gap - margin;',
  'if (tipUp !== placeUp) setTipUp(placeUp);',
  'if (tipRight !== placeRight) setTipRight(placeRight);',
  "tip.style.maxHeight = maxLayout + 'px';",
  "tip.style.overflowY = 'auto';",
]) {
  if (!code.includes(token)) throw new Error('悬停浮层定位守卫缺失: ' + token);
}

// --- 静态守卫：拖动松手后、宿主确认锚点前的重渲染必须沿用落点，不能退回旧配置导致闪动 ---
for (const token of [
  'var pendingAnchorRef = React.useRef(null);',
  'function sameAnchors(a, b) {',
  'var p = resolvePos(pending || live, findComposerCard(), node);',
  'pendingAnchorRef.current = anchors;',
  'pendingAnchorRef.current = null;',
  'if (!err && nv) { setView(nv); viewRef.current = nv; }',
]) {
  if (!code.includes(token)) throw new Error('拖动防闪动守卫缺失: ' + token);
}

// --- 以假宿主执行浏览器 bundle ---
let definition = null;
const styleTags = [];
const documentStub = {
  createElement() { return { setAttribute() {}, textContent: '', parentNode: null }; },
  head: { appendChild(tag) { styleTags.push(tag); } },
  body: { appendChild() {}, removeChild() {} },
  querySelectorAll() { return []; },
  querySelector() { return null; },
  addEventListener() {},
  removeEventListener() {},
  fonts: { ready: Promise.resolve() },
};
const sandbox = {
  window: { __ModuleLoader__: { load(def) { definition = def; } }, addEventListener() {}, removeEventListener() {} },
  document: documentStub,
  setTimeout, clearTimeout, setInterval, clearInterval,
  URL, Date, Promise, console,
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'client.js' });

if (!definition || definition.id !== 'common-tokenplan-usage') throw new Error('模块 id 不是 common-tokenplan-usage');
const ReactStub = { createElement(type, props, ...children) { return { type, props, children }; } };
const exportsObj = definition.factory((name) => {
  if (name === 'react') return ReactStub;
  throw new Error('unexpected require: ' + name);
});
if (!exportsObj || typeof exportsObj.apply !== 'function') throw new Error('factory 未返回插件');

const registered = [];
const slots = {
  inject(key, callback) { callback(); },
  register(meta, component) { registered.push(meta); return () => {}; },
};
const locale = {
  register() { return () => {}; },
  bind() { return (key) => key; },
};
const remote = { $on() { return () => {}; } };
const settings = {
  describe() {
    return Promise.resolve({ ok: true, value: { namespaces: [{ ns: 'common-tokenplan-usage', revision: 1, value: { sidebarEntry: false, refreshRequest: 0 } }] } });
  },
  update() { return Promise.resolve({ ok: true, value: { ns: 'common-tokenplan-usage', value: {} } }); },
};
const credentials = { set() { return Promise.resolve({ ok: true }); }, unset() { return Promise.resolve({ ok: true }); } };
const disposers = [];
const ctx = {
  get(name) {
    if (name === 'slots') return slots;
    if (name === 'remote') return remote;
    if (name === 'remote.settings') return settings;
    if (name === 'remote.credentials') return credentials;
    if (name === 'locale') return locale;
    return undefined;
  },
  locale,
  effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
};

exportsObj.apply(ctx);
await new Promise((r) => setTimeout(r, 20));
const names = registered.map((m) => m.name + ':' + (m.key || m.id)).sort();
console.log('inject list:', JSON.stringify(exportsObj.inject));
console.log('registered slots:', JSON.stringify(names));
if (!exportsObj.inject.includes('remote.credentials')) throw new Error('remote.credentials 未注入');
for (const required of [
  'shell.overlay:common-tokenplan-usage-float',
  'settings.section:common-tokenplan-usage',
  'main:common-tokenplan-usage',
  'settings.section.icon:common-tokenplan-usage',
]) {
  if (!names.includes(required)) throw new Error('缺少 slot 注册: ' + required);
}
if (styleTags.length !== 1) throw new Error('应注入 1 个 style 标签，实际 ' + styleTags.length);
for (const d of disposers.reverse()) { try { d(); } catch {} }
console.log('client-smoke: PASS');
