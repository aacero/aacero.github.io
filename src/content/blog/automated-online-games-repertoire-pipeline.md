---
title: "Automating Your Chess Archive: Lichess, Chess.com, and FICS → Blunderbase → SCID"
description: "How to use Blunderbase as a self-hosted ingestion and Stockfish/Maia3 grading hub, then automatically export clean speed-split databases and Chessbook repertoires into SCID and scid-web."
pubDate: 2026-12-14
tags: ["chess", "blunderbase", "scid", "maia", "selfhosted", "systemd"]
series: "Self-Hosted Chess Workbench"
seriesOrder: 2
repoUrl: "https://github.com/aacero/chess-workbench"
draft: false
---

In [Part 1](/blog/private-chess-cloud-scid-web-tailscale/), we turned an always-on home machine into a private, zero-cloud `scid-web` server over Tailscale. That solves *reading* your databases from anywhere — but an archive is only useful if your latest games and opening repertoires actually make it into SCID without weekly manual PGN downloads.

Most club players end up with games scattered across **Lichess**, **Chess.com**, and (if you've been playing online long enough) **FICS**, while opening prep lives somewhere else like **Chessbook.com** or Lichess Studies. Manually exporting PGNs from three sites every weekend, deduplicating them, and re-importing them into SCID is the kind of chore that lasts two weeks before falling apart.

The fix is to put **[Blunderbase](https://github.com/philphilphil/blunderbase)** in the middle as a self-hosted ingestion and engine-grading hub, and let small `systemd` timers feed clean `.si5` databases into SCID and `scid-web` automatically.

---

## How the Pipeline Fits Together

```mermaid
flowchart TD
    Online["Lichess / Chess.com / FICS"] --> BB
    CB["Chessbook.com PGN"] -->|"import-chessbook-repertoire (MCP)"| BB
    Runner["Optional Remote Runner\n(Stockfish 19 + Maia3)"] -.->|"TLS WebSocket"| BB

    BB["Blunderbase Server\n(SQLite WAL · Stockfish 19 + Maia3-79M)"]

    BB -->|"blunderbase-games-to-scid\n(read-only SQLite)"| OnDB["online_{blitz,rapid,classical}.si5"]
    BB -->|"blunderbase-repertoire-to-scid\n(MCP)"| RepDB["repertoire_{white,black}.si5"]

    OnDB -->|"scid-sync-to-server"| Web["Read-only scid-web\n(Tailscale :8780)"]
    RepDB -->|"scid-sync-to-server"| Web
```

Each piece stays in its lane:

- **Blunderbase** owns online account sync (Lichess, Chess.com, FICS), automated **Stockfish 19 + Maia3** analysis, position-sticky study notes, and an MCP endpoint for AI-assisted review.
- **SCID / `scidCommunity`** owns long-term `.si5` archives, instant mega-database tree comparisons, Opening Trainer decks, and multi-engine deep dives.
- **[`aacero/chess-workbench`](https://github.com/aacero/chess-workbench)** provides the glue scripts and `systemd` timers connecting the two.

---

## Hosting Blunderbase (With CPU-Only Engines and an Optional Remote Runner)

Blunderbase runs cleanly in Docker bound to loopback (`127.0.0.1:8765`), exposed privately over Tailscale Serve just like `scid-web`:

```bash
tailscale serve --bg --https=8765 http://127.0.0.1:8765
```

Using `tailscale serve` solves two practical details at once: it gives Blunderbase trusted HTTPS (required for `Secure` session cookies on non-loopback hosts and multi-threaded browser Stockfish WASM headers), and it cleanly proxies both WebSockets and Blunderbase's Streamable HTTP `/mcp` endpoint without exposing anything to the public internet.

### Why CPU-Only Stockfish + Maia3-79M Works So Well

One pleasant surprise when deploying Blunderbase on a home server that already runs local LLMs on its GPU: **you don't need GPU VRAM for chess analysis.**

- **Stockfish 19** is 100% CPU-bound. Pinning `Threads=6` (leaving headroom for the OS and other services) and `Hash=1024` gives fast, consistent grading without starving the host.
- **Maia3-79M** (`CSSLab/maia3`) runs comfortably on CPU PyTorch (~312 MB weights cached offline, ~300 ms per position) — completely leaving your GPU alone.

If you have a second Linux machine on your tailnet (like an older laptop or mini-PC), Blunderbase's native remote runner (`blunderbase-runner.service`) can dial the main server over TLS WebSocket to double your throughput during large multi-hundred-game backfills. Just remember Blunderbase's **"one run, one machine"** rule: any runner taking combined Stockfish + Maia jobs needs *both* binaries and offline-cached Maia weights locally, with its thread count tuned to its own thermal/P-core budget.

---

## Exporting Speed-Split Online Databases Into SCID

Once Blunderbase is syncing your Lichess, Chess.com, and FICS games, [`scripts/blunderbase-games-to-scid`](https://github.com/aacero/chess-workbench/blob/main/scripts/blunderbase-games-to-scid) exports your standard online games into three clean SCID5 databases:

- `online_blitz.si5` (blitz, bullet, ultrabullet)
- `online_rapid.si5` (rapid)
- `online_classical.si5` (classical, correspondence, daily, and longer controls)

A few small details make this dramatically cleaner than raw PGN exports:

1. **Read-only SQLite access:** The script opens `file:/data/blunderbase.db?mode=ro` (directly from a local path via `--db`, via local Docker `--host local`, or over SSH `--host myserver`) so it can never contend with Blunderbase's own SQLite writes.
2. **Noise filtering:** By default it excludes OTB PGN uploads (`source != 'pgn'`, which belong in `otb_master.si5`), Lichess AI practice games, and non-standard variants like Chess960 (overrideable with `--include-ai` and `--include-variants`).
3. **Standard-FEN cleanup:** Chess.com daily/online PGNs sometimes include `[SetUp "1"]` paired with the ordinary starting position FEN (`rnbqkbnr/...`), which makes SCID flag normal games as custom setups. The exporter strips those redundant tags automatically while keeping clocks and comments intact.
4. **Idempotent rebuilds + open-file safety:** It compares the exported PGN against disk and skips rebuilding `.si5` if nothing changed. Before touching an `.si5` file, it checks `fuser` so it will never overwrite a database currently open in desktop SCID.

```bash
# Manual run (reads ~/.config/chess-workbench/config.env)
blunderbase-games-to-scid --import-si5
```

Output is terse and script-friendly:

```text
DB=online_blitz GAMES=205 CHANGED=0 IMPORTED=0
DB=online_rapid GAMES=64 CHANGED=1 IMPORTED=1
DB=online_classical GAMES=132 CHANGED=0 IMPORTED=0
```

---

## Syncing Opening Repertoires: Chessbook.com → Blunderbase → SCID

If you build and drill your opening repertoire in **Chessbook.com**, you can export your White and Black trees as PGN and keep both Blunderbase and SCID in sync in one command:

```bash
import-chessbook-repertoire --replace \
  --white ~/Downloads/"White openings.pgn" \
  --black ~/Downloads/"Black openings.pgn"
```

Here is what the two repertoire scripts do under the hood:

1. **[`scripts/import-chessbook-repertoire`](https://github.com/aacero/chess-workbench/blob/main/scripts/import-chessbook-repertoire):**
   - Archives the raw Chessbook PGNs under `~/chess/scid/pgn/`.
   - Parses the PGN variation tree with `python-chess` in mainline-first DFS order so your primary choices stay ranked first.
   - Uploads every leaf line over a persistent HTTP keep-alive MCP session (`add_repertoire_line`) and attaches all move comments (`set_repertoire_comment`).
2. **[`scripts/blunderbase-repertoire-to-scid`](https://github.com/aacero/chess-workbench/blob/main/scripts/blunderbase-repertoire-to-scid):**
   - Pulls your full White and Black repertoire trees back out of Blunderbase via MCP (`get_repertoire`).
   - Splits White's first move into clean, browsable chapters (one game per major Black reply: `1. e4 e5`, `1. e4 c5`, `1. e4 e6`, etc.) and writes annotated PGNs.
   - Rebuilds `repertoire_white.si5` and `repertoire_black.si5` with SCID's native repertoire metadata — base type `17` (*Openings for White*) + `W` game flags, and base type `18` (*Openings for Black*) + `B` game flags — so SCID's **Play ▸ Training ▸ Openings** and Tree Masks work immediately with zero manual setup.

---

## Automating It With Weekly `systemd` Timers

The wrapper [`scripts/scid-update-online-games.sh`](https://github.com/aacero/chess-workbench/blob/main/scripts/scid-update-online-games.sh) runs the exporter and only triggers `scid-sync-to-server` (from Part 1) when `IMPORTED=1` appears in the output:

```bash
out="$("$SCRIPT_DIR/blunderbase-games-to-scid" --import-si5 2>&1)"
printf '%s\n' "$out"

if grep -q 'IMPORTED=1' <<<"$out"; then
  if [ -x "$SCRIPT_DIR/scid-sync-to-server" ]; then
    "$SCRIPT_DIR/scid-sync-to-server"
  fi
fi
```

Drop the companion units from [`deploy/systemd/`](https://github.com/aacero/chess-workbench/tree/main/deploy/systemd) into `~/.config/systemd/user/` and enable the timer:

```bash
systemctl --user daemon-reload
systemctl --user enable --now scid-online-games-update.timer
```

With `Persistent=true`, if your workstation was turned off at the scheduled Sunday slot, `systemd` catches up automatically the next time you boot — and if you have SCID open at that moment, `fuser` safely defers the `.si5` rebuild instead of risking a corrupt write.

On the Blunderbase server side, pair this with a daily `blunderbase db backup --force` (which produces an online, integrity-checked SQLite snapshot without stopping the container) `rsync`'d off-site, and your entire online chess history is backed up in two independent formats: Blunderbase's SQLite database and SCID's `.si5` archives.

---

## Up Next: Part 3

Now that Blunderbase is grading every game with Stockfish 19 + Maia3 and syncing your archives into SCID automatically, **[Part 3]** puts those evaluations to work: turning your own worst blunders into a deduplicated, spoiler-free daily drill deck (`my_blunders.si5`) inside `scid-web`'s Quiz mode.

---

## Acknowledgments

- **[Blunderbase](https://github.com/philphilphil/blunderbase):** Built by `philphilphil` — the SQLite + Stockfish + Maia3 + MCP architecture is what makes automating this entire pipeline so clean.
- **[Chessbook.com](https://chessbook.com/):** For clean PGN repertoire exports that preserve variations and comments without lock-in.
- **[Maia Chess (CSSLab)](https://www.maiachess.com/)**, **[Stockfish](https://stockfishchess.org/)**, and **[`python-chess`](https://python-chess.readthedocs.io/)** for the analysis engines and PGN tree tooling underneath these scripts.

---

## Changelog

- **2026-12-14:** Initial publication covering Blunderbase ingestion, speed-split SCID exports, Chessbook repertoire sync, and weekly `systemd` automation.
