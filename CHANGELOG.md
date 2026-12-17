## 1.1.2

> 版本号说明：本仓库自有的发布改为使用自己的 1.x 版本序列（不再沿用上游 fork 的 4.x 编号）：4.0.0→1.0.0、4.0.1→1.0.1、4.0.2→1.0.2、4.0.3→1.0.3、4.1.0→1.1.0、4.1.1→1.1.1、4.1.2→1.1.2。本条目即原 4.1.2，仅当前版本改为 1.1.2；更早的 CHANGELOG 条目保留历史原号。

### 修复：拖动悬浮球后移开鼠标时位置上下闪动
- **根因**：拖动松手后 `dragRef` 立即清空，而新锚点通过 `updateNs` 异步写回；在宿主响应前，鼠标移开触发悬停浮层收起/重渲染，`useLayoutEffect` 已不受拖动保护，于是按**旧配置**重算位置把浮球写回拖动前的位置，待响应到达后再跳到新位置，表现为上下闪一下。
- **修复**：松手计算出的新锚点先写入 `pendingAnchorRef`，并在 `useLayoutEffect` 中优先用它定位；期间任何重渲染（关闭悬停浮层、定时 tick、数据更新）都保持落点不跳。宿主 `settings.update` 响应到达后以返回的新配置为准并清除待确认锚点；若保存失败则清除并恢复原配置位置。新增 `sameAnchors()` 比较宿主值是否已追上落点。
- `client-smoke` 增加拖动防闪动静态守卫；版本与插件 UA 升至 1.1.2（原 4.1.2）。

### English
- Fixed the pill flashing/jumping vertically when the pointer leaves after a drag: the drag flag was cleared before the async anchor save returned, so a re-render from closing the hover popover re-applied the old anchors and then jumped to the new ones. A `pendingAnchorRef` now keeps the drop position during any in-flight re-render until the Host response confirms the new anchors (or restores the old position on failure). Added a static guard in `client-smoke` and bumped to 1.1.2 (formerly 4.1.2; this repository now uses its own 1.x version series).

## 4.1.1

### 修复：悬停浮层在窗口底部被裁切
- 旧逻辑在 `mouseenter` 时只用固定估值 `r.bottom + 140 > innerHeight` 决定是否向上展开；千问源的档位、额度、走势图与错误行会让浮层实际高度远超 140px，导致下方空间已经不够时仍向下展开并被窗口/视口下缘截断。
- 改为每次渲染后在 `useLayoutEffect` 中用浮层真实 DOM 尺寸判断：下方放得下就向下，否则上方放得下就向上；上下都放不下时选可用空间更大的一侧。选中一侧仍不足时，按实测比例（兼容浮窗 `transform: scale()`）换算可用高度并设置 `max-height + overflow-y: auto`，保证末尾内容可滚动到达。
- 水平方向同样改为按实测宽度选择左/右对齐；两侧都贴边时用内联偏移夹回视口留白内。数据刷新导致浮层变高、窗口缩放时都会重新测量并调整。
- `.ocgu-tip` 改为 `box-sizing: border-box; width: 262px`（与原来 232px 内容宽 + 28px 内边距 + 2px 边框的视觉宽度一致），使 `max-height` 计算包含内边距和边框；`client-smoke` 移除旧 140px 估算并新增定位逻辑静态守卫。

