<div align="center">

<img src="assets/icon.png" width="96" height="96" alt="多订阅余量查询 icon" />

# 多订阅余量查询（common-tokenplan-usage）

**一个浮窗看三个订阅：OpenCode Go / Command Code / 阿里云·千问 Token Plan —— 三环进度 + 一键切换 + 各自配 Key**

基于 [verneuil/dsh-opencode-go-usage](https://github.com/verneuil/dsh-opencode-go-usage) v3.6.5 的本地 fork（MIT），上游全部功能保留。

</div>

---

> [!NOTE]
> **关于这个仓库**
>
> 我很喜欢原插件（[dsh-opencode-go-usage](https://github.com/verneuil/dsh-opencode-go-usage)）的样式，但它缺少我常用的几个供应商，所以让 AI 在它基础上写了这个插件。
>
> **放在 GitHub 上只是为了安装和更新方便，本插件完全自用**——不是正式产品，不承诺维护节奏、不保证接口变更后及时跟进，也不对任何使用后果负责。如果你也在用同样的订阅，欢迎自取。
>
> English: I liked the original plugin's look but it lacked the providers I actually use, so I had an AI build this fork on top of it. It is on GitHub **only for convenient install/update — this is a personal-use plugin**, not a product.

---

一个非官方的 [DeepSeek Harness](https://github.com/deepseek-ai) 插件：把 **DeepSeek 官方余额**、**三个 Coding/Token 订阅的用量窗口**（5 小时 / 本周 / 本月）与**额度剩余**收进同一个悬浮胶囊 —— 点一下即刷新、可拖动吸附、悬停展开详情浮层，**三环显示哪个订阅随时一键切换**。

## 目录

- [本 fork 相对上游的变化](#本-fork-相对上游的变化) · [安装](#安装) · [从原插件迁移](#从原插件迁移)
- [三个订阅的数据来源与口径](#三个订阅的数据来源与口径) · [凭据配置](#凭据配置)
- [新增配置项](#新增配置项) · [已知限制与免责声明](#已知限制与免责声明) · [参考实现](#参考实现)

## 本 fork 相对上游的变化

**保留（零改动）**：三环浮窗 / 悬停浮层 / 预计用量走势 / 拖动吸附 / 配色体系 / 中英双语 / OCG 模型配额折算 / USD-CNY 汇率 / 四路兜底与抗抖动重试，全部沿用上游 3.6.5。

**新增**：

1. **Command Code 订阅**：5 小时 / 本周窗口（官方 windowLimits，Credits），月度环按社区 planId 映射折算，套餐 / 剩余 Credits / 账期 / 账号显示在浮层与设置页。
2. **阿里云·千问 Token Plan（个人版）**：控制台 Cookie 会话读取官方已用比例（月 / 周 / 5 小时，按账期实际返回），剩余 Credits 按档位额度折算并标注口径。
3. **单源激活 + 一键切换**：设置页「用量数据」顶部与悬停浮层顶部各有一个三段切换器（OCG / CC / 千问）；每轮只拉「激活源 + DeepSeek 余额」，各源的历史快照独立保留，切回时不丢数。
4. **四路凭据各自配置**：OpenCode Go Key、DeepSeek Key（原有）+ Command Code Key、千问 Cookie（+ 可选 sec_token 兜底）。设置页的「保存 / 清空」直接读写 DSH 凭据库（`remote.credentials`），不再把明文 Key/Cookie 写进插件配置；旧版已保存在配置里的手动字段仍兼容读取。

## 安装

DSH 里打开 **插件管理 → 安装插件 → 粘贴本目录的绝对路径**（或把目录复制到你自己的本地包仓库路径）：

```
github:stnt04/common-tokenplan-usage
```（仓库公开时可直接安装）

> 版本要求：`engines.dsh: ^0.3.0-rc.3`，已在 DSH **0.3.0-rc.3** 实测（Host Config 投影、设置回写、客户端槽位注册）。更早的 0.1.x / 0.2.x 及 0.3 的 rc.1/rc.2 未经验证，也不再被版本声明放行。

或粘贴本地目录绝对路径：

```
D:\DSH\2026-12-09-dsh-multi-usage\common-tokenplan-usage
```

> 本包 loader 行 id 为 `common-tokenplan-usage`，与上游 `opencode-go-usage` 是两个条目：**两者同装会出现两个浮窗**，建议装新卸旧（设置 → 插件 → 删除旧条目）。

## 从原插件迁移

设置 ns 随行 id 改名，旧配置不会自动带过来。需要手动迁移的项（都在设置页里）：

| 旧（opencode-go-usage） | 新（common-tokenplan-usage） |
| --- | --- |
| OpenCode Go / DeepSeek 两把 Key | 通用设置 → 同名两栏，重新填一遍并保存（写入 DSH 凭据库；原有凭据库中的 Key 会自动可见） |
| 浮窗位置 / 配色 / 极简模式等 | 设置页重设；旧插件「通用 → 导出配置」的 JSON 也能直接导入本插件（键兼容，多出的 `activeProvider` 缺省为 opencode） |

DSH 凭据库里已有 `OPENCODE_GO_API_KEY` / `DEEPSEEK_API_KEY` 的话，新插件不填任何 Key 就能直接复用（留空 = 自动走凭据库）。

## 三个订阅的数据来源与口径

```
GET https://opencode.ai/zen/go/v1/usage                # OpenCode Go 用量（Bearer）
GET https://api.commandcode.ai/alpha/billing/credits   # Command Code：credits + 5h/周窗口（Bearer）
GET https://api.commandcode.ai/alpha/billing/subscriptions   # Command Code：套餐 + 账期（Bearer）
GET https://api.commandcode.ai/alpha/whoami            # Command Code：账号（尽力而为）
GET  https://platform-home.qianwenai.com/tool/user/info.json          # 千问：sec_token（Cookie）
POST https://cs-data.qianwenai.com/data/api.json?action=BroadScopeAspnGateway
     # 内层 api = zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/{usage,subscription,quota-config}（Cookie）
GET https://api.deepseek.com/user/balance              # DeepSeek 官方余额（Bearer，三源通用）
GET https://opencode.ai/inference/go/v1/models         # OCG 模型表（公开）
GET https://open.er-api.com/v6/latest/USD  等          # 汇率（免密钥）
```

**统一内部口径**：三个源都被折算成同一份 `{rolling, weekly, monthly}` 窗口快照（percent = **已用** 0~100、resetsAt = ISO），客户端三环 / 进度条 / 走势图 / 倒计时零口径差异；界面默认显示「已使用」，可切「剩余」。

### OpenCode Go（上游原样）

官方三窗口直给百分比；配额折算 = 模型 Go 档月度配额 × 月度已用比例（仅 OCG 源显示）。

### Command Code

- **5 小时 / 本周环**：官方 `windowLimits.fiveHour/weekly` 的 `used/cap`（Credits）→ 已用%；环旁余额显示「本月剩余 Credits」（官方 `credits.monthlyCredits` 直给）。
- **月度环**：官方没有月度窗口端点 —— 按 planId 查**社区 KNOWN_PLANS 映射**（individual-go=10 / goat=70 / pro=30 / pro-v1=80 / max=150 / ultra=300 / teams-pro=40…）取月度总额，已用 = 总额 − 剩余；**未知套餐不猜**，月环留空、Credits 明细照显。重置时间取订阅的 `currentPeriodEnd`。
- 字段做 snake_case / `data.` 信封 / 秒或毫秒时间戳的防御兼容。

### 阿里云·千问 Token Plan（个人版，platform.qianwenai.com）

- **窗口**：`tokenplan/personal/api/v2/usage` 返回 `per1MonthPercentage` / `per1WeekPercentage` / `per5HourPercentage`（0~1 小数，兼容 0~100）与对应 ResetTime；**2026-09 起新账期只回月度**，旧套餐回周/5h——真回读数的窗口才画环，缺席即空态。
- **剩余 Credits**：`quota-config[specCode].{monthly,weekly,five_hour}` × (1−比例) 折算，界面明确标注「折算值」；`subscription.specCode` 给出档位（Lite / Essential / Standard / Pro）与到期日。
- **quota-config 偶发超时**（参考实现实测）：官方百分比照常画环，折算行点名「分母未取到」。
- Cookie 会话过期 / 抄错域（只有反爬 Cookie）/ 网关人机校验拒自定义 UA（因此请求固定用浏览器 UA）都有单独可操作提示。
- **只支持千问平台个人版**：百炼控制台（bailian.console.aliyun.com）、国际站（qwencloud.com）、Team 版是不同网关/不同凭据，本 fork 未接。

## 凭据配置

**设置页的「保存 / 清空」= 写本插件在 DSH 凭据库里的独立条目**（DSH 0.3.x 的 `remote.credentials.set/unset`，实际落在 `~/.dsh/.credentials.yaml` 等凭据存储），不再写入本插件的 `cordis.patch.yml`，也**不会改动用户给 DSH 其它功能配置的共享凭据**：

| 源 | 设置页「保存」写入的独立引用 | 清空/留空后的回退引用（共享 DSH 凭据 / 环境变量） |
| --- | --- | --- |
| OpenCode Go Key | `COMMON_TOKENPLAN_USAGE_OPENCODE_GO_API_KEY` | `OPENCODE_GO_API_KEY` → `OPENCODE_API_KEY`（及同名环境变量） |
| DeepSeek Key | `COMMON_TOKENPLAN_USAGE_DEEPSEEK_API_KEY` | `DEEPSEEK_API_KEY`（及同名环境变量） |
| Command Code Key | `COMMON_TOKENPLAN_USAGE_COMMANDCODE_API_KEY` | `COMMANDCODE_API_KEY`（及同名环境变量） |
| 千问 Cookie（整行） | `COMMON_TOKENPLAN_USAGE_QIANWENAI_COOKIE` | `QIANWENAI_CONSOLE_COOKIE` → `BAILIAN_CONSOLE_COOKIE`（及同名环境变量） |
| 千问 sec_token（可选兜底） | `COMMON_TOKENPLAN_USAGE_QIANWENAI_SEC_TOKEN` | `QIANWENAI_CONSOLE_SEC_TOKEN`（及同名环境变量） |

**读取顺序**：旧版手动字段（`apiKey` / `deepseekApiKey` / `commandcodeApiKey` / `aliyunCookie` / `aliyunSecToken`，仅用于兼容旧配置）→ 上表的本插件独立凭据 → 共享 DSH 凭据引用（库本身含环境变量回落）→ 进程环境变量。旧版保存在 `cordis.patch.yml` 的手动值仍优先；在设置页对同一项重新点「保存」或「清空」，会写入/移除本插件独立凭据并清空旧配置字段（完成迁移，明文随之从配置中移除），之后回退到共享凭据或环境变量——「清空」不会删掉你在 DSH 其它地方设置的共享 Key。

**千问 Cookie 获取步骤（1.1.0 起支持一键获取）**：设置页「通用设置」的千问 Cookie 一行点「**一键获取 Cookie**」。宿主会启动一个受控的本机浏览器（自动查找已安装的 Chrome / Edge / Chromium / Brave），用**独立临时配置目录**打开 `platform.qianwenai.com/home/analytics/token-plan/individual`。在该窗口完成登录（扫码或账号密码）后，插件自动读取浏览器发往控制台的整行 Cookie（含 HttpOnly）、用现有 `fetchAliyun` 请求链真实验证、写入 `COMMON_TOKENPLAN_USAGE_QIANWENAI_COOKIE`、刷新用量，然后关闭浏览器并删除临时配置目录。取消、手动关窗或 10 分钟内未登录成功都会干净收尾，不影响手动粘贴。

- **登录本身无法省掉**：首次使用以及控制台会话过期后（一般几周）都需要在该窗口里手动扫码 / 输密码完成一次登录。
- **适用范围**：DSH Host 与本机浏览器在同一台机器上（Windows / macOS / Linux 的 DSH Desktop）；远程或纯 Web 的 Host 没有本地浏览器可开，请继续手动复制。自动查找失败时可设置环境变量 `COMMON_TOKENPLAN_USAGE_BROWSER` 为浏览器可执行文件的绝对路径。
- **手动兜底（始终可用）**：浏览器登录 `platform.qianwenai.com` 的 Token Plan 用量页 → F12 Network → 刷新 → 点任一同域请求 → Request Headers → 复制**整行 Cookie** 粘贴到设置页。一般能用几周；报「会话已过期」时重新登录并重抄。

**安全**：新保存的 Key / Cookie 写入 DSH 凭据库（界面只显示掩码；Cookie 掩码只有「已配置 + 长度」），不再进入插件配置；旧版本已存在的配置明文字段保持兼容，重新保存/清空后清除。一键获取不读取日常浏览器的配置或 Cookie 数据库：只连自己启动的受控浏览器的 `127.0.0.1` 临时调试端口，读到的 Cookie 不写日志，只走现有固定主机 `fetchAliyun` 链校验并写入插件独立凭据条目，结束后删除临时配置目录。全部出站请求（OCG / DeepSeek 余额 / CC / 千问 / 模型表 / 汇率）都使用 `redirect: "error"`；错误文本不含 Cookie 原文；导出配置永远不含任何凭据。

## 新增配置项

| 字段 | 说明 |
| --- | --- |
| `activeProvider` | 激活源：`opencode`（默认）/ `commandcode` / `aliyun`；切源立即强制刷新 |
| `commandcodeApiKey` | 旧版 Command Code 手动 Key 字段（仅兼容旧配置；新保存走 DSH 凭据库） |
| `aliyunCookie` / `aliyunSecToken` | 旧版千问整行 Cookie / 可选 sec_token 字段（仅兼容旧配置；新保存走 DSH 凭据库） |
| `ccKeyStatus` / `ccKeyHint` / `ccError` / `ccUsage` / `ccPlan` / `ccCredits` / `ccUserName` / `ccLimited` / `ccExceededWindow` | CC 派生快照（宿主写入，客户端只读） |
| `aliKeyStatus` / `aliKeyHint` / `aliError` / `aliUsage` / `aliPlan` / `aliQuota` | 千问派生快照（同上） |
| `aliCaptureRequest` / `aliCaptureCancel` | 客户端递增的请求号 / 取消号，用于启动或中止一次一键获取 |
| `aliCaptureState` / `aliCaptureMessage` | 宿主回写的获取进度（`idle/starting/waiting/validating/saving/success/failed/cancelled`）与不含 Cookie 的提示文本 |

浮窗左侧「额度剩余」跟随激活源：OCG = 模型配额折算（美元）；CC = 本月剩余 Credits；千问 = 本月剩余 Credits 折算（分母未取到时回退显示官方百分比）。

## 稳健性

沿用上游全部机制，另加：

- **切源不丢数**：三个源各有一份 lastGood 快照（含重启后的配置回读），任一路失败只影响自己；
- **Cookie 类错误不空转重试**：会话过期 / Cookie 无效属「要用户动手」的错误，不做网络抗抖动重试（避免对着死会话连打网关）；网络 / 超时 / 429 仍按 3/8/20/40s 阶梯重试；
- **千问请求纪律**：串行 + ≥1.2s 节流、浏览器 UA、不跟随重定向、set-cookie 按域合并回写（会话滚动）。

## 已知限制与免责声明

- **非官方、逆向契约**：Command Code 与千问网关都没有公开冻结的 API 文档，字段与边界来自开源社区实测实现（见下）；上游改版时对应源会在界面**点名报错**，其余源不受影响。
- **折算值标注**：CC 月度总额（planId 映射）与千问剩余 Credits（档位额度×比例）都是折算口径，界面小字已注明；百分比本身是官方直给。
- **实测范围**：解析与降级路径有离线单测 + 本地 mock 联调；千问链路在 4.0.2 已有 CHANGELOG 记录的真账号实测（2026-12-09）。Command Code 仍未见真账号全链路实测记录——首次使用时请以设置页报错提示为准反馈问题。
- **一键获取 Cookie 的边界**：需要本机装有可开启远程调试的 Chromium 系浏览器（企业策略可能禁用）；登录、企业 SSO、验证码仍需在打开的窗口中手动完成，无法无人值守；真实浏览器启动 + CDP 读取 Cookie + 取消/清理已在本地冒烟验证，但 **1.1.0 发布时尚未记录真实账号完整「登录 → 校验通过 → 保存 → 刷新」的真机实测**，如遇登录页改版请以设置页报错为准反馈问题。
- 远程 / headless Host 或不支持的环境继续使用手动粘贴，功能完全保留。
- 使用风险自负；MIT 许可「原样」提供。

## 测试（零出网）

```
node test/unit.test.mjs     # 25 项：解析/折算/信封/降级纯函数断言
node test/mock.test.mjs     # 11 项：本地 HTTP mock 全链路联调（含 sec_token 链、cookie 滚动、节流）
node test/cookie-capture.test.mjs # 19 项：Cookie 选择规则/浏览器发现/CDP 客户端/捕获引擎/宿主接线
node test/i18n-check.mjs    # 文案键 zh/en 覆盖对称校验
node test/client-smoke.mjs  # 零依赖浏览器 bundle 离线 smoke（槽位注册 / remote.credentials / PaceChart Hooks 顺序）
node test/schema-smoke.mjs  # 用宿主真实 schemastery 构造 Config（默认取 DSH_PROFILE_DIR，或传 profile 目录）
```

（`test/` 在本仓库根目录下，不随插件包安装。也可直接运行 `npm test` 运行全部六项；其中 schema-smoke 需要能解析宿主的 `@deepseek-ai/schemastery`：设置 `DSH_PROFILE_DIR` 或传入 profile 目录。）

## 参考实现（契约出处）

- Command Code：[MAXeaglet/commandcode-usage](https://github.com/MAXeaglet/commandcode-usage)（worker.js + mock 响应形态）、[gaigaichao/dsh-commandcode-usage](https://github.com/gaigaichao/dsh-commandcode-usage)（DSH 宿主接线 + 凭据解析）
- 千问 Token Plan：[magpie-community/plugins · qwen-token-plan-cookie](https://github.com/magpie-community/plugins/blob/main/packages/qwen-token-plan-cookie/index.mjs)（完整网关链）、[xinghe-1018/dsh-token-plan-quota · upstream-contracts.md](https://github.com/xinghe-1018/dsh-token-plan-quota/blob/main/docs/upstream-contracts.md)（真账号实测口径与陷阱表）、[can1357/oh-my-pi · alibaba-token-plan.ts](https://github.com/can1357/oh-my-pi)（比例 0~1/0~100 容错）
- 基线插件：[verneuil/dsh-opencode-go-usage](https://github.com/verneuil/dsh-opencode-go-usage)（上游全部实现与文档）

## 许可

MIT © 上游作者 verneuil；多订阅改造见 CHANGELOG.md 4.0.0。
