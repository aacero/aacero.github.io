---
title: "Monitoring a Heterogeneous Local LLM Fleet: Building STRATA Across Terminal and Foldable Android"
description: "How strata-tui, two tiny stdlib-only companions (strata-gpu-agent and strata-job-proxy), and the native Jetpack Compose strata-android app monitor Strata, llama.cpp, vLLM/SGLang, and Ollama fleets over Tailnet HTTPS."
pubDate: 2026-12-26
tags: ["llm", "homelab", "android", "kotlin", "python", "tailscale", "amd-strix-halo"]
repoUrl: "https://github.com/aacero/strata-android"
draft: false
---

Once you run more than one local inference box at home, monitoring stops being a `watch nvidia-smi` problem.

A single evening might have a **Strata** server on an AMD Strix Halo APU, a **`llama-server` (`llama.cpp`)** box with speculative decoding, an **Ollama** instance for quick experiments, and maybe a **vLLM / SGLang** node or an Intel iGPU host on the side. Every engine exposes different telemetry endpoints, uses different terminology for slots and caches, and tells you very little about the *hardware* underneath — especially on unified-memory AMD APUs where naive tools show a 512 MiB–1 GiB UMA carveout instead of the real GTT pool.

I started building **[`strata-tui`](https://github.com/aacero/strata-tui)** as a dense, `btop`-style terminal dashboard for the [Strata](https://github.com/Niko1221/Strata) engine. Over the past couple of weeks, it grew into a four-piece local-first monitoring stack — **STRATA** (**S**erver **T**elemetry, **R**untime & **A**I **T**hroughput **A**nalyzer) — covering the terminal, remote GPU/host hardware, per-job client attribution, and a native tablet- and foldable-first Android companion (**[`strata-android`](https://github.com/aacero/strata-android)**).

---

## Live Demo: Terminal & Foldable Android

Both apps ship with a built-in simulated 4-node fleet (**Strata**, `llama.cpp`, and an idle RTX workstation) so you can try the full UI with zero inference servers running.

In the terminal:

```bash
uvx --from git+https://github.com/aacero/strata-tui.git strata-tui --demo
```

![strata-tui animated demo showing Fleet Overview and single-node deep dives](/blog/images/strata-tui-demo.gif)

And on a Samsung Galaxy Z Fold8 (unfolded, `2448×1848`), **`strata-android`** switches automatically from scrollable phone cards to a multi-column Fleet table and 2×2 Node Detail grid:

| Fleet Overview (`>= 600dp` unfolded) | Node Detail (`llama.cpp` + `gpu-agent`) |
| --- | --- |
| ![strata-android Fleet Overview on Galaxy Z Fold8](/blog/images/strata-android-fleet.png) | ![strata-android llama-box Node Detail on Galaxy Z Fold8](/blog/images/strata-android-node.png) |

---

## Architecture at a Glance

Everything stays on your LAN or Tailnet — no cloud backend, no time-series database to babysit, and no analytics SDKs.

```mermaid
flowchart TD
    subgraph Host["Inference Host (Linux / macOS)"]
        Proxy["strata-job-proxy\n(optional, stdlib-only)\n/_strata/jobs"]
        Engine["Strata / llama.cpp\nvLLM / SGLang / Ollama"]
        Agent["strata-gpu-agent\n(optional, stdlib-only)\n/gpu + /host"]
        Serve["tailscale serve\n(HTTPS MagicDNS certs)"]
        Proxy --> Engine
        Proxy --> Serve
        Engine --> Serve
        Agent --> Serve
    end

    TUI["strata-tui\n(Python Textual/Rich TUI\nhttp:// or https://)"]
    Android["strata-android\n(Kotlin + Jetpack Compose\nHTTPS-only + Keystore)"]
    Widget["Glance Widget &\nWorkManager Alerts"]

    Serve -->|"Tailnet / LAN"| TUI
    Serve -->|"Tailnet HTTPS"| Android
    Android --> Widget
```

The two optional server-side helpers (`strata-gpu-agent` and `strata-job-proxy`) are both **zero-dependency Python stdlib** HTTP services with ready-to-use `systemd --user` units, so they drop onto headless inference boxes without pulling in a Python environment.

---

## 1. `strata-tui`: One Terminal Screen Across Four Engines

`strata-tui` auto-detects each server's backend (`backend = "auto"`), polls the whole fleet concurrently, and gives you instant keyboard switching (`0`/`f` for Fleet Overview, `1`–`9` for single-node drilldowns, `Space` to pause, `r` to refresh, `e` for activity events, `t` to toggle the live tail):

| Backend | Endpoints Used | What You Get |
| --- | --- | --- |
| **Strata** | `/metrics`, `/status`, `/v1/status`, `/v1/telemetry` | Live thinking/answering tail, `dflash2` draft acceptance, Conv KV cache, MoE expert cache, 60-sample seeded sparklines, host hardware |
| **`llama.cpp` (`llama-server`)** | `/props`, `/slots`, `/v1/models`, optional `/metrics` | Active `/slots` table & context %, client-side `tok/s` deltas, completed request tracking, prompt cache reuse, Prometheus counters & spec decode |
| **vLLM / SGLang** | `/metrics` (Prometheus), `/v1/models` | Running/waiting counts, KV cache usage %, prefix cache hit %, live prefill/decode `tok/s` deltas |
| **Ollama** | `/api/ps`, `/api/version`, `/api/tags` | Loaded models, quantization/context, VRAM vs. RAM residency split |

Static metadata endpoints (`/props`, `/v1/models`, `/api/tags`) are cached for 60 seconds and refreshed on reconnect to keep polling light over metered links. And both `strata-tui` and `strata-android` share the exact same `servers.toml` schema:

```toml
interval = 1.0

[[servers]]
name = "strix-01"
url = "https://strix-01.tailnet.ts.net:8441"
backend = "auto" # auto | strata | llamacpp | vllm | ollama
gpu_agent = "https://strix-01.tailnet.ts.net:8449"

[[servers]]
name = "llama-box"
url = "https://llama-box.tailnet.ts.net:8441"
backend = "llamacpp"
gpu_agent = "https://llama-box.tailnet.ts.net:8449"
# jobs_url = "https://llama-box.tailnet.ts.net:8444" # optional if proxy isn't in front of url
```

*(For SSH checks or scripts, `strata-tui --once` prints a compact single-node panel or Fleet summary table and exits.)*

---

## 2. The Two Zero-Dependency Helpers

### `strata-gpu-agent` (Unified Memory & Non-Strata Hosts)

When you run `llama-server`, `vLLM`, or `Ollama`, the engine API won't tell you host CPU/RAM/disk pressure or your GPU clock and temperature. And on AMD Strix Halo APUs (Ryzen AI MAX+ 395 / Radeon 8060S), Linux exposes the real unified GPU pool via `/sys/class/drm/card*/device/mem_info_gtt_*` and `hwmon/freq1_input`.

Running `strata-gpu-agent` exposes read-only `GET /health`, `GET /gpu`, and `GET /host` endpoints with optional Bearer auth across:

- **AMD Strix Halo / AMDGPU** (`sysfs` GTT pool, SCLK, temp, busy %, power)
- **Intel iGPU (`i915` / `Xe`)** (added in `v0.4.0`: RC6-based `gpu_busy_pct`, core temp, frequency, and optional RAPL package `power_w`)
- **NVIDIA** (`nvidia-smi`)
- **macOS / Apple Silicon** and generic host CPU, RAM, and disk I/O

```bash
PYTHONPATH=src python3 -m strata_tui.agent --host 0.0.0.0 --port 8089
```

### `strata-job-proxy` (Who Hit Which Model?)

Inference servers rarely keep good per-client attribution once multiple laptops, coding agents, and scripts share a fleet. Added in **`strata-tui v0.4.0`**, `strata-job-proxy` sits transparently in front of `llama-server`, `gufo`, `Ollama`, `vLLM`, or `Strata` with full SSE/chunked streaming pass-through and exposes active and recent jobs at `GET /_strata/jobs` (alias `/v1/jobs`).

For every request it tracks client IP, Tailscale hostname resolution (`tailscale status --json` with optional `--rdns`), `Tailscale-User-Login`, `User-Agent`, model, streaming flag, HTTP status, TTFT (first byte), duration, finish reason, token counts, decode `tok/s`, and bytes in/out.

**Privacy-first by default:** Prompt previews (`--capture-prompts`) are **off** unless you explicitly opt in; when enabled, the proxy records only a whitespace-collapsed truncated snippet (`--max-prompt-chars`, default `240`) from OpenAI chat/multimodal, completion, and Responses API payloads. Both `strata-tui` and `strata-android` auto-detect `/_strata/jobs` (with a 60-second backoff on non-proxied backends) or poll an explicit `jobs_url`.

---

## 3. `strata-android`: Native Foldable-First Companion

SSHing into a desktop just to check whether a long batch job is still decoding gets old fast, so I built **`strata-android`** in native **Kotlin + Jetpack Compose** (Material 3, `minSdk = 26`, Android 8.0+).

| Expanded Modal Chart (`cur`/`avg`/`peak`/`min`) | Per-Job Proxy Requests (`strata-job-proxy`) |
| --- | --- |
| ![strata-android expanded decode throughput chart](/blog/images/strata-android-chart.png) | ![strata-android proxy requests table with client attribution](/blog/images/strata-android-requests.png) |

A few design choices that made it genuinely pleasant to live with:

- **Adaptive large-screen layout:** Uses the `>= 600dp` breakpoint so unfolded foldables and tablets get the dense Fleet table, 3-column KPI row, and 2×2 / 3-column Node Detail grid, while phones and folded cover screens get clean scrollable cards.
- **Tap-to-expand charts:** Aggregate Fleet Decode sparkline plus 5 per-node sparklines open a modal chart with gridlines, sample count, and `cur`/`avg`/`peak`/`min` stats.
- **Glance home-screen widget:** Resizable `#0D1117` fleet card showing online count, decode `tok/s`, peak GPU temp, total power, top nodes, and tap-to-refresh.
- **Transition-only alerts:** Optional `WorkManager` periodic checks (`15m`/`30m`/`60m`) fire notifications only on real state transitions (offline, recovery, overheat, cooldown hysteresis).
- **TOML parity & battery care:** Imports and exports `strata-tui`'s `servers.toml` directly (desktop token env/file keys are ignored on import and omitted on export). Foreground polling pauses automatically when backgrounded via `repeatOnLifecycle(STARTED)`.

---

## Security Model: HTTPS-Only Over Tailnet

Unlike the terminal app (which allows plain `http://` on a trusted LAN), **`strata-android` enforces HTTPS-only** (`usesCleartextTraffic="false"`, system CAs only). With Tailscale **MagicDNS** and **HTTPS Certificates** enabled, exposing each service takes one `tailscale serve` command per port on the host — keeping `:443` free for other web UIs:

| Local Service | Command on Monitored Host | HTTPS URL |
| --- | --- | --- |
| Primary inference (`:8081`) | `tailscale serve --bg --https=8441 http://127.0.0.1:8081` | `https://<host>.<tailnet>.ts.net:8441` |
| Ollama (`:11434`) | `tailscale serve --bg --https=8434 http://127.0.0.1:11434` | `https://<host>.<tailnet>.ts.net:8434` |
| `strata-job-proxy` (`:8080`) | `tailscale serve --bg --https=8444 http://127.0.0.1:8080` | `https://<host>.<tailnet>.ts.net:8444` |
| `strata-gpu-agent` (`:8089`) | `tailscale serve --bg --https=8449 http://127.0.0.1:8089` | `https://<host>.<tailnet>.ts.net:8449` |

On the Android side:
- Only three permissions are requested: `INTERNET`, `ACCESS_NETWORK_STATE`, and `POST_NOTIFICATIONS`.
- Optional Bearer tokens for inference servers, `gpu-agent`, and `strata-job-proxy` are encrypted in **Android Keystore (`AES/GCM/NoPadding`)**.
- `allowBackup="false"` plus explicit `data_extraction_rules.xml` exclusions keep configs and tokens off cloud backups and device-transfer flows.
- Zero ads, analytics, crash reporting, or third-party tracking SDKs.

---

## Try It Yourself

Both repositories are MIT-licensed with signed releases and simulated Demo modes so you can kick the tires in under a minute:

- **Terminal (`strata-tui` v0.4.0):** [`github.com/aacero/strata-tui`](https://github.com/aacero/strata-tui) — install with `uv tool install git+https://github.com/aacero/strata-tui.git` or try `uvx --from git+https://github.com/aacero/strata-tui.git strata-tui --demo`.
- **Android (`strata-android` v0.2.1):** [`github.com/aacero/strata-android`](https://github.com/aacero/strata-android) — grab the latest signed APK (plus `.sha256` checksum) from [GitHub Releases](https://github.com/aacero/strata-android/releases/latest) or add it directly in **[Obtainium](https://github.com/ImranR98/Obtainium)** using the README badge.

*(Spotting the small polish win in `v0.2.1`: while capturing the Fold8 screenshots for this post, I noticed the `llama-box` Node Detail status pill printed `⚡ GENERATING · GENERATING` when `state` and `phase` matched — fixed in `v0.2.1` right before cutting the release.)*