### English
- Fixed the hover popover being clipped at the bottom of the window on tall content (e.g. Qwen quota/pace rows). Replaced the hard-coded `+ 140px` direction heuristic with post-render measurement of the real popover and root rectangles: open downward when it fits, otherwise upward when that fits, otherwise use the side with more room; when the chosen side is still too short, constrain `max-height` (accounting for the pill's CSS scale) with vertical scrolling. Horizontal alignment now uses the measured width with viewport clamping. `.ocgu-tip` uses border-box sizing at the same visual width, and `client-smoke` guards the new positioning logic.

## 4.1.0

### 新功能：千问 Cookie 一键获取
- **设置页「一键获取 Cookie」**（通用设置 → 千问平台 Cookie 行）：点击后宿主启动本机受控浏览器（Chrome / Edge / Chromium / Brave，支持 `COMMON_TOKENPLAN_USAGE_BROWSER` 覆盖）并以独立临时 profile 打开 `platform.qianwenai.com` 的 Token Plan 页面；用户在窗口内完成登录（扫码/密码/验证码）后，插件自动抓取整行 Cookie、用现有 `fetchAliyun` 校验、保存到 `COMMON_TOKENPLAN_USAGE_QIANWENAI_COOKIE` 并触发用量刷新，随后关闭浏览器并删除临时目录。
- **实现方式（零新依赖）**：新增 `aliyun-cookie-capture.js`，用 Node 自带 `child_process` 启动浏览器（`--remote-debugging-port=0 --user-data-dir=<临时目录>`），从 `DevToolsActivePort` 取得临时端口，用 Node 自带 `WebSocket` 直连浏览器级 CDP，轮询 `Storage.getCookies`，按 RFC 6265 的域/路径/HTTPS/过期/分区规则组出浏览器会发往控制台 URL 的整行 Cookie（包含 `document.cookie` 读不到的 HttpOnly 票据）。
- **状态与取消**：设置页显示启动中 / 等待登录 / 验证中 / 保存中 / 成功 / 失败 / 已取消，可点「取消获取」；总等待 10 分钟超时；用户手动关窗会立即报错退出。宿主启动时会把上次中断残留的进行中状态复位为 `idle`。
- **登录不可自动化**：首次使用与约几周后会话过期时仍需在受控窗口中手动登录一次；远程/无本地浏览器的 Host 继续回退手动粘贴，原手动输入 + 保存/清空流程完全保留。
- **安全边界**：不读取日常浏览器的配置或 Cookie 数据库；只连本次启动的浏览器在 `127.0.0.1` 的临时调试端口；Cookie 不写日志、不进入配置、只经既有固定主机 `fetchAliyun` 验证并写入插件独立凭据；旧版明文 `aliyunCookie` 字段在成功保存后清除，保证新凭据生效。

### 配置项新增（volatile）
- `aliCaptureRequest` / `aliCaptureCancel`：客户端递增的请求号 / 取消号。
- `aliCaptureState` / `aliCaptureMessage`：宿主回写的获取状态与不含 Cookie 的提示文本。

### 测试与文档
- 新增 `test/cookie-capture.test.mjs`（19 项）：Cookie 选择规则、浏览器候选发现、CDP 客户端请求/错误/断开、捕获引擎成功/取消/超时/关窗/无浏览器/启动失败、校验失败不泄露 Cookie、临时目录清理，以及宿主接线/客户端文案/包清单静态守卫；`schema-smoke` 覆盖四个新 volatile 字段；`npm test` 纳入新测试。
- README（zh/en）补充一键获取使用步骤、适用范围、手动兜底与安全说明；版本号与插件 UA 升至 4.1.0。
- 本地已做真实浏览器冒烟：检测到 Chrome / Edge，实际启动受控 Chrome、连接 CDP、轮询 `Storage.getCookies`、触发校验与取消，确认浏览器关闭且临时 profile 清理。**尚未记录真实账号完整登录 → 校验通过 → 保存 → 刷新的端到端实测**。

### English
- Added **Get Cookie in one click** for Qwen Token Plan: the Host launches a controlled local Chrome/Edge/Chromium/Brave with an isolated temporary profile, opens the console page, reads the browser-sent Cookie header (including HttpOnly cookies) through a browser-level CDP `Storage.getCookies` loop, validates it with the existing `fetchAliyun` chain, saves it to `COMMON_TOKENPLAN_USAGE_QIANWENAI_COOKIE`, refreshes usage, closes the browser and deletes the temporary profile. A manual sign-in in the opened window is still required on first use and after session expiry; manual paste remains as fallback.
- Added `aliyun-cookie-capture.js` (zero new dependencies) and volatile fields `aliCaptureRequest/aliCaptureCancel/aliCaptureState/aliCaptureMessage`; settings UI shows progress with a cancel action, handles timeout/window-close/dispose cleanup, and never logs or stores the Cookie in plugin config.
- Added `test/cookie-capture.test.mjs` (19 assertions) and extended schema smoke checks; READMEs updated. Real-browser launch/CDP/cancel/cleanup smoke-tested locally; a full live sign-in end-to-end run is not yet recorded.

## 4.0.3

### 兼容性与安全
- **DSH 0.3.0-rc.3 实测通过**：Host Config 投影（`status: schema`）、`settings.update` 回写、客户端 `shell.overlay / settings.section / main` 槽位均实机验证；`engines.dsh` 收紧为 `^0.3.0-rc.3`（只放行已验证的 0.3.x 系，不再放行 0.1.x/0.2.x、更早的 0.3 预发布版与未来 0.4+）。
- **凭据不再明文写入插件配置**：设置页「保存 / 清空」改为经 `remote.credentials.set/unset` 写入本插件在 DSH 凭据库里的独立条目（`COMMON_TOKENPLAN_USAGE_*`，不会覆盖或删除用户给 DSH 其它功能配置的共享 Key）；清空后回退到共享凭据引用 / 环境变量。旧版 `cordis.patch.yml` 里的手动字段仍兼容读取，重新保存/清空时自动清除旧字段并触发宿主重读。
- **schemastery 缺失不再静默变空壳**：无法解析 `@deepseek-ai/schemastery` 时 apply 显式报错并跳过激活；快照回写错误不再被全部吞掉（每个不同错误至少记录一次）。

### 修复
- **React Hooks 顺序缺陷**：`PaceChart` 的 `useLayoutEffect` 原本位于 `forecast === null` 提前 return 之后，账期越过 1% 阈值/切源时会因 Hooks 数量变化导致 React 崩溃；现已把所有 Hooks 移到条件 return 之前。
- **go: null 口径统一**：线上模型表返回的 `go: null` 与内置快照统一归一为 `-1`，不再因 schema 默认值被当成 `0`（“免费”）而与快照路径（“无限制”）不一致。
- **全部出站请求 `redirect: "error"`**：补齐 DeepSeek 余额、模型表与汇率请求。
- **刷新队列重写**：`refreshSoon` 用单一串行 runner 处理在飞请求后的强制刷新待办，避免 narrow race 丢失 force 标志。
- **明确缺失立即清空**：凭据服务明确回答“未配置”时立即清除旧 `lastGood` 状态（不再续显两个刷新周期）；仅“凭据服务未就绪”保留旧状态。
- **手动刷新轮询可取消**：`requestRefresh` 返回 cancel，浮窗/设置页卸载或重新发起时清理定时器；导入配置对 `widgetOffsetX/Y` 做 ±100000 钳制。

### 测试与文档
- `test/schema-smoke.mjs` 不再写死某台机器的 profile 路径（`DSH_PROFILE_DIR` / `~/.dsh/profiles/desktop` / 参数指定，失败时给出可操作提示）；新增 `npm test` 汇总脚本（含 schema-smoke）。
- 新增 `test/client-smoke.mjs`：零依赖加载浏览器 bundle 验证槽位注册 / `remote.credentials` 注入，并静态守卫 `PaceChart` 的 Hooks 顺序。
- README 修正：凭据存储方式与迁移说明、真实测试范围、测试目录位置、`redirect: "error"` 覆盖范围、DSH 版本要求。

### English
- Verified on DSH 0.3.0-rc.3 (host Config projection, settings write-back, live client slots); `engines.dsh` tightened to `^0.3.0-rc.3`.
- Settings Save/Clear now write this plugin's own `COMMON_TOKENPLAN_USAGE_*` entries in the DSH credential store via `remote.credentials.set/unset` instead of `cordis.patch.yml`, leaving shared DSH credentials untouched; Clear falls back to shared references/env. Legacy manual config fields are still read and are cleared on Save/Clear.
- Missing schemastery now fails loudly and skips activation; snapshot write-back errors are logged once per distinct message.
- Fixed `PaceChart` conditional Hooks ordering crash at the start of a billing period; unified `go: null` normalization to `-1`; added `redirect: "error"` to every outbound request; rewrote `refreshSoon` pending-force runner; explicit missing credentials clear state immediately; cancellable manual-refresh polling; clamped imported widget offsets.
- Made `schema-smoke` profile-path portable and added `npm test`; README updates.
- Added `test/client-smoke.mjs`: dependency-free bundle load checking slot registration / `remote.credentials` injection and a static guard for `PaceChart` Hooks order.

## 4.0.2

### 改进（基于真实账号实测）
- **千问额度改为精确值**：实测 `usage` 接口除百分比外还直接返回绝对额度
  `per1MonthUsedCredits` / `per1MonthTotalCredits`（以及 per1Week / per5Hour 同族字段）。
  原先只能拿 `quota-config` 档位额度 × 百分比折算；现在**优先用同源同刻的绝对额度**，
  `quota-config` 退为兜底。剩余量因此不再是估算值。
- 界面按数据来源显示不同措辞：精确值「剩余 X / Y Cr」，折算值「约剩 X / Y Cr」，一眼可辨。
- 新增派生字段 `aliQuota.used`（各窗口已用额度）与 `aliQuota.exact`（是否精确）。

### 实测记录（真账号，2026-12-09）
- 套餐：`essential`（Essential），`per1MonthTotalCredits = 45000`，账期至 2027-01-08。
- 当前账期只回月度窗口，周 / 5 小时窗口无读数 → 三环里只亮月环（符合「真回读数才造环」原则）。

---

### Improved (English)
- Qwen quota is now **exact**: the `usage` payload also carries absolute credits
  (`per1MonthUsedCredits` / `per1MonthTotalCredits`), so remaining is taken from the same
  response instead of being derived from `quota-config` (now a fallback only).
- UI wording distinguishes exact ("X / Y Cr left") from derived ("~X / Y Cr left").
- New derived fields `aliQuota.used` and `aliQuota.exact`.

## 4.0.1

### 修复（重要）
- **修复设置页读写全部报错、插件无法使用**：Config schema 里使用了 `z.number().nullable()`，而本宿主提供的
  `@deepseek-ai/schemastery` **没有 `.nullable()` API**（实测 `typeof z.number().nullable === 'undefined'`），
  构造 schema 时抛 `TypeError: z.number(...).nullable is not a function`；该异常被 `buildConfigSchema()`
  的 try/catch 捕获后**静默降级为 `looseConfig`**，导致所有 `volatile` 元数据丢失 → 设置页无字段可读写 →
  配置报错。现改用 `-1` 哨兵值表示「无读数」（与上游 `goModels[].go` 同风格），不再使用 `nullable`。
  注意 `0` 是合法读数（额度用光），因此不能用 `0` 当缺失标记。
- 客户端 `hasNum()` 同步识别 `-1` 哨兵，避免把「无读数」显示成 `-1 Cr`。
- 同步修正 `cc-fetch.js` / `aliyun-fetch.js` 中相应返回值（`null` → `-1`）。

### 测试
- 新增 `test/schema-smoke.mjs`：用**宿主真实 schemastery** 构造本插件 Config，断言①不降级、
  ②关键字段齐备、③全部 volatile、④空对象校验无 issues、⑤嵌套快照为 object schema。
  修复前该测试复现 `TypeError`，修复后 75 字段全绿。

---

### Fixed (English)
- Settings page failed with a config error and the plugin was unusable: the Config schema used
  `z.number().nullable()`, but the host's `@deepseek-ai/schemastery` has no `.nullable()` API, so schema
  construction threw and was silently downgraded to `looseConfig` — dropping every `volatile` marker, which
  breaks all settings read/write. Now uses a `-1` sentinel for "no reading" (`0` is a legal value = exhausted).
- Client `hasNum()` recognizes the `-1` sentinel; fetch modules return `-1` instead of `null`.
- New `test/schema-smoke.mjs` validates the real Config against the host schemastery.
## 4.0.0（多订阅 fork：common-tokenplan-usage）

> 本版本起为本地 fork（包名 `common-tokenplan-usage`，loader 行 id / 设置 ns 改为 `common-tokenplan-usage`），
> 基于上游 @verneuil/dsh-opencode-go-usage v3.6.5。上游 OCG 全部功能保留。

### 新增
- **Command Code 订阅用量**：`GET api.commandcode.ai/alpha/{whoami,billing/credits,billing/subscriptions}`（Bearer）。
  5 小时 / 本周窗口 = windowLimits 的 used/cap（Credits）；月度环按社区 planId 映射（KNOWN_PLANS）折算总额，
  未知套餐不猜总额（月环空态）；剩余 / 已购 / 免费 Credits 与套餐、账期、账号显示在悬停浮层与设置页。
  契约参考 MAXeaglet/commandcode-usage 与 gaigaichao/dsh-commandcode-usage。
- **阿里云·千问 Token Plan（个人版）额度**：Cookie 会话链
  `platform-home.qianwenai.com/tool/user/info.json`（sec_token）→
  `cs-data.qianwenai.com/data/api.json?action=BroadScopeAspnGateway`（usage / subscription / quota-config）。
  per1Month/per1Week/per5Hour 比例（0~1，兼容 0~100）→ 已用百分比；剩余 Credits = 档位额度 × (1−比例)（折算，界面标注）；
  quota-config 失败时百分比照报、折算标失败。浏览器 UA 门禁、redirect:error、SUCCESS:: 信封、
  ConsoleNeedLogin / NotLogined / PostonlyOrTokenError 分流、set-cookie 按域合并、≥1.2s 串行节流。
  契约参考 magpie-community/plugins（qwen-token-plan-cookie）与 xinghe-1018/dsh-token-plan-quota 实测文档。
- **单源激活 + 一键切换**：`activeProvider`（opencode / commandcode / aliyun）；设置页「用量数据」顶部与
  悬停浮层顶部各有三段切换器；每轮只拉激活源 + DeepSeek 余额，各源历史快照独立保留（切源不丢数）。
- **四路凭据**：新增 `commandcodeApiKey`、`aliyunCookie`（整行 Cookie，secret）、`aliyunSecToken`（可选兜底，secret）；
  手动优先 → DSH 凭据库（COMMANDCODE_API_KEY / QIANWENAI_CONSOLE_COOKIE / BAILIAN_CONSOLE_COOKIE）→ 环境变量。
  Cookie 脱敏只报「已配置 + 长度」，绝不露出值；导出配置白名单不含任何凭据。

### 变更
- 浮窗左侧「额度剩余」跟随当前源：OCG = 模型配额折算（原行为）；CC = 本月剩余 Credits；千问 = 本月剩余 Credits 折算
  （quota-config 失败时回退官方百分比）。
- 错误点名按激活源（err.usage.opencode / commandcode / aliyun）；Cookie 过期 / 抄错主机不做网络抗抖动重试（需用户动手）。
- 设置页 / 浮窗 / 侧栏文案改名「多订阅余量查询 / Multi Usage」；配置导出 app 标记改为 common-tokenplan-usage（新增 activeProvider 键）。

### 兼容性
- 行 id 由 `opencode-go-usage` 改为 `common-tokenplan-usage`：与上游插件同装会出现两个浮窗，建议装新卸旧；
  旧行 config 里的 Key / 浮窗位置可手动迁移（见 README「从原插件迁移」）。
- 未用真实 Command Code Key / 千问 Cookie 实测（契约按参考实现移植）；上游接口非公开冻结契约，失效时界面点名报错。

---

### Added (English summary)
- Command Code subscription usage (5h / weekly windows from windowLimits; monthly ring derived from the community
  planId map; credits / plan / period / account shown in popover and settings).
- Aliyun Qwen Token Plan (personal) quota via console-Cookie gateway chain (usage / subscription / quota-config);
  official used-ratio rings plus derived credits-left; strict browser-UA / envelope / session-expiry handling.
- Single active source with one-click switching (settings + hover popover); per-source credentials and last-good snapshots.

### Compatibility
- Loader row id / settings ns renamed to `common-tokenplan-usage`; install instead of the upstream plugin (running both shows two pills).
- Not yet verified against real Command Code / Qwen accounts; contracts ported from the referenced open-source implementations.

## 3.6.5

### 修复
- 修复插件浮窗和浮层可能被其他插件元素遮挡的问题，增加浮窗根节点的z-index: 参数声明。（已知限制：仍然无法覆过dsh自带侧边栏的全屏模式以及高于默认视图的官方弹窗，以及其他系统级浮窗）

### 兼容性
- 无设置项与数据结构变化；仅调整浮窗层叠顺序。

---

### Fixes
- Fixed cases where the floating pill and popover could be covered by other plugins' elements by adding a `z-index` declaration to the floating root. (Known limitation: it still cannot rise above DSH's built-in sidebar full-screen mode, official dialogs that sit above the default view, or other system-level floating windows.)

