---
title: "Driving Real Chrome Tabs From agy CLI: Building agy-connector for Stateful scid-web Testing"
description: "How agy-connector pairs a local-first Chrome MV3 extension with a native agy CLI plugin (MCP + PreToolUse HMAC scoping) so terminal agents can inspect and test live signed-in tabs like scid-web without throwaway headless browsers."
pubDate: 2026-12-18
tags: ["agy", "chrome-extension", "mcp", "scid-web", "local-first", "testing"]
repoUrl: "https://github.com/aacero/agy-connector"
draft: false
---

While building features for [`scid-web`](/blog/private-chess-cloud-scid-web-tailscale/) inside `scidCommunity` — from [spoiler-free Quiz mode](/blog/turning-your-blunders-into-daily-drills/) and dockable engine panes to keyboard shortcuts like the random-game die button (`r`) — I kept running into the same friction during interactive testing.

Unit scripts catch pure logic bugs, and headless Playwright suites are great for CI, but when you're actively iterating in a terminal with **`agy` CLI**, you want the agent to look at *the actual `scid-web` tab you already have open*: the one already connected to your real local or Tailscale SCID database, with your dock layout, open drill deck, and browser session intact.

Standard browser automation tools pull in the wrong direction on both ends:

- **Throwaway headless profiles** start cold every run, losing your open database, layout state, and signed-in sessions.
- **Unscoped browser bridges** guess "whichever tab is currently focused," which is a recipe for an agent clicking around in the wrong window when you have two or three `agy` terminals running in parallel.

