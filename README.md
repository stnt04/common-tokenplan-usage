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
4. **Four credentials, configured separately** — OCG key and DeepSeek key (upstream) plus Command Code key and Qwen Cookie (+ optional sec_token fallback). The settings page's **Save / Clear** now read and write the DSH credential store (`remote.credentials`); keys and cookies are no longer written into this plugin's config. Legacy manual fields already stored in old configs are still read for compatibility.

## Install

DSH → **Plugins → Add plugin → paste the absolute path of this directory**:

```
github:stnt04/common-tokenplan-usage
```

> Compatibility: `engines.dsh: ^0.3.0-rc.3`, verified on DSH **0.3.0-rc.3** (Host Config projection, settings write-back and client slot registration). Earlier 0.1.x / 0.2.x releases and earlier 0.3 prereleases are not verified and are not admitted by the manifest.

(paste the absolute local path instead when the repo is private or you run from disk):

> The loader row id is `common-tokenplan-usage` — a different entry from upstream `opencode-go-usage`. **Installing both shows two pills**; install this one and remove the old entry (Settings → Plugins).

## Migrating from the upstream plugin

The settings namespace follows the row id, so old config does not carry over automatically. Re-enter what you need (all in the settings page):

| Upstream (opencode-go-usage) | Here (common-tokenplan-usage) |
| --- | --- |
| OCG / DeepSeek API keys | General tab → same two fields, enter and save (written to the DSH credential store; keys already in the store are picked up automatically) |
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

**Saving / clearing in the settings page writes this plugin's own entries in the DSH credential store** (DSH 0.3.x `remote.credentials.set/unset`, stored in the credential backend such as `~/.dsh/.credentials.yaml`), not this plugin's `cordis.patch.yml`, and **never touches shared DSH credentials used by other features**:

| Source | Plugin-private reference written on Save | Fallback references after Clear (shared DSH credentials / env) |
| --- | --- | --- |
| OpenCode Go key | `COMMON_TOKENPLAN_USAGE_OPENCODE_GO_API_KEY` | `OPENCODE_GO_API_KEY` → `OPENCODE_API_KEY` (and env vars) |
| DeepSeek key | `COMMON_TOKENPLAN_USAGE_DEEPSEEK_API_KEY` | `DEEPSEEK_API_KEY` (and env var) |
| Command Code key | `COMMON_TOKENPLAN_USAGE_COMMANDCODE_API_KEY` | `COMMANDCODE_API_KEY` (and env var) |
| Qwen Cookie (whole line) | `COMMON_TOKENPLAN_USAGE_QIANWENAI_COOKIE` | `QIANWENAI_CONSOLE_COOKIE` → `BAILIAN_CONSOLE_COOKIE` (and env vars) |
| Qwen sec_token (optional fallback) | `COMMON_TOKENPLAN_USAGE_QIANWENAI_SEC_TOKEN` | `QIANWENAI_CONSOLE_SEC_TOKEN` (and env var) |

**Resolution order**: legacy manual fields (`apiKey` / `deepseekApiKey` / `commandcodeApiKey` / `aliyunCookie` / `aliyunSecToken`, kept only for old configs) → the plugin-private references above → shared DSH credential references (which themselves fall back to environment) → process environment. Manual values saved by 4.0.2 and earlier in `cordis.patch.yml` still win; clicking **Save** or **Clear** on that row writes/removes the plugin-private reference and clears the legacy field, completing the migration and removing the plaintext value from the config. Clear never deletes a shared DSH key — it only removes the plugin's override, then falls back to shared credentials/env.

**Getting the Qwen Cookie (one click, 4.1.0+)**: in the General tab of the settings page, click **Get Cookie in one click** next to the Qwen console Cookie field. The Host launches a controlled local browser (Chrome / Edge / Chromium / Brave, whichever is installed) with an **isolated temporary profile** and opens `platform.qianwenai.com/home/analytics/token-plan/individual`. Sign in (QR code or password) in that window; the plugin then reads the whole Cookie line the browser would send to the console (including HttpOnly cookies), verifies it with the existing `fetchAliyun` request chain, writes it to `COMMON_TOKENPLAN_USAGE_QIANWENAI_COOKIE`, refreshes usage, closes the browser and deletes the temporary profile. Cancelling, closing the window or 10 minutes without a successful sign-in fails cleanly and keeps the manual path available.

- **Sign-in cannot be skipped**: the first use and every re-login after the console session expires (usually weeks) need a human to scan the QR code / enter the password in the opened window.
- **Scope**: works when the DSH Host runs on the same machine as the local browser (DSH Desktop on Windows/macOS/Linux). A remote/headless Web Host has no local browser to open — use the manual copy below. If browser auto-discovery fails, set `COMMON_TOKENPLAN_USAGE_BROWSER` to the absolute executable path.
- **Manual fallback**: sign in to the Token Plan page on `platform.qianwenai.com` → F12 Network → refresh → any same-origin request → Request Headers → copy the **entire Cookie line** and paste it into the settings page. It usually lasts a few weeks; when the pill reports an expired session, re-login and re-copy.