### Compatibility
- No settings or data-structure changes; stacking order only.

## 3.6.4

### 改进
- 补充更新插件icon。

---

### Improvements
- Updated the plugin icon.

## 3.6.3

### 改进
- 优化设置页「OpenCode Go 套餐配额」下的模型配额行显示排版；
- 优化悬停浮层的整体显示排版；
- 调整部分菜单的位次；
- 优化部分菜单和说明的准确性；
- 优化极简模式三环的轨道由灰色改为与该环档位一致的派生浅色，与常规圆环视觉保持一致；
- 重新设计插件图标：去掉光晕、修复顶部裁切，改为实心绿并留出安全边距；npm 包补上 assets/icon.png，README 与插件市场图标同步。

### 兼容性
- 无设置项与数据结构变化，旧配置继续生效；
- 图标路径不变，仅替换文件；npm 包新增 assets/icon.png，不影响安装。

---

### Improvements
- Improved the layout of the per-model quota rows under “OpenCode Go plan quota” on the settings page;
- Improved the overall layout of the hover popover;
- Adjusted the order of some settings rows;
- Improved the accuracy of some menu labels and descriptions;
- Changed the minimal-mode nested-ring tracks from grey to a derived light colour matching each ring's tier, consistent with the regular rings;
- Redesigned the plugin icon: removed the glow, fixed the top clipping, switched to solid green with a safe inner margin; the npm package now ships `assets/icon.png`, and the README / marketplace icons are synced.

### Compatibility
- No settings or data-structure changes; existing configuration keeps working;
- The icon path is unchanged (file contents only); the npm package now includes `assets/icon.png`, with no effect on installation.

## 3.6.2

### 新功能
- 「用量数据 → 配额参考模型选择」由单选改为多选下拉：最多勾选 5 个模型；
- 「OpenCode Go 套餐配额」按勾选的模型逐行显示总配额 / 消耗 / 剩余；
- 悬停浮层改为按模型逐行显示配额剩余；
- 「浮窗管理 → 浮窗左侧余额数据」选择「OCG配额剩余」时，新增**单选下拉**：从已勾选的参考模型中选择一个，浮窗左侧显示该模型的配额剩余。

