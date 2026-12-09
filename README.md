<div align="center">

<img src="assets/icon.png" width="96" height="96" alt="Multi Subscription Usage icon" />

# Multi Subscription Usage (common-tokenplan-usage)

**One floating pill for three subscriptions: OpenCode Go / Command Code / Aliyun Qwen Token Plan — triple rings, one-click source switching, separate credentials**

A local fork of [verneuil/dsh-opencode-go-usage](https://github.com/verneuil/dsh-opencode-go-usage) v3.6.5 (MIT); all upstream features are kept. [简体中文](README.zh.md)

</div>

---

> [!NOTE]
> **About this repository**
>
> I liked the look of the original plugin ([dsh-opencode-go-usage](https://github.com/verneuil/dsh-opencode-go-usage)) but it lacked the providers I actually use, so I had an AI build this fork on top of it.
>
> **It lives on GitHub only to make install and update convenient — this is a personal-use plugin.** It is not a product: no maintenance commitment, no guarantee that upstream API changes get followed promptly, and no liability for how you use it. If you happen to use the same subscriptions, help yourself.
>
> 中文：我很喜欢原插件的样式，但它缺少我常用的供应商，所以让 AI 写了这个插件；放在 GitHub 只是为了安装和更新方便，本插件完全自用。

---

An unofficial DeepSeek Harness plugin that folds **DeepSeek official balance**, **three subscription usage windows** (5 h / weekly / monthly) and **quota left** into one floating pill — click to refresh, drag-to-anchor, hover for the detail popover, and **switch which subscription the rings show with one click**.

## What this fork changes

**Kept (unchanged)**: the triple-ring pill, hover popover, pace forecast, drag anchoring, color system, zh/en i18n, OCG model-quota conversion, USD/CNY FX, four-way independent fallbacks and retry ladders — all from upstream 3.6.5.

**Added**:

1. **Command Code** — 5 h / weekly windows from the official `windowLimits` (credits); the monthly ring is derived from a community planId map; plan / credits-left / billing period / account shown in the popover and settings page.
2. **Aliyun Qwen Token Plan (personal)** — console-Cookie session reads the official used-ratios (monthly / weekly / 5 h, whichever the current billing period actually returns); credits-left is derived from the tier quota and clearly labelled as derived.
3. **Single active source, one-click switch** — a three-way segmented control at the top of the settings "Usage data" tab and inside the hover popover. Each refresh only fetches the active source + DeepSeek balance; per-source last-good snapshots are kept independently.
4. **Four credentials, configured separately** — OCG key and DeepSeek key (upstream) plus Command Code key and Qwen Cookie (+ optional sec_token fallback). Every credential resolves: manual field → DSH credential store → environment.

## Install

DSH → **Plugins → Add plugin → paste the absolute path of this directory**:

```
github:stnt04/common-tokenplan-usage
```

(paste the absolute local path instead when the repo is private or you run from disk):

> The loader row id is `common-tokenplan-usage` — a different entry from upstream `opencode-go-usage`. **Installing both shows two pills**; install this one and remove the old entry (Settings → Plugins).

## Migrating from the upstream plugin

The settings namespace follows the row id, so old config does not carry over automatically. Re-enter what you need (all in the settings page):

| Upstream (opencode-go-usage) | Here (common-tokenplan-usage) |
| --- | --- |
| OCG / DeepSeek API keys | General tab → same two fields (or leave empty to use the DSH credential store, which works out of the box) |
| Pill position / colors / minimal mode etc. | Re-set in the UI, or import the JSON exported by the old plugin's "General → Export settings" (key-compatible; the extra `activeProvider` simply defaults to opencode) |

## Data sources & semantics

```
GET https://opencode.ai/zen/go/v1/usage                # OpenCode Go (Bearer)
GET https://api.commandcode.ai/alpha/billing/credits   # Command Code: credits + 5h/weekly windows (Bearer)
GET https://api.commandcode.ai/alpha/billing/subscriptions   # Command Code: plan + billing period (Bearer)
GET https://api.commandcode.ai/alpha/whoami            # Command Code: account (best effort)
GET  https://platform-home.qianwenai.com/tool/user/info.json          # Qwen: sec_token (Cookie)
POST https://cs-data.qianwenai.com/data/api.json?action=BroadScopeAspnGateway
     # inner api = zeldaHttp.apikeyMgr./tokenplan/personal/api/v2/{usage,subscription,quota-config} (Cookie)
GET https://api.deepseek.com/user/balance              # DeepSeek balance (Bearer; shared across sources)
GET https://opencode.ai/inference/go/v1/models         # OCG model table (public)
GET https://open.er-api.com/v6/latest/USD  etc.        # FX (keyless)
```

**Unified internal shape**: every source is normalized into the same `{rolling, weekly, monthly}` window snapshot (percent = **used** 0–100, resetsAt = ISO), so rings / bars / pace forecast / countdown behave identically for all three.

- **OpenCode Go** — official percentages, unchanged from upstream.
- **Command Code** — 5 h / weekly = `windowLimits.*.used / cap` (credits, official). Monthly ring = community `KNOWN_PLANS` map (go=10 / goat=70 / pro=30 / pro-v1=80 / max=150 / ultra=300 / teams-pro=40 …) minus official `credits.monthlyCredits` (which is the monthly **remaining**); unknown planId ⇒ empty monthly ring (never guessed), credit rows still shown. Reset time = `currentPeriodEnd`. Fields are defensively normalized (snake_case, `data.` envelope, epoch s/ms).
- **Qwen Token Plan** — `per1Month/1Week/5HourPercentage` (0–1 ratios, 0–100 tolerated) + reset times; only windows actually reported by the account get a ring (new billing periods report monthly only). Credits left = tier quota (`quota-config[specCode].monthly/weekly/five_hour`) × (1 − used ratio), labelled as derived. `quota-config` occasionally times out upstream — the percentage rings still render and the conversion row names the failure. Browser-UA gate, `redirect:"error"`, `SUCCESS::` envelope checks, ConsoleNeedLogin / NotLogined hints, set-cookie domain-scoped merging.
  **Scope: mainland personal plan on platform.qianwenai.com only** — the Bailian console, the international site and Team plans use different gateways/credentials and are not implemented.

## Credentials

Per source, highest priority first:

| Source | Settings field | DSH credential store | Environment |
| --- | --- | --- | --- |
| OpenCode Go | `apiKey` | `OPENCODE_GO_API_KEY` (then `OPENCODE_API_KEY`) | — |
| DeepSeek | `deepseekApiKey` | `DEEPSEEK_API_KEY` | — |
| Command Code | `commandcodeApiKey` | `COMMANDCODE_API_KEY` | `COMMANDCODE_API_KEY` |
| Qwen Cookie | `aliyunCookie` (whole header line) | `QIANWENAI_CONSOLE_COOKIE` (then `BAILIAN_CONSOLE_COOKIE`) | `QIANWENAI_CONSOLE_COOKIE` |
| Qwen sec_token (optional fallback) | `aliyunSecToken` | — | — |

**Getting the Qwen Cookie**: sign in to the Token Plan page on `platform.qianwenai.com` → F12 Network → refresh → any same-origin request → Request Headers → copy the **entire Cookie line** and paste it into the settings page. It usually lasts a few weeks; when the pill reports an expired session, re-login and re-copy.

**Security**: keys/cookies are stored only in local plugin settings (secret fields; the UI shows masks only — the Cookie mask never reveals its value, just "configured + length"); requests go only to the fixed hosts above with `redirect: "error"`; error texts contain no cookie material; exported settings never include credentials.

## New config fields

| Field | Meaning |
| --- | --- |
| `activeProvider` | `opencode` (default) / `commandcode` / `aliyun`; switching triggers a forced refresh |
| `commandcodeApiKey`, `aliyunCookie`, `aliyunSecToken` | credentials (all `secret`) |
| `ccKeyStatus/ccKeyHint/ccError/ccUsage/ccPlan/ccCredits/ccUserName/ccLimited/ccExceededWindow` | Command Code derived snapshot (host-written, client-read) |
| `aliKeyStatus/aliKeyHint/aliError/aliUsage/aliPlan/aliQuota` | Qwen derived snapshot (same) |

The pill's left "quota left" follows the active source: OCG = model quota conversion (USD); Command Code = monthly credits left (official); Qwen = monthly credits-left conversion (falls back to the official percentage when the denominator is unavailable).

## Known limitations

- **Unofficial reverse-engineered contracts** for Command Code and the Qwen gateway — field names and edges come from the open-source implementations below; upstream changes surface as named errors without affecting other sources.
- CC monthly total and Qwen credits-left are **derived** values (labelled in the UI); the percentages themselves are official.
- Parsing and degradation paths are covered by offline unit tests and local mock integration tests, but **not yet exercised against a live Command Code key / real Qwen cookie session**. Report issues via the settings-page error texts.
- Provided as-is under MIT.

## Tests (offline, no network)

```
node test/unit.test.mjs     # 25 assertions: parsers / conversions / envelopes / degradation
node test/mock.test.mjs     # 11 assertions: full fetch chains against a local HTTP mock
node test/i18n-check.mjs    # zh/en dictionary coverage & symmetry
```

(The `test/` directory sits next to the plugin package and is not part of the installed bundle.)

## Reference implementations (contract provenance)

- Command Code: [MAXeaglet/commandcode-usage](https://github.com/MAXeaglet/commandcode-usage), [gaigaichao/dsh-commandcode-usage](https://github.com/gaigaichao/dsh-commandcode-usage)
- Qwen Token Plan: [magpie-community/plugins · qwen-token-plan-cookie](https://github.com/magpie-community/plugins/blob/main/packages/qwen-token-plan-cookie/index.mjs), [xinghe-1018/dsh-token-plan-quota · upstream-contracts.md](https://github.com/xinghe-1018/dsh-token-plan-quota/blob/main/docs/upstream-contracts.md), [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi)
- Base plugin: [verneuil/dsh-opencode-go-usage](https://github.com/verneuil/dsh-opencode-go-usage)

## License

MIT © upstream author verneuil; multi-provider changes in CHANGELOG.md 4.0.0.
