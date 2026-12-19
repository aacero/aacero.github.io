---
title: "Driving Real Chrome Tabs From agy CLI: Building agy-connector for Stateful Web App Testing"
description: "How agy-connector pairs a local-first Chrome MV3 extension with a native agy CLI plugin (MCP + PreToolUse HMAC scoping) so terminal agents can inspect and test live signed-in Chrome tabs without throwaway headless browsers."
pubDate: 2026-12-18
tags: ["agy", "chrome-extension", "mcp", "scid-web", "local-first", "testing"]
repoUrl: "https://github.com/aacero/agy-connector"
draft: false
---

When you're iterating on a stateful web app from a terminal with **`agy` CLI**, interactive browser testing gets awkward fast.

Unit tests catch pure logic bugs, and Playwright is great for CI, but during live development you usually want your terminal agent to inspect *the actual Chrome tab you already have open* — already signed in, already authenticated over Tailscale or OAuth, already holding your local database, dock layout, and UI state. Unlike the desktop Antigravity IDE (which ships its own built-in browser subagent), `agy` CLI in the terminal has no bridge to your daily Chrome profile. And conventional browser automation tools pull in the wrong direction on both ends:

- **Throwaway headless profiles** start cold every run, losing your open workspace state and signed-in sessions.
- **Unscoped browser bridges** guess "whichever tab is currently focused," which is a recipe for an agent clicking around in the wrong window when you have two or three `agy` terminals running in parallel.