### 改进
- 设置页、悬停浮层、浮窗左侧的金额显示币种统一跟随「金额显示计价币种」内的设置；
- 内置兜底数据刷新（2026-11-26）：37 个模型（新增 LongCat-2.5、Jev 1.14、GPT-6 Luna Decision、Gemini Decision 1、Gemini Embedding 2、Qwen3 Embedding 8B、text-embedding-3-small、HungerG Free；移除 LongCat-2.0、LongCat 2.5 Free、GLM-5.2）；GLM-5.3 额度 100 → 200，Kimi K3.1 Pro 15 → 60；汇率快照更新到 25 Nov 2026（1 USD = 6.678179 CNY）。

### 兼容性
- 新增 `quotaRefModels` 数组与 `pillQuotaModel` 字段；旧的 `quotaRefModel` 继续保留并作为单模型回退，旧配置升级后仍显示原来的模型；
- 未勾选任何模型时自动回退到 DeepSeek V4.1 Flash 1017；已下架的模型 id 会被忽略；
- 配置导入 / 导出覆盖新的多选模型与浮窗模型字段。

---

### Features
- **Quota reference models** on the Usage data tab changed from single-select to a **multi-select dropdown**: up to 5 models;
- **OpenCode Go plan quota** now shows one line per selected model (total / used / left);
- The hover popover now lists **quota left per model**;
- When **Pill left-side balance data** is set to “OCG quota left”, a new **single-select dropdown** lets you pick one of the selected reference models; the pill's left side then shows that model's remaining quota.

### Improvements
- Amounts in the settings page, hover popover and the pill's left side all follow the **Amount display currency** setting;
- Refreshed the bundled fallback data (2026-11-26): 37 models (adds LongCat-2.5, Jev 1.14, GPT-6 Luna Decision, Gemini Decision 1, Gemini Embedding 2, Qwen3 Embedding 8B, text-embedding-3-small and HungerG Free; removes LongCat-2.0, LongCat 2.5 Free and GLM-5.2); GLM-5.3 quota 100 → 200 and Kimi K3.1 Pro 15 → 60; the exchange-rate snapshot is updated to 25 Nov 2026 (1 USD = 6.678179 CNY).

### Compatibility
- Adds the `quotaRefModels` array and `pillQuotaModel` field; the old `quotaRefModel` is kept as the single-model fallback, so existing settings still show the same model after upgrading;
- With no model selected, it falls back to **DeepSeek V4.1 Flash 1017**; ids of models that are no longer listed are ignored;
- Config import / export covers the new multi-model and pill-model fields.

## 3.6.1

### 修复
- 修复「模型列表及配额刷新失败」：官方文档页已移除模型 / Monthly limit 表格，改为解析公开接口 `https://opencode.ai/inference/go/v1/models`（`go.monthly_usage.go` 即 Go 档月度额度）；
- 模型下拉改用官方接口返回的模型名（含版本号，如 `DeepSeek V4.1 Flash 1017`）；免费模型仍显示「免费」；接口失败时继续回退内置快照。

### 改进
- 内置兜底数据同步刷新（2026-11-17）：32 个模型（新增 Qwen4 Max、Hy4 flash Free，移除 MiMo-V2.5 / MiMo-V2.5-Pro；GLM-5.3 额度 15 → 100）；汇率快照更新到 17 Nov 2026（1 USD = 6.679257 CNY）。

### 兼容性
- 无设置项变化；模型仍按 id 保存，默认 `deepseek-v4.1-flash` 与既有选择继续生效。

---

### Fixes
- Fixed “model list and quota refresh failed”: the official docs page no longer carries the model / Monthly limit tables, so the plugin now parses the public endpoint `https://opencode.ai/inference/go/v1/models` (`go.monthly_usage.go` is the Go-tier monthly allowance);
- The model dropdown now uses the API's model names (version included, e.g. `DeepSeek V4.1 Flash 1017`); free models still read “Free”; failed requests still fall back to the bundled snapshot.

### Improvements
- Refreshed the bundled fallback data (2026-11-17): 32 models (adds Qwen4 Max and Hy4 flash Free; removes MiMo-V2.5 / MiMo-V2.5-Pro; GLM-5.3 quota 15 → 100); the exchange-rate snapshot is updated to 17 Nov 2026 (1 USD = 6.679257 CNY).

### Compatibility
- No settings changed; models are still stored by id, so the default `deepseek-v4.1-flash` and existing choices keep working.

## 3.6.0

### 新功能
- 「用量数据」页与悬停浮层新增**预计用量走势**图（参考官方控制台）：按「本期已用百分比 ÷ 已过时间比例」匀速外推，用量偏少的时候，显示最后一天预计用到的百分比，用量偏多的时候则显示预估耗尽额度的日期；
- 走势图已知限制：目前取不到每日实际用量，所以实际用量段是一条直线，仅作参考；
- 设置页的走势图支持**鼠标悬停在预计段按天查看**预估用量与日均增长；悬停浮层里的紧凑版不启用悬停（避免浮层套浮层）；
- 续费日取自 OpenCode Go 接口的 `monthly.resetsAt`（即官方控制台「Renews …」那天），**无需手动填写**。
- 「浮窗管理 → 鼠标悬停浮层数据控制」新增第三项**预计用量走势**，可单独开关。

### 改进
- 配色设置页「条状进度颜色」更名为**「条状进度与走势图颜色」**：正常档颜色同时作用于条状进度与走势图；
- 配色预览新增走势图预览，并去掉预览中的金额显示；
- 横轴只保留期初与续费日两个日期（今天仍以竖向虚线标记），避免日期拥挤。

### 兼容性
- 不改变任何既有默认值；新增字段 `tipShowPace` 默认开启，未改动设置的用户升级后即可在浮层看到走势图；
- 与官方差异：走势图纵轴封顶 100%；预计用量超过 100% 时按“耗尽日期”展示，不出现无效的百分比。

---

### Features
- New **projected usage chart** on the Usage data tab and in the hover popover (modelled on the official console): it extrapolates **used percentage ÷ elapsed fraction** at a constant rate — when usage is low it shows the percentage expected by the last day, and when usage is high it shows the estimated date the quota will run out;
- Known limitation: daily actual usage is not available yet, so the real-usage segment is a straight line and is for reference only;
- The settings-page chart supports **per-day hover on the projected segment** to view the estimated usage and daily average; the compact popover chart has no hover (so popovers never stack);
- The renewal date comes from the OpenCode Go API's `monthly.resetsAt` (the console's “Renews …” date) — **nothing to type in**.
- **Hover popover data control** gained a third option, **Projected usage**, switchable on its own.

### Improvements
- The colour-settings row “Bar progress colour” is renamed **“Bar progress & chart colour”**: the normal tier now paints both the bar progress and the chart;
- The colour preview gained a chart preview and no longer shows amounts;
- The X axis keeps only the cycle start and renewal dates (today is still marked by a dashed vertical line) so the dates never crowd.

### Compatibility
- No existing default changed; the new `tipShowPace` field defaults to on, so users who changed nothing see the chart in the popover after upgrading;
- Difference from the official console: the chart's Y axis is capped at 100%; when the projection exceeds 100% it shows the “exhaustion date” instead of an impossible percentage.

## 3.5.0

### 新功能
- 设置页新增「配色设置」：进度条可分别设置**正常 / 警告 / 危险**三档的配色；
- 可统一或分开设置「环状进度」与「条状进度」的颜色
- **跟随宿主配色**：正常档改用宿主主题强调色，随宿主主题实时变化（切换主题立即生效）；手动给正常档选色会自动退出跟随。
- **恢复默认配色**：一次把两处三档全部还原为默认（主题绿 / 橙 / 红），配置导入 / 导出同步覆盖全部配色项。

---

### Features
- New **Colour settings** on the settings page: each progress bar can now be coloured per tier — **normal / warning / danger**;
- The **ring progress** and the **bar progress** can be coloured together or separately
- **Follow host colours**: the normal tier uses the host accent and tracks the live theme (switching themes applies immediately); picking a normal colour by hand stops following.
- **Restore default colours**: resets all tiers in both places to the defaults (theme green / amber / red); config import / export also covers every colour setting.

