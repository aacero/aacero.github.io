---
title: "Paper to PGN Without Tears: OTB Scoresheet OCR, Beam-Search Legality Repair, and USCF Reconciliation"
description: "How scoresheet-validator turns photos of handwritten tournament scoresheets into clean, legality-verified PGNs with beam-search handwriting repair, FEN-aware Lichess reconciliation, and automatic USCF header enrichment."
pubDate: 2026-12-18
tags: ["chess", "otb", "ocr", "python-chess", "uscf", "scid"]
series: "Self-Hosted Chess Workbench"
seriesOrder: 4
repoUrl: "https://github.com/aacero/chess-workbench"
draft: false
---

In Parts 1–3 of this series, we built a [private `scid-web` + Tailscale workbench](/blog/private-chess-cloud-scid-web-tailscale/), automated [online game & repertoire ingestion via Blunderbase](/blog/automated-online-games-repertoire-pipeline/), and turned our own blunders into [spoiler-free daily drills](/blog/turning-your-blunders-into-daily-drills/).

That leaves the single most valuable — and most annoying — part of any tournament player's archive: **over-the-board games written in pencil on paper scoresheets.**

Classical OTB games are where you think hardest and learn the most, yet stacks of scoresheets routinely sit in a binder because typing 60 moves into SCID or Lichess by hand is tedious, handwriting deteriorates in time trouble, and looking up exact opponent ratings and round headers takes extra friction.