My own breaking point was testing [`scid-web`](/blog/private-chess-cloud-scid-web-tailscale/) inside `scidCommunity` — a stateful browser chess workbench backed by a 13.5M-game local database, native Stockfish 19 analysis panes, and [spoiler-free blunder drills](/blog/turning-your-blunders-into-daily-drills/). **[Corsen AI's Hermes Connector](https://github.com/CorsenAI/hermes-connector)** (MIT License) had already solved the hard parts of this problem cleanly for Hermes Agent: a local-first Chrome Manifest V3 extension with isolated-world DOM redaction, authorization-epoch race guards, opt-in CDP trusted input, and an authenticated loopback broker. Rather than reinvent their battle-tested browser security engine from scratch, I ported and adapted Hermes Connector for **`agy` CLI** as **[`agy-connector`](https://github.com/aacero/agy-connector)** — pairing Corsen AI's extension core and broker protocol with a new zero-dependency Python stdlib MCP server, `PreToolUse` HMAC scoping, and a companion-only side panel.

---

## Live Demo: `agy` CLI Driving a Real `scid-web` Tab

Once the `scid-web` tab is explicitly attached in the Chrome side panel, a single prompt in the terminal drives the live browser end to end:

> *"Check the attached `scid-web` tab, switch to a clean 2-column layout, play `1. e4` from the 13.5M Opening Tree, load a Sicilian Najdorf PGN and filter the database, open Kasparov vs. Anand at `16. Bxg6` with Stockfish 19 3PV running, then switch to `my_blunders`, enable Quiz mode, press `r` for a random drill, trigger a Hint arrow, and reveal the commentary."*

![Agy Connector driving a live scid-web Chrome tab from agy CLI — synced MCP tool calls on the left, attached browser viewport on the right](/blog/images/agy-connector-scid-web.gif)

Every action runs against that exact attached Chrome tab (notice the subtle blue `agy-connector` border pulsing around the viewport), while every other tab — and every other `agy` terminal — stays completely isolated.

---

## Architecture at a Glance

```mermaid
flowchart TD
    Term["agy CLI Terminal Conversation\n(conversationId = UUID)"]
    Hook["PreToolUse Hook (hooks/scope_bind.py)\nMints single-use HMAC _agy_scope token\n(local-only scopeSecret, bound to conv + tool)"]
    MCP["MCP Stdio Server (mcp_server.py)\nVerifies HMAC + replay + untrusted-data framing\n17 bridge_* tools + redacted MCP PNG images"]
    Broker["Multiplexed Loopback Broker\n127.0.0.1:8769 (pure Python stdlib)\nMutual HMAC auth + rate limiting + exact routing"]
    DB["conversation_summaries.db\n(read-only SQLite discovery)"]
    Ext["Chrome MV3 Extension\nSession-Only Bindings + Pause/Circuit Breaker\n+ Redacted Screenshots + Opt-In CDP"]
    Tab["Explicitly Attached Chrome Tab\n(e.g. live scid-web workbench)"]

    Term --> Hook
    Hook -->|"overwrite _agy_scope"| MCP
    MCP <-->|"ws://127.0.0.1:8769\nrole=agent"| Broker
    DB -.->|"title, status, workspace basename"| Broker
    Broker <-->|"ws://127.0.0.1:8769\nrole=browser"| Ext
    Ext -->|"scoped actions only"| Tab
```

The entire companion — RFC 6455 WebSocket server/client, MCP JSON-RPC 2.0 stdio server, SQLite conversation reader, and `PreToolUse` hook — is **pure Python 3.10+ stdlib** with zero `pip` packages or virtual environments to break. The Chrome extension is plain Manifest V3 ES modules with no build step required.

### The 17 `bridge_*` MCP Tools

Rather than dumping raw DevTools internals into the model's context, the MCP server exposes a compact, explicit browser surface:

- **Status & inspection:** `bridge_status` (broker link + exact attached tabs for this conversation), `bridge_snapshot` (accessibility tree with stable `[ref_N]` handles), `bridge_read` (visible page text), `bridge_current_url` (sanitized URL & title), `bridge_find` (search visible text & scroll to first match), and `bridge_screenshot` (native MCP `image/png` block).
- **Interaction:** `bridge_click`, `bridge_type` (with optional form submit), `bridge_key` (keys and modifier combos like `r`, `Escape`, `Control+a`), `bridge_hover`, `bridge_select` (native `<select>` by value or label), `bridge_drag`, and `bridge_scroll`.
- **Navigation & timing:** `bridge_open` (`http`/`https` only), `bridge_nav` (`back` / `forward` / `reload`), and `bridge_wait` (bounded `0..15000` ms).
- **Scoped tab management:** `bridge_tab` (`list` / `new` / `switch` / `close`) — strictly limited to tabs attached to the calling conversation, with newly opened tabs automatically inheriting that scope.

---

## The Hard Part: Exact `conversationId` Isolation Over MCP

Porting the idea from Hermes Agent to `agy` CLI surfaced one interesting design problem right away.

Hermes's Python plugin API passes `session_id` directly into every tool handler call. In **`agy` CLI**, tools are exposed via **MCP**, and a single MCP server process can outlive one conversation (through `/resume`, subagents, or a shared `agy server`). Worse, you cannot just add a `conversation_id` parameter and trust the model to fill it in — a hallucinated or mismatched ID would break per-conversation isolation.

`agy`'s native plugin bundle (`plugin.json` + `mcp_config.json` + `hooks.json`) gives a clean cryptographic solution:

1. **Intercept at `PreToolUse`:** `hooks.json` registers a fast `PreToolUse` command hook (`hooks/scope_bind.py`) matching `call_mcp_tool|mcp_agy-connector_.*`. Right before any `agy-connector` tool executes (whether loaded eagerly or via lazy `call_mcp_tool`), `agy` passes the authoritative `conversationId` to the hook on `stdin`.
2. **Mint a single-use HMAC scope token:** Using a dedicated local-only `scopeSecret` stored in `~/.gemini/agy-connector/credentials.json` (`0600`) — cryptographically separate from the `pairingCode` pasted into Chrome so the browser extension never holds the hook's signing key — the hook computes `<conversationId>.<timestamp>.<nonce>.HMAC-SHA256(scopeSecret, "scope:<conversationId>:<toolName>:<ts>:<nonce>")` and injects it into the tool arguments via `PreToolUse`'s `overwrite` field (overwriting anything the model might have supplied).
3. **Verify and fail closed in the MCP server:** `mcp_server.py` checks the HMAC signature, timestamp window, exact tool-name binding, and a bounded single-use nonce table before stripping `_agy_scope` and forwarding the action to the broker. Missing, forged, expired, or replayed tokens fail closed immediately. All browser-derived responses are then wrapped in randomized nonce-delimited `[BEGIN UNTRUSTED BROWSER DATA ...]` frames before returning to the model.

**Threat model note:** In default unsandboxed `agy` sessions where the agent has full `run_command` shell access as your OS user, a compromised or prompt-injected agent could in principle read `~/.gemini/agy-connector/credentials.json` on disk. Under **`agy --sandbox`**, however, `credentials.json` is outside the workspace boundary while browser calls continue working over MCP stdio — turning the `PreToolUse` HMAC token from accidental-leakage protection into a hard cryptographic boundary.

Using MCP also pays off ergonomically: `bridge_screenshot` unpacks the PNG from Chrome and returns a native MCP `image` content block alongside JSON metadata, so `agy` can inspect layout bugs, board orientation, or broken popovers directly without writing temporary files.

---

## Putting It to Work in `scidCommunity` (`scid-web`)

In day-to-day `scid-web` development, the workflow takes about ten seconds to wire up:

1. Open your local or Tailscale `scid-web` tab in Chrome with your real database loaded (`LumbrasGigaBase_OTB`, `my_blunders.si5`, Stockfish engine, etc.).
2. Open the **Agy Connector** side panel (`Ctrl+Shift+A` / `Cmd+Shift+A`). The panel queries `~/.gemini/antigravity-cli/conversation_summaries.db` read-only over the paired loopback socket and lists your `agy` conversations with their workspace folder tag (`[scidCommunity]`) and live running dot. *(Pragmatic tradeoff: this relies on `agy` CLI's internal SQLite summary schema, which is undocumented — if an upstream `agy` release changes column names, `sessions.py` degrades cleanly and will just need a small query update.)*
3. Select the active `scidCommunity` conversation and click **Attach current**.
4. Continue working in your terminal: ask `agy` to verify a UI change, inspect snapshots, drive interactions, and grab screenshots on the live tab.

Because every binding is scoped to a single `(profileId, conversationId)`, I can keep another `agy` terminal open in a completely different repo — either attached to a different Chrome tab or with no tab attached at all — and neither conversation can ever see or touch the other's browser state.

---

## Security Boundaries (`v0.2.0`)

Giving a terminal agent control over a signed-in Chrome profile only feels comfortable when the boundaries are explicit and fail-closed. Building on the core model inherited from Hermes Connector v0.2.6, **`v0.2.0`** adds session-only tab persistence, fail-closed screenshot redaction, in-browser action guardrails, untrusted-data framing, and key separation:

| Boundary | Enforcement |
| --- | --- |
| **Network exposure** | Loopback-only (`127.0.0.1:8769`); non-loopback hosts and web `Origin` headers are rejected at HTTP upgrade (`403`), backed by an unauthenticated connection cap (`32`) and per-peer auth rate limiter. |
| **Authentication & key separation** | Role-bound mutual HMAC-SHA256 (`browser` vs. `agent`) using `pairingCode` (never transmitted on the wire, masked in extension UI), plus a separate local-only `scopeSecret` for `PreToolUse` scope tokens. Extension runtime messages enforce strict extension-page sender verification. |
| **Session-only tab authority** | Explicit attachment only, persisted exclusively in `chrome.storage.session` (`TRUSTED_CONTEXTS`) so bindings clear automatically on browser restart and reused Chromium `tabId`s can never silently bind unrelated tabs. Unbound conversations fail closed. |
| **Multi-profile ownership** | Explicit attach in another Chrome profile sends `binding_revoked` to the previous profile; stale reconnect syncs cannot silently steal a scope back. |
| **DOM, URL & screenshot redaction** | Runs in Chrome's `ISOLATED` world; skips hidden DOM, scrubs tokens/JWTs/signatures from URLs, omits clickable refs for password/payment/OTP inputs, blocks interaction on sensitive fields, and applies fail-closed `OffscreenCanvas` masking over sensitive inputs and embedded frames (`iframe`/`embed`/`object`) in `bridge_screenshot`. |
| **Domain blocks & navigation lock** | Blocks `chrome://`, `file://`, extension pages, Chrome Web Store, and password-manager domains (`1password.com`, `bitwarden.com`, `lastpass.com`, `dashlane.com`, `keepassxc.org`, `passwords.google.com`) before and after navigation/history moves. Includes an optional **Same-origin lock** toggle in Settings. |
| **Prompt injection & runaway loops** | Wraps browser-derived MCP outputs in randomized nonce-delimited `[BEGIN UNTRUSTED BROWSER DATA ...]` frames, adds a one-click **Pause / Kill switch** in the side panel (`OFF` badge), and trips a **30 actions/min circuit breaker** (auto-pausing and detaching CDP) on runaway loops. |
| **Debugger transport** | `chrome.debugger` ("Trusted input" CDP mode) is **OFF** by default so Chrome's yellow debugging banner never appears unless you opt in. |

**A note on untrusted pages:** Even with `v0.2.0`'s nonce-delimited untrusted-data framing, password-manager blocklist, sensitive-field refusal, redacted screenshots, Pause switch, circuit breaker, and optional same-origin lock, prompt-injection defense is always defense-in-depth rather than an absolute guarantee. `agy-connector` is built primarily for trusted local and self-hosted workbenches (like `scid-web`, local dev servers, and internal dashboards) — keep the same-origin lock handy and be selective before attaching arbitrary third-party tabs.

---

## Installing From GitHub (No Chrome Web Store Required)

I'm not planning to publish `agy-connector` to the Chrome Web Store right away, so for now you install both the native `agy` plugin and the unpacked Chrome extension directly from the GitHub repository: **[`github.com/aacero/agy-connector`](https://github.com/aacero/agy-connector)** (Linux and macOS, Python 3.10+ stdlib only — no `pip` or virtual environment needed).

### 1. Clone the repo and install the `agy` plugin

```bash
git clone https://github.com/aacero/agy-connector.git ~/Projects/agy-connector
cd ~/Projects/agy-connector

# Install the native agy plugin and start the local broker
./scripts/install.sh
# (Or pass --link to symlink ~/.gemini/config/plugins/agy-connector for live edits)
```

The installer copies (or symlinks) `agy-plugin/` into `~/.gemini/config/plugins/agy-connector`, validates it with `agy plugin validate --strict`, drops the `agy-connector` helper CLI into `~/.local/bin/`, starts the detached loopback broker on `ws://127.0.0.1:8769`, and prints your private pairing code.

### 2. Load the unpacked extension in Chrome

1. Open `chrome://extensions` in Chrome (or Chromium) and toggle **Developer mode** on in the top-right corner.
2. Click **Load unpacked** and select `~/Projects/agy-connector/extension`.
3. Pin **Agy Connector** to the toolbar if you like, then click its icon (or press `Ctrl+Shift+A` / `Cmd+Shift+A`) to open the side panel.
4. Click **⚙** (Settings), paste the pairing code printed by `./scripts/install.sh` (you can always reprint it later with `agy-connector pairing-code`), and click **Save & Pair**.
5. Start or restart `agy` in your terminal so it loads the new plugin, pick that conversation in the Chrome side panel, and click **Attach current**.

To update later, run `git pull` in `~/Projects/agy-connector`, re-run `./scripts/install.sh` (to restart the broker if needed), and click the reload icon on **Agy Connector** in `chrome://extensions`.

### Automated Verification (Including Headless Chromium E2E)

The repository includes a zero-dependency test gate covering the WebSocket transport, HMAC scope tokens, `PreToolUse` hook, SQLite session reader, broker routing/ownership transfer, installer script, extension unit tests, strict `agy plugin validate`, and a live headless Chromium E2E test that loads the real unpacked MV3 extension and exercises real DOM actions and PNG screenshots end to end:

```bash
python3 tests/run_all.py           # Fast unit, integration, installer & plugin validation (~1.7s)
python3 tests/run_all.py --e2e     # Full suite including live headless Chromium E2E
```

---

## Credits & Acknowledgments

- **[Corsen AI / Hermes Connector](https://github.com/CorsenAI/hermes-connector)** (MIT License, v0.2.4–v0.2.6) — **huge credit goes to Corsen AI**, whose architecture and browser security engineering make `agy-connector` possible. Specifically, `agy-connector` directly ports and adapts their Chrome MV3 extension core (`page-actions.js`, `cdp.js`, `bindings.js`, and `background.js`), their multiplexed loopback broker protocol, role-bound mutual HMAC challenge/response, cross-browser `binding_revoked` ownership transfer, companion session query pattern, and the 17 `bridge_*` tool shapes. What's newly written in `agy-connector` is the `agy`-native layer: the `PreToolUse` single-use HMAC scope-token bridge, pure-stdlib MCP JSON-RPC 2.0 server with native PNG image returns, pure-stdlib RFC 6455 WebSocket transport and broker/client rewrites, read-only `agy` SQLite session discovery, companion-only side panel UI, and zero-dependency headless Chromium E2E test suite.
- **[scidCommunity](https://github.com/whelanh/scidCommunity)** — for being the real-world, stateful browser workbench (`scid-web`) that motivated porting this to `agy` CLI and served as its very first test target.

---

## Changelog

- **2026-12-19:** Updated for [`v0.2.0`](https://github.com/aacero/agy-connector/releases/tag/v0.2.0) security hardening: session-only tab bindings (`chrome.storage.session`), fail-closed `OffscreenCanvas` screenshot redaction, password-manager domain blocklist, sensitive-field action refusal, one-click Pause/Kill switch + 30 actions/min circuit breaker, optional same-origin navigation lock, nonce-delimited untrusted-content framing, dedicated local-only `scopeSecret` key separation, strict extension sender validation, and broker auth rate limiting.
- **2026-12-18:** Initial publication introducing [`agy-connector`](https://github.com/aacero/agy-connector) (`v0.1.0`) and interactive `scid-web` testing from `agy` CLI; expanded with `agy` CLI vs. IDE browser framing, the 17-tool summary, `--sandbox` threat-model boundaries, SQLite schema coupling note, untrusted-tab caveat, and explicit upstream attribution to Corsen AI's Hermes Connector.