## 3.4.3

### 改进
- 更新内置兜底数据：模型表 31 → 32 个（新增 LongCat 2.5 Free，免费模型）；快照更新到 2026-11-10；汇率快照更新到 10 Nov 2026（1 USD = 6.686583 CNY）。

---

### Improvements
- Refreshed the bundled fallback data: the model table grew from 31 to 32 entries (adds LongCat 2.5 Free, a free model); snapshot updated to 2026-11-10; the exchange-rate snapshot is updated to 10 Nov 2026 (1 USD = 6.686583 CNY).

## 3.4.2

### 修复
- 修复设置菜单里「OCG 余量查询」导航图标重复显示的问题：适配 DeepSeek Harness 0.2.2 的导航图标改动，改用官方图标槽位注册；旧版本宿主保持原有兼容写法不变。

### 改进
- 更新内置兜底数据：模型表 30 → 31 个（新增 Hy4，Go 档月配额 $60）；快照更新到 2026-11-06；汇率快照更新到 06 Nov 2026（1 USD = 6.682525 CNY）。

---

### Fixes
- Fixed the duplicated navigation icon for “OCG Usage” in the settings menu: adapted to the settings-nav icon change in DeepSeek Harness 0.2.2 by registering the icon through the official slot; the previous compatibility approach is kept for older hosts.

### Improvements
- Refreshed the bundled fallback data: the model table grew from 30 to 31 entries (adds Hy4, with a $60 monthly Go quota); snapshot updated to 2026-11-06; the exchange-rate snapshot is updated to 06 Nov 2026 (1 USD = 6.682525 CNY).

## 3.4.1

### 改进
- 改进部分设置菜单控件的动效。

---

### Improvements
- Improved the animation of several settings-menu controls.

## 3.4.0

### 新功能
- 「通用设置」新增**配置导出 / 导入**：可把当前除API Key以外的所有设置导出为 JSON 文件到自定义位置（Key请自行备份！）；可通过配置文件的导入一次性恢复除API Key以外的所有设置（Key需自己重新填写覆盖，或插件自动去凭据库里取）。

### 改进
- 浮窗默认位置修改；
- 导入的配置文件按不可信文件处理且限制文件体积。

---

### New features
- New **export / import configuration** under “General settings”: export every setting except the API keys to a JSON file at a location of your choice (back your keys up yourself!), and import that file later to restore every setting except the API keys in one go (keys must be re-entered as overrides, or the plugin picks them up from the credential store automatically).

### Improvements
- Changed the pill’s default position;
- Imported configuration files are treated as untrusted input, with the file size capped.

## 3.3.1

### 修复
- 修复设置页操作后可能看不到绿色成功提示的问题；
- 宿主包 @deepseek-ai/schemastery 改为非可选 peer 依赖，并由插件自身位置再解析一次，保证隔离环境里也能拿到真库。

### 改进
- 提高隔离 / 沙箱环境下的加载成功率：拿不到宿主包或版本不兼容时自动降级为内联 Standard Schema，插件照常加载；
- 启动路径整体加保护：激活阶段任何异常只记录日志，不再连带整棵插件树启动失败。

---

### Fixes
- Fixed the green success hint sometimes not showing after an action in the settings page;
- The host package @deepseek-ai/schemastery is a non-optional peer dependency again and is also resolved relative to the plugin itself, so isolated environments still get the real library.

### Improvements
- Better loading odds in isolated / sandboxed environments: when the host package is missing or incompatible the plugin falls back to an inline Standard Schema and still loads;
- The activation path is guarded: an exception during activation is only logged instead of failing the whole plugin tree.

## 3.3.0

### 新功能
- 「浮窗管理」新增浮窗大小调整，浮窗浮层同步缩放。

### 改进
- 更新内置兜底数据：快照更新到 2026-10-31；
- 删除一处代码扫描提示的未使用变量。

---

### New features
- New pill-size control under “Floating pill”; the pill and its hover popover scale together.

### Improvements
- Refreshed the bundled fallback data: snapshot updated to 2026-10-31;
- Removed a variable flagged by code scanning.

## 3.2.1

### 改进
- 大幅修正和改进插件设置菜单的使用体验、排版和说明文本。

### 修复
- 修复英文界面下切换到「浮窗管理」标签时出现横向滚动条的问题。

---

### Improvements
- Substantially revised the plugin settings menu — its experience, layout and explanatory copy.

### Fixes
- Fixed a horizontal scrollbar that appeared when switching to the "Floating pill" tab in the English UI.

## 3.2.0

### 新功能
- 极简模式三环可自定义设置：可分别指定外 / 中 / 内环显示「5 小时 / 本周 / 本月」中的哪一个，右侧带实时预览；

### 改进
- 插件主图标改用插件默认配色；

---

### New features
- The three rings in minimal mode are now configurable: each of the outer / middle / inner rings can show any one of "5 hours / Weekly / Monthly", with a live preview on the right;

### Improvements
- The plugin icon now uses the plugin default colour palette;

## 3.1.4

### 改进
- 发布流程迁入 GitHub Actions：由 CI 完成 npm 发布并附带构建来源证明；
- 清理代码质量问题：移除未使用的变量与函数、简化恒真条件、修正仓库自检脚本中的正则拼装；
- 更新模型表抓取代码：数据只保留 Go 档配额（Go Plus / Go Teams 档暂不纳入）。

---

### Improvements
- Moved npm publishing into GitHub Actions: CI publishes the package with build provenance;
- Cleaned up the code-quality findings: removed unused variables and functions, simplified a tautological condition, and fixed how the repository self-check builds its regex;
- Reworked the model-table fetcher so the bundled data keeps only the Go-tier quotas (Go Plus / Go Teams tiers are not included).

## 3.1.2

### 改进
- 更新内置兜底数据：模型表按 10 月 28 日官方文档重新抓取（30 个官方模型，配额同步刷新）；汇率快照更新到 28 Oct 2026（1 USD = 6.681042 CNY）；

*插件行为无变化，无任何功能改动。*

---

### Improvements
- Refreshed the bundled fallback data: the model table was re-fetched from the official docs on 28 Oct 2026 (30 official models, quotas included); the exchange-rate snapshot is updated to 28 Oct 2026 (1 USD = 6.681042 CNY);

*No behavioural change — no functional change.*

## 3.1.1

### 修复
- 修复在无法解析宿主包 @deepseek-ai/schemastery 的环境（如隔离沙箱、纯 CLI profile）中插件加载失败、导致整棵插件树无法加载的问题：改为 createRequire → ESM 动态 import 两段式解析，两段均失败时导出 Config = undefined 并让插件照常运行；桌面端仍走原有解析路径，行为不变；
- 侧栏整页与宿主官方页面保持同一版式，切换三个标签时宽度不再跳变。

---

### Fixes
- Fixed the plugin failing to load in environments where the host package @deepseek-ai/schemastery cannot be resolved (isolated sandboxes, plain CLI profiles), which took the whole plugin tree down: the schema factory is now resolved in two stages (createRequire → dynamic ESM import), and when both fail Config is exported as undefined while the plugin keeps running; the desktop path is unchanged;
- The sidebar page now follows the host’s official page layout, and its width no longer jumps when switching between the three tabs.

## 3.1.0

### 新功能
- 悬停浮层优化：鼠标从浮窗移到浮层上时浮层不再消失、点击行为与浮窗点击效果相同（手动刷新）、刷新闪烁效果与浮窗相同；
- 侧栏入口：设置页新增「侧栏入口」开关（默认关闭）。开启后侧栏出现本插件菜单入口，点击直接打开本插件设置页面。