I had been watching **[Hermes Connector](https://github.com/CorsenAI/hermes-connector)** by Corsen AI solve this cleanly for Hermes Agent: a local-first Chrome extension and authenticated loopback broker where you explicitly attach specific Chrome tabs to a specific agent session. I wanted that exact workflow for **`agy` CLI**, so I built **[`agy-connector`](https://github.com/aacero/agy-connector)**.

---

## Architecture at a Glance

```mermaid
flowchart TD
    Term["agy CLI Terminal Conversation\n(conversationId = UUID)"]
    Hook["PreToolUse Hook (hooks/scope_bind.py)\nMints single-use HMAC _agy_scope token\nbound to (conversationId, toolName)"]
    MCP["MCP Stdio Server (mcp_server.py)\nVerifies HMAC + replay protection\n17 bridge_* tools + native MCP images"]
    Broker["Multiplexed Loopback Broker\n127.0.0.1:8769 (pure Python stdlib)\nMutual HMAC auth + exact scope routing"]
    DB["conversation_summaries.db\n(read-only SQLite discovery)"]
    Ext["Chrome MV3 Extension\nCompanion Side Panel + Isolated-World Actions\n+ Opt-In CDP Trusted Input"]
    Tab["Explicitly Attached Chrome Tab\n(e.g. live scid-web workbench)"]

    Term --> Hook
    Hook -->|"overwrite _agy_scope"| MCP
    MCP <-->|"ws://127.0.0.1:8769\nrole=agent"| Broker
    DB -.->|"title, status, workspace basename"| Broker
    Broker <-->|"ws://127.0.0.1:8769\nrole=browser"| Ext
    Ext -->|"scoped actions only"| Tab
```

The whole companion side — RFC 6455 WebSocket server/client, MCP JSON-RPC 2.0 stdio server, SQLite conversation discovery, and `PreToolUse` hook — is **pure Python 3.10+ stdlib** with zero `pip` packages or virtual environments to break. The Chrome extension is plain Manifest V3 ES modules with no build step required.

---

## The Hard Part: Exact `conversationId` Isolation Over MCP

Porting the idea from Hermes Agent to `agy` CLI surfaced one interesting design problem right away.

Hermes's Python plugin API passes `session_id` directly into every tool handler call. In **`agy` CLI**, tools are exposed via **MCP**, and a single MCP server process can outlive one conversation (through `/resume`, subagents, or a shared `agy server`). Worse, you obviously cannot just add a `conversation_id` tool argument and ask the model to fill it in — a hallucinated or spoofed ID would break per-conversation isolation.

`agy`'s native plugin bundle (`plugin.json` + `mcp_config.json` + `hooks.json`) gives a clean cryptographic solution:

1. **Intercept at `PreToolUse`:** `hooks.json` registers a fast `PreToolUse` command hook (`hooks/scope_bind.py`) matching `call_mcp_tool|mcp_agy-connector_.*`. Right before any `agy-connector` tool executes (whether loaded eagerly or via lazy `call_mcp_tool`), `agy` passes the authoritative `conversationId` to the hook on `stdin`.
2. **Mint a single-use HMAC scope token:** Using the local `0600` pairing secret stored in `~/.gemini/agy-connector/credentials.json`, the hook computes:
   ```text
   <conversationId>.<timestamp>.<nonce>.HMAC-SHA256(secret, "scope:<conversationId>:<toolName>:<ts>:<nonce>")
   ```
   and injects it into the tool arguments via `PreToolUse`'s `overwrite` field (overwriting anything the model might have supplied).
3. **Verify and fail closed in the MCP server:** `mcp_server.py` checks the HMAC signature, timestamp window, exact tool name binding, and a bounded single-use nonce table before stripping `_agy_scope` and forwarding the action to the broker. Missing, forged, expired, or replayed tokens fail closed immediately.

Two nice bonuses fall out of using MCP instead of shelling out through `run_command`:

- **Works with `agy --sandbox`:** browser actions route over MCP stdio without punching holes in the terminal sandbox.
- **Native vision on screenshots:** `bridge_screenshot` unpacks the PNG from Chrome and returns a native MCP `image` content block alongside JSON metadata, so `agy` can visually inspect layout issues, board orientation, or broken popovers directly.

---

## First Real Use Case: Interactive Testing in `scidCommunity` (`scid-web`)

My immediate motivation for building `agy-connector` was automating interactive UI verification in **`~/src/scidCommunity`** while working on `scid-web`.

Here is what the workflow looks like in practice:

1. Start your local `scid-web` server (or open your live Tailscale `scid-web` tab) in your normal Chrome profile with your real database loaded (`my_blunders.si5`, reference DB, Stockfish pane, etc.).
2. Open the **Agy Connector** side panel in Chrome (`Ctrl+Shift+A` / `Cmd+Shift+A`). The panel queries `~/.gemini/antigravity-cli/conversation_summaries.db` read-only over the paired loopback socket and lists your `agy` conversations with their workspace folder tag (`[scidCommunity]`) and live running dot.
3. Select the active `scidCommunity` conversation and click **Attach current**.
4. Back in the terminal, ask `agy` to exercise the UI directly. In the walkthrough below, `agy` drives an 8-step end-to-end check on a live `scid-web` tab: switching layouts, playing `1. e4` from the 13.5M-game Opening Tree, importing a Sicilian Najdorf PGN and filtering 13.5M games down to 427k, opening Kasparov vs. Anand (2021) at `16. Bxg6`, running native Stockfish 19 3PV analysis, then switching to `my_blunders`, toggling spoiler-free Quiz mode, pressing `r` for a random drill, requesting a Hint arrow, and revealing the Blunderbase Stockfish + Maia3 commentary:

![Agy Connector driving a live scid-web Chrome tab from agy CLI — synced MCP tool calls on the left, attached browser viewport on the right](/blog/images/agy-connector-scid-web.gif)

Because every binding is scoped to a single `(profileId, conversationId)`, I can keep another `agy` terminal open in a completely different repo — either attached to a different Chrome tab or with no tab attached at all — and neither conversation can ever see or touch the other's browser tabs.

---

## Security Boundaries (Inherited From Hermes Connector v0.2.6)

Giving a terminal agent control over a signed-in Chrome profile only feels comfortable when the boundaries are explicit and fail-closed:

| Boundary | Enforcement |
| --- | --- |
| **Network exposure** | Loopback-only (`127.0.0.1:8769`); non-loopback hosts and web `Origin` headers are rejected at HTTP upgrade (`403`). |
| **Authentication** | Role-bound mutual HMAC-SHA256 (`browser` vs. `agent`); pairing secret stays in `~/.gemini/agy-connector/credentials.json` (`0600`) and never travels on the wire. |
| **Tab authority** | Explicit attachment only. Unbound conversations fail closed — never falling back to whichever tab was last focused. |
| **Multi-profile ownership** | Explicit attach in another Chrome profile sends `binding_revoked` to the previous profile; stale reconnect syncs cannot silently steal a scope back. |
| **Page redaction** | Runs in Chrome's `ISOLATED` world; skips hidden DOM (`display:none`, `opacity:0`, `aria-hidden`), redacts password/card/OTP inputs, and scrubs tokens/JWTs/signatures from URLs. |
| **Debugger transport** | `chrome.debugger` ("Trusted input" CDP mode) is **OFF** by default so Chrome's yellow debugging banner never appears unless you opt in. |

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

## Acknowledgments

- **[Corsen AI / Hermes Connector](https://github.com/CorsenAI/hermes-connector)** (MIT License) — `agy-connector` directly builds on the multiplexed loopback broker architecture, mutual HMAC protocol, companion session service, and Manifest V3 extension security hardening developed for Hermes Connector (through v0.2.6).
- **[scidCommunity](https://github.com/whelanh/scidCommunity)** — for being the real-world, stateful browser workbench (`scid-web`) that motivated building this and served as its very first test target.

---

## Changelog

- **2026-12-18:** Initial publication introducing [`agy-connector`](https://github.com/aacero/agy-connector) (`v0.1.0`) and interactive `scid-web` testing from `agy` CLI.