To close the loop, I built **[`scoresheet-validator`](https://github.com/aacero/chess-workbench/tree/main/tools/scoresheet-validator)** (packaged right inside `aacero/chess-workbench`) alongside [`clean-otb-pgn`](https://github.com/aacero/chess-workbench/blob/main/scripts/clean-otb-pgn) and [`fetch-lichess-study`](https://github.com/aacero/chess-workbench/blob/main/scripts/fetch-lichess-study).

---

## The Pipeline at a Glance

```mermaid
flowchart TD
    Photo["Phone Photo of Paper Scoresheet"] --> OCR["Vision OCR (ocr.py)\nFaithful raw ink + visual alts\n(Gemini / OpenRouter / local CLI / JSON)"]
    OCR --> Solver["Beam-Search Legality Solver (solver.py)\nHandwriting confusion weights +\ntime-trouble missing-ply recovery"]
    USCF["Public USCF Ratings API (uscf.py)\nExact names, pre-ratings, site, TC"] --> PGN["Annotated Draft PGN\n({OCR repaired} comments only)"]
    Solver --> PGN
    Study["Optional Existing Lichess Study PGN"] -.-> Reconcile["Board-EPD Reconciler (reconcile.py)\nCatches move-order transpositions"]
    Solver -.-> Reconcile
    PGN --> Clean["clean-otb-pgn → SCID otb_master.si5\n→ Blunderbase OTB → my_blunders.si5"]
```

---

## Step 1: Keep the Vision Model on Perception — Not Chess Rules

When you ask a multimodal LLM to "convert this scoresheet photo into a valid PGN," it tries to be helpful in the worst possible way: the moment it hits a smudged move or illegible letter, it starts **hallucinating plausible-looking chess moves** that silently drift away from what you actually played.

`scoresheet-validator` splits the job cleanly in two:

1. **Vision OCR (`ocr.py`) only transcribes the ink.** Its prompt explicitly forbids inventing or forcing legal moves. Instead, whenever a character is ambiguous (`N` vs `K`, `b` vs `d`, `c` vs `e`, `1` vs `7`, `4` vs `9`), it emits structured JSON with primary readings *plus* `white_alts` / `black_alts`.
2. **Deterministic search (`solver.py`) enforces chess legality.** Because `python-chess` knows every legal move at every ply, it can resolve handwriting ambiguities globally without ever hallucinating a different game.

`ocr.py` supports Google Gemini (`GEMINI_API_KEY`), OpenRouter (`OPENROUTER_API_KEY`), a local agent CLI (`--provider agy`), or a pre-extracted `--ocr-json` file if you prefer to run your own vision tool.

---

## Step 2: Beam-Search Legality Repair (`solver.py`)

Greedy ply-by-ply correction breaks easily on real scoresheets. Suppose move `1...c5` looks slightly like `1...e5`. Both are completely legal on move 1, so a greedy validator happily accepts `1...e5` — and then crashes two moves later on `3...cxd4`.

Instead, `solver.py` runs a **multi-ply beam search** across legal `python-chess` board states, scoring candidate legal moves against the raw OCR token (and its visual `alts`) using a weighted edit-distance table tuned specifically for handwritten algebraic notation:

- **Handwriting confusion pairs (`CONFUSION_PAIRS`):** Low substitution cost for real pencil misreads like `N↔K↔R` (`0.45`), `B↔8` (`0.45`), `b↔d↔6` (`0.40`), `c↔e` (`0.35`), `1↔7` (`0.40`), `4↔9` (`0.45`), and `0-0↔O-O` (`0.05`).
- **Lenient notation quirks:** Cheap penalty when a player omits `x` on a capture (`0.12`), drops disambiguation (`Nd2` instead of `Nbd2`, `0.18`), or writes a lowercase piece letter (`nf3`, `0.15`).
- **Time-trouble recovery:** If you forgot to write down a move in a scramble (say, skipping `3. d4` before writing `3...cxd4 4. Nxd4`), the beam search explores **single-ply insertions** and **skipped/crossed-out rows**, keeping the lowest-cost legal path that stays consistent downstream.

When it writes the PGN, every move that required a repair or insertion gets an explicit inline comment:

```text
2. Nf3 {OCR repaired: raw 'Kf3' -> 'Nf3' (cost=0.45)}
```

That means when you open the PGN in SCID, you don't have to re-verify 60 clean moves — you just jump straight to the two or three `{OCR repaired}` comments and confirm them against the photo.

---

## Step 3: Board-EPD Reconciliation Against Lichess Studies (`reconcile.py`)

If you already entered a tournament game into a **Lichess Study** (maybe from memory or a hasty post-mortem) and later want to cross-check it against the physical scoresheet, naive text diffing of SAN moves falls apart the moment there's a move-order transposition.

`reconcile.py` compares **board positions (`board.epd()`)** instead of raw move strings:

1. It solves the scoresheet and walks both the scoresheet and the Lichess PGN, indexing every reached board EPD.
2. When the two games diverge at ply `i`, it scans up to 25 plies ahead for the **earliest position where the two boards reconverge**.
3. If they reconverge, it scores the raw handwritten ink against *both* move orders (`sheet_ink_cost` vs. `pgn_ink_cost`) and classifies the discrepancy automatically.

In one of my own real USCF games (now a regression test in [`test_solver_reconcile.py`](https://github.com/aacero/chess-workbench/blob/main/tools/scoresheet-validator/tests/test_solver_reconcile.py)), I had entered `27. Bc2 Ne2 28. fxg6 Nxg1 29. gxh7+ Kh8 30. Bxg1 Rxe5 31. Bd4 Bxc3 32. bxc3` into a Lichess Study, whereas the physical sheet had `27. Bc2 Bxc3 28. bxc3 Ne2 ...` — reaching the exact same position a few moves later. `reconcile` spotted the reconvergence immediately and flagged it as a **move-order transposition** where the paper sheet's ink clearly matched the earlier `Bxc3` exchange.

```bash
fetch-lichess-study https://lichess.org/study/<study-id>

scoresheet-validator reconcile ~/chess/scid/pgn/scoresheets/rd2.jpg \
  --pgn ~/chess/scid/pgn/studies/<study-id>.pgn \
  --game-index 1
```

---

## Step 4: Zero-Typo Headers From the Public USCF Ratings API (`uscf.py`)

Typing opponent names, pre-ratings, tournament names, and time controls by hand is half the friction of archiving OTB games. For US Chess rated tournaments, `uscf.py` queries the public `ratings-api.uschess.org/api/v1/` endpoints (no API key required):

```bash
# 1. List your recent rated tournaments and section numbers
scoresheet-validator uscf --member-id "$USCF_MEMBER_ID" --limit 5

# 2. Inspect round-by-round opponents, colors, ratings, and results
scoresheet-validator uscf --member-id "$USCF_MEMBER_ID" --event 202612050583 --section 2

# 3. Transcribe + legality-repair + auto-populate all PGN headers in one shot
scoresheet-validator transcribe ~/chess/scid/pgn/scoresheets/20261205-rd2.jpg \
  --uscf-event 202612050583 --uscf-section 2 --round 2 \
  -o ~/chess/scid/pgn/scoresheets/20261205-rd2.pgn
```

It fills in `Event` (including section name), `Site` (`City, ST`), `Date`, `Round`, `White`, `Black`, `WhiteElo`, `BlackElo`, `Result`, and converts USCF time controls like `G/50;d5` into standard PGN `3000+5`.

---

## Step 5: Closing the Loop Into SCID and Blunderbase

Finally, [`scripts/clean-otb-pgn`](https://github.com/aacero/chess-workbench/blob/main/scripts/clean-otb-pgn) normalizes any Lichess Study or scoresheet PGN before it lands in `otb_master.si5`:

- Maps your personal aliases (`--aliases` / `CHESS_OWNER_ALIASES`) to one canonical `CHESS_OWNER_NAME`.
- Extracts `: Round N` suffixes out of Lichess Study chapter titles into proper `[Round "N"]` headers.
- Strips noisy Lichess auto-analysis `[%eval]` tags and boilerplate engine strings (`Inaccuracy.`, `Blunder.`) while preserving your actual human notes.

```bash
clean-otb-pgn ~/chess/scid/pgn/scoresheets/20261205-rd2.pgn \
  -o ~/chess/scid/pgn/scoresheets/20261205-rd2.clean.pgn
```

Once spot-checked in SCID (`otb_master.si5`), upload the verified PGN to your Blunderbase `OTB` collection. From there, everything from Parts 1–3 kicks in automatically: Stockfish 19 + Maia3 grade the game, any `>= 15%` win-probability blunders flow into `my_blunders.si5` on the next weekly timer, and `scid-sync-to-server` mirrors the updated OTB archive and drill deck straight to your Tailscale `scid-web` instance.

---

## Wrapping Up the Series

Between **[scidCommunity / `scid-web`](https://github.com/whelanh/scidCommunity)**, **[Blunderbase](https://github.com/philphilphil/blunderbase)**, **[Tailscale](https://tailscale.com/)**, and the small collection of scripts in **[`aacero/chess-workbench`](https://github.com/aacero/chess-workbench)**, every game I play — online blitz, daily Chess960, or pencil-and-paper weekend tournament rounds — ends up in one clean, open, self-hosted archive that I can study, search, and drill from any device I own.

If you try any part of the stack, hit a bug in `scid-web`, or improve one of the scripts, feel free to open an issue or join the conversation in **[scidCommunity Discussions](https://github.com/whelanh/scidCommunity/discussions/673)** or **[`aacero/chess-workbench`](https://github.com/aacero/chess-workbench)**.

---

## Acknowledgments

- **[`python-chess`](https://python-chess.readthedocs.io/)** (Niklas Fiekas) — the rock-solid move generation, SAN formatting, PGN parsing, and EPD/FEN APIs that make beam-search legality repair and board-state reconciliation possible in a couple hundred lines of Python.
- **US Chess (USCF)** — for exposing a clean, public Ratings API (`ratings-api.uschess.org`) that turns tournament header entry into a one-liner.
- **[Lichess](https://lichess.org/)**, **[SCID & scidCommunity](https://github.com/whelanh/scidCommunity)**, **[Blunderbase](https://github.com/philphilphil/blunderbase)**, **[Stockfish](https://stockfishchess.org/)**, and **[Maia Chess (CSSLab)](https://www.maiachess.com/)** for the open ecosystem that makes owning your entire chess study workflow possible.

---

## Changelog

- **2026-12-18:** Initial publication covering `scoresheet-validator` (Vision OCR, beam-search legality repair, EPD-based PGN reconciliation, USCF API enrichment) and `clean-otb-pgn`.