### 修复
- 修复松开鼠标后浮窗自行漂移、部分位置无法固定于目标点的问题：落点改为仅按窗口边沿记录位置，并保留窗口缩放时的相对位置；位置精度提高到 0.1px，旧配置中的位置仍照常渲染；
- 修复浮层面板被窗口裁切的问题：浮窗贴近窗口边缘时，浮层自动判断展开方向，向软件内部展开，避免显示不全。

---

### New features
- The hover popover is now interactive: moving the pointer from the pill onto the popover keeps it open, clicking it behaves like clicking the pill (a manual refresh), and its border flashes together with the pill on refresh;
- Sidebar entry: a new “Sidebar entry” switch in the settings page (off by default). When enabled the plugin gets a row in the sidebar that opens its settings page directly.

### Fixes
- Fixed the pill drifting after release and being unable to stay at some positions: the drop position is now recorded against the window edges only (relative positions still hold when the window resizes), with 0.1px precision; positions from older configs keep rendering as before;
- Fixed the hover popover being clipped: near a window edge the popover now picks its opening direction and expands inwards so it stays fully visible.

## 3.0.5

### 改进
- 更新内置兜底数据：模型表 29 → 30 个（新增 Kimi K3.1 Pro；替换 Gemini 4 Argon Contributor、MiniMax M3.1 Flash Free 为 Gemini 4 Argon、MiniMax M3.1 Flash 并带配额）；汇率快照更新到 24 Oct 2026；

*插件行为无变化，无任何功能改动。*

---

### Improvements
- Refreshed the bundled fallback data: the model table grew from 29 to 30 (adds Kimi K3.1 Pro; replaces Gemini 4 Argon Contributor and MiniMax M3.1 Flash Free with Gemini 4 Argon and MiniMax M3.1 Flash, now with quotas); the exchange-rate snapshot is updated to 24 Oct 2026;

*No behavioural change — no functional change.*

## 3.0.4

### 改进
- 把「安全与隐私」小节同步进 npm 包（README 中英两版，内容与仓库一致）；
- 截图更新为当前版本；

*插件行为无任何改动。*

---

### Improvements
- Synced the “Security & privacy” section into the npm package (both READMEs, identical to the repository);
- Screenshots updated to the current version;

*No functional change.*

## 3.0.3

### 改进
- npm 侧重新发布（内容与 3.0.2 一致，另含 README 中 npm 安装命令的补全）；

*插件行为无任何改动。*

---

### Improvements
- Republished the npm package (same content as 3.0.2, plus the completed npm install command in the README);

*No functional change.*

## 3.0.2

### 改进
- 把文档与截图同步进 npm 包（README 补上 npm 安装方式与徽章；截图中的版本号更新为当前版本）；

*插件行为与 3.0.1 一致，无功能改动。*

---

### Improvements
- Synced the docs and screenshots into the npm package (npm install hint and badge in the README;
  the version shown in the screenshots updated to the current release);

*Behaviour is identical to 3.0.1 — no functional change.*

## 3.0.1

### 改进
- 包名改为 `@verneuil/dsh-opencode-go-usage`，以便发布到 npm（GitHub 直装方式完全不变）；

*插件行为与 3.0.0 一致，无功能改动。*

---

### Improvements
- Renamed the package to `@verneuil/dsh-opencode-go-usage` so it can be published to npm (the GitHub install path is unchanged);

*Behaviour is identical to 3.0.0 — no functional change.*

## 3.0.0

### 新功能
- 新增 OpenCode Go 模型配额金额显示。提供「配额参考模型选择」，按 OpenCode Go 各模型的月度配额折算该模型的已消耗与剩余金额，可选全部官方模型（默认 DeepSeek V4.1 Flash），模型清单随官方文档定时抓取更新，也可以手动刷新，获取失败时回退内置列表和配额数据；
- 新增「金额显示计价币种」切换。所有金额（DS 余额与 OCG 配额）可切换 人民币 / 美元 / 自动（中文界面人民币、英文界面美元）。汇率自动获取，获取失败时回退内置汇率；
- 「浮窗」可自主选择显示 DS 官方余额或 OCG 配额。具体功能菜单细化：「在浮窗左侧显示余额」总开关、「浮窗左侧余额数据」（DS 余额 / OCG 配额剩余二选一）、「鼠标悬停浮层余额数据」下拉多选（支持同时或单独显示 DS、OCG 的数据或都不显示）；

### 改进
- 数据获取失败时有更明确的提示信息，明确提示是 OCG 用量、DeepSeek 官方余额、汇率还是模型列表及配额获取出错；
- 悬停浮层动效优化，文本显示效果精简与修正；
- 设置菜单的文本描述、图标、按钮和控件优化了使用体验；
- 数据刷新说明：模型表 24 小时、汇率 1 小时自动刷新并复用缓存；手动刷新（菜单按钮 / 点击浮窗）均触发强制重抓，设置菜单小字如实显示各自的更新时刻与刷新结果。

---

### New features
- Added OpenCode Go model quota amounts: a “quota reference model” selector converts each OpenCode Go model’s monthly quota into that model’s used and remaining amounts; every official model is available (DeepSeek V4.1 Flash by default), the list is refreshed from the official docs on a schedule or by manual refresh, and a failed fetch falls back to the bundled list and quota data;
- Added an “amount display currency” switch: every amount (the DS balance and the OCG quota) can be shown in CNY / USD / auto (CNY in Chinese, USD in English). The rate is fetched automatically and falls back to the bundled rate on failure;
- The pill can now show either the DS balance or the OCG quota by choice, with a finer set of settings rows: a “show a balance on the pill’s left” master switch, “pill left-side balance data” (DS balance / OCG quota left, pick one) and a “hover popover balance data” checkbox dropdown (show the DS and OCG data together, separately, or neither);

### Improvements
- Fetch failures are reported more explicitly, stating whether OCG usage, the DeepSeek balance, the exchange rate or the model list & quota failed;
- The hover popover’s animation was improved and its text display was tightened and corrected;
- The settings page’s wording, icons, buttons and controls were refined for a better experience;
- Refresh behaviour: the model table and the exchange rate refresh automatically on a 24 h and 1 h cycle, reusing the cache; manual refresh (the settings button or a pill click) always forces a refetch, and the settings footnotes report each one’s own update time and result.

## 2.16.0

### 新功能
- 设置页新增一键跳转 OpenCode 官方控制台的图标按钮。

### 改进
- 设置页 UI 更新；
- 悬停浮层 UI 更新优化；
- 优化若干文案说明的准确性；
- 针对部分插件安装环境做定向优化，提升插件稳定性。

---

### New features
- Added an icon button in settings that jumps straight to the OpenCode console.

### Improvements
- Settings page UI updated;
- The pill’s hover popover got a UI refresh;
- Improved the accuracy of several strings;
- Targeted optimisations for some plugin install environments, improving stability.

## 2.15.4

### 改进
- 优化部分中英文描述文案的准确性；
- 插件图标换新、设置导航的菜单图标换新；
- 悬停浮层样式换新。

### 修复
- 修复切到英文界面后插件文案仍显示中文的问题。

---

### Improvements
- Improved the accuracy of several Chinese and English strings;
- New plugin icon and a new settings-navigation glyph;
- New hover-popover styling.

### Fixes
- Fixed the plugin copy staying Chinese after switching the UI to English.

## 2.15.3

### 改进
- 提交插件市场并增加若干合规性声明；

### 修复
- 修正若干文本描述。

*无任何功能性更新。*

---

### Improvements
- Submitted to the plugin market and added some compliance declarations;

### Fixes
- Fixed a few text descriptions.

*No functional changes.*

## 2.15.2

### 修复
- 把 @deepseek-ai/schemastery 声明为 peerDependencies（并标记 optional：由宿主运行时提供，不会多装副本）。

---

