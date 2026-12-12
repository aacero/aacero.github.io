---
title: "Your Own Private Chess Cloud: scid-web + Tailscale"
description: "How pairing scidCommunity's new native scid-web interface with Tailscale Serve turns a 13.5M-game SCID database and desktop Stockfish 19 into a private chess workbench on any device."
pubDate: 2026-12-12
tags: ["chess", "scid", "scid-web", "tailscale", "selfhosted"]
series: "Self-Hosted Chess Workbench"
seriesOrder: 1
repoUrl: "https://github.com/aacero/chess-workbench"
draft: false
---

If you study chess seriously on Linux (or macOS/Windows without buying into ChessBase), **SCID** has been the gold standard for years. On a local NVMe drive, it tears through a 13.5-million-game database like [LumbrasGigaBase](https://lumbrasgigabase.com/), computes opening trees in milliseconds, probes local Syzygy endgame tablebases, and feeds positions straight into native multi-threaded Stockfish.

The catch is obvious the second you step away from your desk.

Pick up a tablet on the couch, travel with a thin laptop, or want to check an opening line from your phone, and your local `.si5` databases might as well be on another planet. You end up choosing between paid cloud subscriptions, browser-based WebAssembly engines that drain your battery at a fraction of desktop NPS, or copying multi-gigabyte databases around by hand.

That itch is why I built **`scid-web`** — a native C++20 HTTP/SSE backend and React/Chessground web workbench compiled directly on top of SCID's database engine — and contributed it to **[scidCommunity](https://github.com/whelanh/scidCommunity)** (now shipping out of the box in **v5.1.4.89**; see [Hugh Whelan's release announcement](https://github.com/whelanh/scidCommunity/discussions/673)).

Running `scid-web` on `localhost` via **Windows ▸ Web Interface** is already a nice way to browse your databases in a modern browser. **But the real unlock shows up when you pair `scid-web` with [Tailscale](https://tailscale.com/).**

---

## What `scid-web` + Tailscale Actually Gives You

With a single always-on desktop or mini-PC at home running `scid-web` behind `tailscale serve`, every laptop, tablet, and phone on your tailnet gets a private, zero-cloud chess workbench over trusted HTTPS:

- **Multi-million-game reference databases anywhere:** Open a 13.5M-game OTB database (`LumbrasGigaBase_OTB`), run header/position/material searches, and browse opening trees with win/draw/loss bars and top games from a tablet without storing a single megabyte locally.
- **Native desktop Stockfish, not browser WASM:** Engine analysis runs on your home machine's real Stockfish 19 binary (with full multi-threading, gigabyte hash tables, and local 3–4–5 piece Syzygy tablebases) and streams MultiPV lines and arrows to your browser over Server-Sent Events (SSE).
- **Zero cloud uploads, zero port forwarding:** `scid-web` never binds to a public interface. It listens strictly on `127.0.0.1:8780`, and Tailscale handles private TLS certificates and tailnet authentication.
- **No subscription, no proprietary lock-in:** Your games stay in standard open SCID5 (`.si5`/`.sg5`/`.sn5`) and PGN files on hardware you own.

<figure class="wide-figure">
  <a href="/blog/images/scid-web-workbench.png" target="_blank" rel="noopener">
    <img
      src="/blog/images/scid-web-workbench.png"
      alt="scid-web running in dark mode against the 13.5M-game LumbrasGigaBase_OTB database, showing the Sicilian Najdorf with Carlsen vs Grischuk loaded, live Stockfish 19 MultiPV analysis, Opening Tree with win/draw/loss bars, and position-filtered master games"
      width="1640"
      height="940"
      loading="lazy"
    />
  </a>
  <figcaption>
    <code>scid-web</code> browsing the 13.5M-game <code>LumbrasGigaBase_OTB</code> database (read-only) with live 3-PV Stockfish 19 analysis, Opening Tree stats (427k Sicilian Najdorf games), and position-filtered GM games. Click to view full size.
  </figcaption>
</figure>

---

## The Architecture (and Why Dropbox + `.si5` Is a Trap)

Before getting to the commands, there's one architectural choice worth getting right from day one: **never put live SCID databases inside Dropbox, Google Drive, or two-way Syncthing.**

A SCID5 database isn't a single file — it's a tightly coupled trio (`.si5` index, `.sg5` game data, `.sn5` namebase), and SCID caches the index and namebase in memory while a database is open. If two machines write to it, or a cloud sync client uploads one file mid-save, you can end up with a mismatched index and corrupted games.

Instead, I use a **single-writer + read-only mirror** model:

```mermaid
flowchart TD
    Workstation["Desktop Workstation (Sole Writer)\nscidCommunity / SCID · ~/chess/scid/databases/"]
    Server["Always-On Home Server\nscid-web --read-only · LumbrasGigaBase (13.5M)\nStockfish 19 + 3-4-5 Syzygy"]
    Devices["Laptop / Tablet / Phone\nBrowser via HTTPS"]
    Backup["Off-Site Backup Host\n(Daily rsync)"]

    Workstation -->|"one-way rsync\n(excluding *.lock)"| Server
    Workstation -->|"safe backup\n(skips if SCID open)"| Backup
    Server -->|"tailscale serve\n--https=8780"| Devices
```

- **Workstation (sole writer):** All personal databases (`otb_master`, `online_blitz`, `online_rapid`, `online_classical`, `my_blunders`, `repertoire_white`, `repertoire_black`) are edited and rebuilt here.
- **Always-on Tailscale host (`--read-only`):** Runs `scid-web --read-only` 24/7. It holds the huge static reference databases (`LumbrasGigaBase_OTB`, ~4.2 GiB) and Syzygy tablebases (~940 MiB), plus a one-way `rsync` mirror of the personal `.si5` files and Polyglot opening books.
- **No lock fights:** Because the remote server is strictly read-only and personal edits only happen on the workstation, you never have to worry about diverged databases or `.si5.lock` collisions.

*(If you also want to edit games directly in `scid-web` on your workstation, just launch it locally on demand without `--read-only` — `scidCommunity`'s advisory `<db>.si5.lock` protects against accidental simultaneous local writers.)*

---

## Step-by-Step Setup on the Home Server

All of the templates and sync scripts below live in the companion repository: **[aacero/chess-workbench](https://github.com/aacero/chess-workbench)**.

### 1. Lay Out Your Data Directory

On your always-on host, organize the read-only data folder cleanly (for example, `~/scid-web/data/`):

```text
~/scid-web/
├── engines.json
└── data/
    ├── databases/      # mirrored one-way from your workstation
    ├── reference/      # LumbrasGigaBase_OTB.{si5,sg5,sn5}, etc.
    ├── books/          # Polyglot .bin opening books
    └── tablebases/
        └── 3-4-5/      # 3-4-5 piece Syzygy .rtbw / .rtbz files
```

### 2. Configure Native Stockfish + Syzygy (`engines.json`)

Point `scid-web` at your server's native Stockfish binary and tablebase directory (`deploy/tailscale/engines.json.example`):

```json
{
  "engines": [
    {
      "id": "stockfish",
      "name": "Stockfish 19",
      "command": "/usr/bin/stockfish",
      "args": [],
      "options": {
        "Threads": "6",
        "Hash": "1024",
        "SyzygyPath": "/home/youruser/scid-web/data/tablebases/3-4-5"
      }
    }
  ]
}
```

### 3. Run `scid-web` as a `systemd --user` Service

Save `~/.config/systemd/user/scid-web.service` (replacing `mybox.your-tailnet.ts.net` with your machine's Tailscale MagicDNS name):

```ini
[Unit]
Description=scid-web read-only server (for Tailscale Serve)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=%h/.local/bin/scid-web \
  --read-only \
  --host 127.0.0.1 \
  --port 8780 \
  --db-dir %h/scid-web/data \
  --book-dir %h/scid-web/data/books \
  --engines-config %h/scid-web/engines.json \
  --allowed-host mybox.your-tailnet.ts.net:8780 \
  --allowed-origin https://mybox.your-tailnet.ts.net:8780 \
  --autoload reference/LumbrasGigaBase_OTB,databases/otb_master,databases/online_blitz,databases/online_rapid,databases/online_classical,databases/my_blunders,databases/repertoire_white,databases/repertoire_black
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
```

Enable it and allow it to stay running after logout:

```bash
systemctl --user daemon-reload
systemctl --user enable --now scid-web.service
loginctl enable-linger "$USER"
```

### 4. Expose It Privately Over Tailscale HTTPS

One command puts trusted HTTPS in front of your loopback-bound server — visible **only** to devices signed into your tailnet:

```bash
tailscale serve --bg --https=8780 http://127.0.0.1:8780
tailscale serve status
```

Open `https://mybox.your-tailnet.ts.net:8780/` from your tablet, phone, or travel laptop. That's it — your 13.5M-game reference database, personal games, Polyglot books, and native Stockfish 19 are live.

### A Quick Note on the Security Model

Even inside a private tailnet, `scid-web` defends against browser-side attacks (like a malicious webpage in another tab trying to hit your server via CSRF or DNS rebinding):

- **Loopback bind by default** (`127.0.0.1`).
- **Strict `Host` allowlisting:** Only loopback and explicitly passed `--allowed-host` values are accepted.
- **`Origin` / `Sec-Fetch-Site` enforcement:** Cross-origin browser requests are rejected unless matched by `--allowed-origin`.
- **Per-session 256-bit `X-Scid-Token`:** Injected into the served `index.html` and required on every `/api/v1/*` call.

---

## One-Way Sync From Your Workstation

Whenever you add new games, update your repertoire, or refresh blunder drills on your desktop, a small `rsync` wrapper ([`scripts/scid-sync-to-server`](https://github.com/aacero/chess-workbench/blob/main/scripts/scid-sync-to-server)) pushes changes to the server and restarts `scid-web.service` **only** if bytes actually changed:

```bash
changes_db="$(rsync -az --delete --itemize-changes --exclude '*.lock' \
  -e "ssh -o BatchMode=yes -o ConnectTimeout=10" \
  "$SCID_DIR/databases/" "${SYNC_HOST}:${REMOTE_DIR}/databases/")"

if [ -n "$changes_db" ]; then
  ssh -o BatchMode=yes "$SYNC_HOST" \
    "systemctl --user restart scid-web.service && systemctl --user is-active scid-web.service"
fi
```

Pair that with a daily off-site backup script ([`scripts/scid-backup`](https://github.com/aacero/chess-workbench/blob/main/scripts/scid-backup)) that checks `pgrep -x scid`, `scidCommunity`, and `scid-web` first so it never copies an open database mid-write, and excludes the multi-gigabyte re-downloadable reference databases and tablebases.

---

## Bonus: Borrowing Your Server's Stockfish Inside Desktop SCID

If your always-on home server has more CPU headroom than your laptop, you can also reuse its Stockfish binary directly inside desktop SCID / `scidCommunity`. Because UCI is just plain text over `stdin`/`stdout`, a two-line executable wrapper (`~/.local/bin/sf-remote-uci`) is all it takes:

```bash
#!/usr/bin/env bash
exec ssh -o BatchMode=yes -o ConnectTimeout=8 chess-server /usr/bin/stockfish
```

Point **Tools ▸ Analysis Engines ▸ New** at that script, set your `Threads`, `Hash`, and server-side `SyzygyPath` in UCI options, and desktop SCID treats your remote server's CPU as if it were local.

---

## What's Next in This Series

`scid-web` + Tailscale solves the "access my chess databases anywhere" problem, which sets up the rest of the pipeline:

- **Part 2 — Automated Online Game & Repertoire Sync:** Pulling Lichess, Chess.com, and FICS games into [Blunderbase](https://github.com/philphilphil/blunderbase) (with Stockfish 19 + Maia3-79M), then automatically exporting clean speed-split `.si5` databases and Chessbook repertoires into SCID on a weekly `systemd` timer.
- **Part 3 — Turning Your Own Blunders into Spoiler-Free Drills:** Extracting your worst win-probability drops into a deduplicated `my_blunders.si5` deck and practicing them with `scid-web`'s Quiz mode.
- **Part 4 — Paper to PGN Without Tears:** Digitizing handwritten OTB tournament scoresheets with Vision OCR, a `python-chess` beam-search legality repair solver, board-FEN reconciliation against Lichess Studies, and automatic USCF Ratings API header enrichment.

All scripts, systemd units, and Tailscale templates are available in **[aacero/chess-workbench](https://github.com/aacero/chess-workbench)**, and `scid-web` itself ships directly inside **[scidCommunity 5.1.4.89+](https://github.com/whelanh/scidCommunity/releases)**.

---

## Acknowledgments

None of this glue or UI work would exist without the decades of effort behind the tools and communities it rests on:

- **FICS (Free Internet Chess Server):** For pioneering free, open online chess long before modern chess platforms existed — and for keeping games accessible in plain PGN so decades of play aren't trapped behind a wall.
- **Lichess:** For setting the gold standard for free, open-source chess — from studies and public APIs to **Chessground**, the open-source board library that powers `scid-web` directly.
- **SCID & scidCommunity:** Shane Hudson for creating SCID, Fulvio Benini and the upstream maintainers for years of steady stewardship, and Hugh Whelan (`@whelanh`) and the `scidCommunity` contributors for welcoming `scid-web`, tightening it up, and shipping it across Windows, macOS, and Linux.
- **Stockfish:** To the Stockfish team and Fishtest community for building the strongest chess engine in the world and keeping it free, open-source, and blazingly fast on ordinary home hardware.
- **Maia Chess (CSSLab):** To the University of Toronto CSSLab team behind [Maia](https://www.maiachess.com/) / Maia3 for open human-like chess models that show what players at a given rating actually play, not just what a 3600-Elo engine prefers.
- **LumbrasGigaBase & Syzygy Tablebases:** To [LumbrasGigaBase](https://lumbrasgigabase.com/) for curating massive, clean, free SCID5 reference databases, and to Ronald de Man for the Syzygy endgame tablebases.
- **`python-chess` & Tailscale:** To Niklas Fiekas for [`python-chess`](https://python-chess.readthedocs.io/) (the backbone of almost every glue script and the OTB scoresheet solver in `chess-workbench`), and to [Tailscale](https://tailscale.com/) for making private tailnet HTTPS a one-line command.
- **Blunderbase:** To [`philphilphil`](https://github.com/philphilphil/blunderbase) for building a genuinely thoughtful self-hosted analysis, Maia3, and MCP workbench that ties modern engine/human-move grading into a personal archive.
- **Chess.com:** Even as a commercial platform, credit where it's due — their public game-archive API makes pulling your own games clean and painless, and their community (including daily Chess960 tournaments) is a big part of the archive feeding this pipeline.

---

## Changelog

- **2026-12-12:** Added a live screenshot of `scid-web` running against `LumbrasGigaBase_OTB` (13.5M games) with Opening Tree, position-filtered GM games, and live Stockfish 19 MultiPV analysis.
- **2026-12-12:** Switched the single-writer architecture diagram from horizontal (`LR`) to vertical (`TD`) for crisper readability.
- **2026-12-12:** Added Maia Chess (CSSLab), LumbrasGigaBase, Syzygy Tablebases, `python-chess`, and Tailscale to Acknowledgments.
- **2026-12-12:** Added the Stockfish team and Fishtest community to Acknowledgments.
- **2026-12-12:** Initial publication for `scidCommunity 5.1.4.89` (`scid-web` + Tailscale Serve single-writer setup).