**Security**: newly saved keys/cookies go to the DSH credential store (the UI shows masks only — the Cookie mask never reveals its value, just "configured + length") and no longer enter plugin config; legacy plaintext config fields remain readable for compatibility and are removed on the next Save/Clear. The one-click capture never reads the user's everyday browser profile or Cookie database: it only talks to the controlled browser it launched itself over an ephemeral `127.0.0.1` DevTools port, never logs the Cookie, sends it only through the existing fixed-host `fetchAliyun` chain, and removes the temporary profile afterwards. Every outbound request (OCG, DeepSeek balance, CC, Qwen, model table, FX) uses `redirect: "error"`; error texts contain no cookie material; exported settings never include credentials.

## New config fields

| Field | Meaning |
| --- | --- |
| `activeProvider` | `opencode` (default) / `commandcode` / `aliyun`; switching triggers a forced refresh |
| `commandcodeApiKey`, `aliyunCookie`, `aliyunSecToken` | legacy manual credential fields (old configs only; new saves go to the DSH credential store) |
| `ccKeyStatus/ccKeyHint/ccError/ccUsage/ccPlan/ccCredits/ccUserName/ccLimited/ccExceededWindow` | Command Code derived snapshot (host-written, client-read) |
| `aliKeyStatus/aliKeyHint/aliError/aliUsage/aliPlan/aliQuota` | Qwen derived snapshot (same) |
| `aliCaptureRequest` / `aliCaptureCancel` | client-incremented request / cancel counters that start or abort one-click Cookie capture |
| `aliCaptureState` / `aliCaptureMessage` | host-written capture progress (`idle/starting/waiting/validating/saving/success/failed/cancelled`) and a Cookie-free message for the settings page |

The pill's left "quota left" follows the active source: OCG = model quota conversion (USD); Command Code = monthly credits left (official); Qwen = monthly credits-left conversion (falls back to the official percentage when the denominator is unavailable).

## Known limitations

- **Unofficial reverse-engineered contracts** for Command Code and the Qwen gateway — field names and edges come from the open-source implementations below; upstream changes surface as named errors without affecting other sources.
- CC monthly total and Qwen credits-left are **derived** values (labelled in the UI); the percentages themselves are official.
- Parsing and degradation paths are covered by offline unit tests and local mock integration tests. The Qwen chain has a real-account test record in CHANGELOG 4.0.2 (2026-12-09); **Command Code has no recorded live end-to-end run**. Report issues via the settings-page error texts.
- **One-click Qwen Cookie capture** requires a local Chromium-based browser with remote debugging available; enterprise policies may block it. It cannot automate the sign-in itself, and corporate SSO / CAPTCHA flows are completed manually in the opened window. A real-browser launch + CDP Cookie polling + clean cancel/cleanup was smoke-tested locally; **a full live sign-in → validated Cookie → refreshed usage run on a real account has not been recorded in this release** — verify in the settings page and report the error text if upstream login changes.
- Manual paste of the Qwen Cookie remains fully supported and is the fallback on remote/unsupported hosts.
- Provided as-is under MIT.

## Tests (offline, no network)

```
node test/unit.test.mjs     # 25 assertions: parsers / conversions / envelopes / degradation
node test/mock.test.mjs     # 11 assertions: full fetch chains against a local HTTP mock
node test/cookie-capture.test.mjs # 19 assertions: Cookie selection rules, browser discovery, CDP client, capture engine, host wiring
node test/i18n-check.mjs    # zh/en dictionary coverage & symmetry
node test/client-smoke.mjs  # dependency-free browser-bundle smoke (slot registration / remote.credentials / PaceChart Hooks order)
node test/schema-smoke.mjs  # builds Config with the host's real schemastery (DSH_PROFILE_DIR or a profile dir argument)
```

(The `test/` directory lives in the repository root and is not part of the installed bundle. `npm test` runs all six; `schema-smoke` needs `@deepseek-ai/schemastery` resolvable from `DSH_PROFILE_DIR` or the profile directory passed as an argument.)

## Reference implementations (contract provenance)

- Command Code: [MAXeaglet/commandcode-usage](https://github.com/MAXeaglet/commandcode-usage), [gaigaichao/dsh-commandcode-usage](https://github.com/gaigaichao/dsh-commandcode-usage)
- Qwen Token Plan: [magpie-community/plugins · qwen-token-plan-cookie](https://github.com/magpie-community/plugins/blob/main/packages/qwen-token-plan-cookie/index.mjs), [xinghe-1018/dsh-token-plan-quota · upstream-contracts.md](https://github.com/xinghe-1018/dsh-token-plan-quota/blob/main/docs/upstream-contracts.md), [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi)
- Base plugin: [verneuil/dsh-opencode-go-usage](https://github.com/verneuil/dsh-opencode-go-usage)

## License

MIT © upstream author verneuil; multi-provider changes in CHANGELOG.md 4.0.0.