### Fixes
- Declared @deepseek-ai/schemastery as a peerDependencies entry (marked optional: the host runtime provides it, so no second copy is installed).

## 2.15.1

### 修复
- 补齐 package.json 的 main 字段；
- 描述里的「边框光轨」改为现行的边框闪烁（行为无变化）。

---

### Fixes
- Added the missing main field to package.json;
- Corrected the description from the retired light rail to the current border flash (no behaviour change).

## 2.15.0

### 新功能
- 新增「恢复默认设置」：一键写回已使用 / 5 分钟 / 极简模式 / 不显示余额 / 默认位置。

### 改进
- 默认位置改为窗口左上角；「重置到右下角」更名为「重置位置」；
- 新装默认即这套组合；三处开关切换加入过渡动效。

---

### New features
- Added “Restore defaults”: one click writes back Used / 5 min / Minimal mode / balance hidden / default position.

### Improvements
- Default position is now the window’s top-left corner; “Reset to bottom-right” became “Reset position”;
- A fresh install starts from that same combination; the three toggles now animate instead of cutting.

## 2.14.0

### 新功能
- 新增极简模式：三环嵌套 + 环旁取整余额；悬停浮层加重置倒计时。

### 改进
- 更新反馈改为边框闪烁：更新中呼吸闪、成功长亮、失败闪三下红；
- 浮窗收紧：三环更粗、环心数字更小、胶囊更矮。

---

### New features
- Added Minimal mode: nested rings with the rounded balance beside them; the hover popover gained reset countdowns.

### Improvements
- Refresh feedback became a border flash: a breathing border while loading, a solid green hold on success, three red blinks on failure;
- The pill got tighter: thicker rings, smaller in-ring numbers, a shorter capsule.

## 2.13.0

### 新功能
- 浮窗悬停显示临时浮层：余额 + 三条进度条，贴底时向上展开

### 改进
- 浮窗整体再窄约 14px

---

### New features
- Hovering the pill shows a temporary popover: balance plus three progress bars, flipping upwards near the bottom edge

### Improvements
- The pill became about 14px narrower

## 2.12.0

### 新功能
- 新增进度口径二选一：已使用 / 剩余，浮窗与设置页同时跟随。

### 改进
- 配色阈值随口径自动切换。

---

### New features
- Added a choice of progress basis: Used or Left, followed by both the pill and the settings page.

### Improvements
- Colour thresholds switch automatically with the basis.

## 2.11.0

### 改进
- 用量口径改为「剩余」：三环弧长与数字、设置页进度条同步；
- 配色阈值反转：剩余 ≤20% 转橙、≤5% 转红。

---

### Improvements
- Usage basis switched to “Left”: ring arcs, in-ring numbers and the settings-page bars all follow;
- Colour thresholds inverted: amber at ≤20% left, red at ≤5% left.

## 2.10.0

### 新功能
- 界面支持中英双语：浮窗与设置页的全部文案接入客户端 locale 字典（ctx.locale.register + 框架注入的 t 席位），随 DSH 语言设置切换；设置页菜单名与各操作提示同步切换。

### 改进
- 提示的红/绿语气改由调用方显式指定（原来按中文关键词判断，英文提示会被误判为「成功」）；
- 已知限制：接口层返回的错误详情（未配置 Key、401/403、返回结构异常等）仍为中文。

---

### New features
- Bilingual UI: every string in the pill and the settings page goes through the client locale dictionaries (ctx.locale.register plus the framework-injected t seat) and follows the DSH language setting, including the settings menu entry and all inline messages.

### Improvements
- Message tone (success/error) is now passed explicitly by the caller instead of being guessed from Chinese keywords, which mislabelled English errors as successes;
- Known limitation: error details raised by the API layer (missing key, 401/403, unexpected payloads) are still Chinese.

## 2.9.6

### 改进
- 客户端装配改为官方模板写法：插件对象显式声明 inject 与 slots，席位注册统一走 ctx.slots.inject()（对外行为不变）；
- 新增英文版 README（README.en.md），中英互链。

---

### Improvements
- Client wiring now follows the official template: the plugin declares its slots injection and every seat is registered through ctx.slots.inject() (no visible change);
- Added an English README (README.en.md), cross-linked with the Chinese one.

## 2.9.5

### 改进
- 悬浮窗的余额开关文案改为「显示 DS 官方余额」，鼠标提示与无障碍标签同步更新。

---

### Improvements
- The pill’s balance toggle is now labelled “显示 DS 官方余额”, with matching tooltip and accessible label.

## 2.9.4

### 改进
- 浮窗四边内边距改为一致（4px），圆环到边框的留白处处相等
- 胶囊尺寸 139.2×30 → 131.2×30px（不显示余额时 84px）
- 移除设置页顶部多余的「（浮窗上三颗圆环依次对应）」

---

### Improvements
- Even padding on all four sides of the pill (4px), so the rings keep equal clearance from the border
- Capsule 139.2×30 → 131.2×30px (84px with the balance hidden)
- Removed the redundant “(the three rings map in order)” line from the settings page header

## 2.9.3

### 改进
- 收紧浮窗内边距（5px 10px → 4px 8px），胶囊 143.2×32 → 139.2×30px

---

### Improvements
- Tightened the pill padding (5px 10px → 4px 8px); capsule 143.2×32 → 139.2×30px

## 2.9.2

### 改进
- 去掉圆环外侧的 H / W / M 字母标签，已用百分比继续显示在环心
- 胶囊宽度 183.2 → 143.2px（不显示余额时 96px）

---

### Improvements
- Removed the H / W / M labels outside the rings; the used percentage stays in the ring centre
- Capsule width 183.2 → 143.2px (96px with the balance hidden)

## 2.9.1

### 改进
- 代码整理：移除无用标识符与冗余注释，补齐包元数据（无行为变更）

---

### Improvements
- Code tidy-up: dropped unused identifiers and redundant comments, completed the package metadata (no behaviour change)

## 2.9.0

### 新功能
- 新增「显示余额」开关（配置字段 `showBalance`，默认开启），关闭后浮窗只留三颗圆环并自动变窄

### 改进
- 「手动刷新」按钮移到「OpenCode Go 用量详情」标题行右侧
- 悬浮窗行的控件顺序统一为：是否显示余额 → 重置位置 → 总开关

---

### New features
- Added a “Show balance” toggle (`showBalance`, on by default); turning it off leaves only the three rings and narrows the pill

### Improvements
- The “Refresh now” button moved to the right of the “OpenCode Go usage” title row
- The pill row's controls are ordered: show balance → reset position → master switch

## 2.8.9

### 改进
- 「悬浮窗」与「浮窗位置」合并为一行，开关与「重置到右下角」并排
- 行内提示文案压短，减少省略号截断

---

### Improvements
- Merged the “Floating pill” and “Pill position” rows into one, with the switch beside “Reset to bottom-right”
- Shortened the inline hints so fewer of them get truncated

## 2.8.8

### 改进
- 三个用量行的重置倒计时并入标题行、位于百分比左侧，每行高度 50 → 32.4px
- 百分比改为定宽右对齐，三行数字成列

---

### Improvements
- Each usage row's reset countdown moved into the title row, left of the percentage; row height 50 → 32.4px
- Percentages are right-aligned in a fixed-width column, so the three rows line up

## 2.8.7

### 改进
- 两把 API Key 改为通栏布局：输入框左到头、右到按钮
- 输入框高度 34 → 28px，与按钮等高
- 结果提示移到标题行，出现与消失不再改变行高

---

### Improvements
- Both API key fields became full-width rows: the input spans from the left edge to the buttons
- Input height 34 → 28px, matching the buttons
- Result messages moved to the title row, so appearing and disappearing no longer shifts the layout

## 2.8.6

### 改进
- 标题层级对齐官方设置页：页面标题 20px、分组标题 15px 并加粗
- 所有字段控件贴右对齐，状态徽章紧跟标题

### 修复
- 修复顶部「上次更新」文字被截断

---

### Improvements
- Heading levels aligned with the official settings page: page title 20px, group titles 15px bold
- Every field control is right-aligned; status badges sit right after the title

### Fixes
- Fixed the truncated “Last updated” text at the top

## 2.8.5

### 改进
- 去掉顶部重复的「手动刷新」标题，按钮本身即入口，结果提示贴在按钮右侧

---

### Improvements
- Removed the duplicated “Refresh now” heading; the button is the entry point and its result message sits to its right

## 2.8.4

### 改进
- 两把 Key 的「保存 / 清空」与输入框固定在同一行，窄面板下也不换行
- 压缩设置页顶部说明与用量卡片说明

---

### Improvements
- The Save / Clear buttons stay on the same line as each key input, even in a narrow panel
- Condensed the settings page header and the usage card copy

## 2.8.3

### 改进
- 设置页控件按宿主组件样式重做（字段、输入框、按钮、徽章）
- 行内提示改放标题行槽位：出现与消失不再顶动排版，并停留 3 秒后自动消失

---

### Improvements
- Settings controls rebuilt on the host component styles (fields, inputs, buttons, badges)
- Inline messages moved into the title-row slot: they no longer push the layout around and fade after 3 seconds

## 2.8.2

### 改进
- 控件补齐悬停、按下与键盘焦点态，颜色统一走主题令牌

### 修复
- 开关改为照搬宿主组件实现（36×20 圆角轨道 + 圆形手柄），修复深色主题下手柄不可见

---

### Improvements
- Controls gained hover, pressed and keyboard-focus states, all coloured from theme tokens

### Fixes
- The switch now mirrors the host component (36×20 rounded track with a round handle), fixing the invisible handle in dark themes

## 2.8.1

### 修复
- 修复刷新结束时「封环」最后一帧未闭合的问题

---

### Fixes
- Fixed the closing ring failing to seal on its final frame

## 2.8.0

### 改进
- 浮窗加高：胶囊 26 → 30px，圆环 18 → 24px，环心数字 8 → 9.5px
- 圆环外侧短标签由 5h / 周 / 月 改为 H / W / M
- 设置页重做观感，结果提示就地显示在对应操作行

### 修复
- 修复刷新后半段出现长线、绿色底色重复两次

---

### Improvements
- Taller pill: capsule 26 → 30px, rings 18 → 24px, in-ring numbers 8 → 9.5px
- Short labels outside the rings changed from 5h / 周 / 月 to H / W / M
- Settings page restyled, with result messages shown inline on the row that triggered them

### Fixes
- Fixed a long line appearing late in the refresh animation and the green backdrop flashing twice

## 2.7.0

### 新功能
- 新增 `prefers-reduced-motion` 降级

### 改进
- 更新动效由渐变光带改为 SVG 描边光轨：等弧长匀速，线宽 2 → 1.15px
- 完成 / 失败时在光带当前位置收束成整圈「封环」

---

### New features
- Added a `prefers-reduced-motion` fallback

### Improvements
- The refresh animation moved from a gradient sweep to an SVG stroke rail: constant arc-length speed, stroke width 2 → 1.15px
- On success or failure the light seals into a full ring from its current position

## 2.6.1

### 改进
- 光带宽度 3 → 2px（外沿位置不变）

---

### Improvements
- Light band width 3 → 2px (outer edge unchanged)

## 2.6.0

### 改进
- 边框光芒加厚至 3px，更新中改为双彗尾并增加外发光呼吸
- 完成 / 失败时增加一次爆闪

---

### Improvements
- Border glow thickened to 3px, with twin comet tails and a breathing outer glow while refreshing
- Added a single bloom flash on success or failure

## 2.5.0

### 改进
- 自动刷新也会亮起与手动点击一致的边框流光，25 秒兜底收回

### 修复
- 修复自动刷新流光期间浮窗点击无响应

---

### Improvements
- Automatic refreshes light up the same border flow as a manual click, with a 25-second safety timeout

### Fixes
- Fixed the pill ignoring clicks while the automatic-refresh flow was running

## 2.4.1

### 改进
- 圆环配色重做：< 80% 绿、≥ 80% 琥珀、≥ 95% 红；未用底盘为同色 32% 透明

---

### Improvements
- Ring colours reworked: green below 80%, amber from 80%, red from 95%; the unused track is the same colour at 32% opacity

## 2.4.0

### 改进
- 三组迷你进度条改为迷你圆环（SVG），已用百分比收进环心
- 胶囊宽度减少约 75px

---

### Improvements
- The three mini bars became mini SVG rings, with the used percentage moved into each ring centre
- Capsule width dropped by about 75px

## 2.3.2

### 改进
- 设置页的刷新按钮与结果消息移到标题下方；失败消息改为红色

---

### Improvements
- The settings refresh button and its result message moved below the title; failures are shown in red

## 2.3.1

### 改进
- 仅两把 API Key 使用上下布局，其余字段恢复左右布局

---

### Improvements
- Only the two API key fields stack vertically; every other field is back to a left/right layout

## 2.3.0

### 改进
- 设置页改版：去掉余额卡片，余额错误改为显示在 DeepSeek Key 行下方

### 修复
- 修复 Key 提示出现重复括号，只保留掩码

---

### Improvements
- Settings page reworked: the balance card is gone and balance errors now appear under the DeepSeek key row

### Fixes
- Fixed duplicated parentheses in the key hint, leaving only the mask

## 2.2.2

### 改进
- 源码与打包产物迁至统一目录（无行为变更）

---

### Improvements
- Source and packaged artefacts moved into one directory (no behaviour change)

## 2.2.1

### 改进
- 单请求超时 15 → 20 秒，失败重试改为 3/8/20/40 秒
- 余额只在自身出错时转为告警色，用量失败不再影响余额显示

### 修复
- 网络错误信息带上真实内因，两个请求补上 `User-Agent`

---

### Improvements
- Per-request timeout 15 → 20s; retries now back off at 3/8/20/40s
- The balance only turns amber when the balance itself fails; a usage failure no longer affects it

### Fixes
- Network errors now carry their real cause, and both requests send a `User-Agent`

## 2.2.0

### 改进
- 更新反馈改为边框光芒效果

---

### Improvements
- Refresh feedback became a border-glow effect

## 2.1.1

### 改进
- 收紧字号与间距，胶囊高度恢复 24px

---

### Improvements
- Tightened the type scale and spacing; capsule height back to 24px

## 2.1.0

### 改进
- 浮窗回归单行胶囊：点击不再展开卡片，改为在左侧滑出刷新状态提示（3 秒收回）

---

### Improvements
- The pill is a single line again: clicking no longer expands a card, and the refresh status slides out on the left for 3 seconds

## 2.0.0

### 新功能
- 融合版：同一个浮窗同时显示 DeepSeek 官方余额与 OpenCode Go 三个窗口的用量
- 新增「OCG 余量查询」设置页（刷新、用量详情、自动刷新、浮窗开关、位置重置、双 Key 覆盖）

---

### New features
- Merged release: one pill showing both the DeepSeek balance and the OpenCode Go usage across three windows
- Added the “OCG 余量查询” settings page (refresh, usage details, auto-refresh, pill toggle, position reset, both key overrides)

## 1.0.1

### 改进
- 清单补 `dsh.client.inject`；安装方式改为分发 tarball

---

### Improvements
- Added `dsh.client.inject` to the manifest; distribution switched to a tarball

## 1.0.0

### 新功能
- 首个版本：`shell.overlay` 迷你进度浮窗 + 点击刷新 + 锚线吸附

---

### New features
- First release: a mini progress pill in `shell.overlay`, click to refresh, anchor-line snapping
