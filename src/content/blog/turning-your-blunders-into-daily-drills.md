---
title: "Turning Your Own Blunders Into Daily Spoiler-Free Drills (Blunderbase + scid-web Quiz Mode)"
description: "Why your own real-game mistakes beat random tactics puzzles, how to calibrate win-probability thresholds with Stockfish + Maia3, and how to drill them spoiler-free in scid-web."
pubDate: 2026-12-16
tags: ["chess", "chess-improvement", "blunderbase", "scid-web", "maia", "tactics"]
series: "Self-Hosted Chess Workbench"
seriesOrder: 3
repoUrl: "https://github.com/aacero/chess-workbench"
draft: false
---

Standard tactics trainers are great for building raw calculation, but every player eventually runs into their blind spot: you *know* there is a winning shot on the board, and the positions come from random games in openings and pawn structures you never actually play.

Your own blunders are much higher leverage. They happen in the exact openings, typical structures, and recurring blind spots that actually cost you rating points — and if you already have [Blunderbase grading your games with Stockfish 19 and Maia3](/blog/automated-online-games-repertoire-pipeline/), you're already sitting on a goldmine of custom puzzles.

Here is how I turn those graded games into a growing, deduplicated **`my_blunders.si5`** drill deck and practice them spoiler-free on any device using `scid-web`'s **Quiz mode**.

---

## Why Win-Probability Loss Beats Raw Centipawns

If you filter blunders by raw centipawn drop (say, `>= 2.00` pawns), your deck immediately fills up with junk: missing a mate-in-4 when you're already `+9.0` up, or blundering from `-5.0` to `-8.0` in a position that was already hopeless.

Blunderbase uses Lichess's logistic win-probability curve (`K = 0.00368208`, clamped at `±10` pawns), which measures how much of your *actual winning chances* a move threw away. Starting from an equal `0.00` position, here is roughly how `% win_loss` maps back to familiar pawn units:

| Win-Probability Drop | Approx. Eval Swing (from `0.00`) | What It Feels Like |
|---|---|---|
| `5%` | `~0.55` pawns | Minor inaccuracy |
| `10%` | `~1.11` pawns | Clear positional/tactical mistake |
| **`15%`** | **`~1.69` pawns** | **Real blunder — sweet spot for drills** |
| `20%` | `~2.31` pawns | Decisive swing |
| `30%` | `~3.77` pawns | Hanging piece or missed knockout |

### Three Parameters That Keep the Deck High-Signal

When seeding and updating `my_blunders.si5`, three filters make a huge difference in practice quality:

1. **`--min-win-loss 15.0`:** Big enough to guarantee a real, concrete mistake worth learning from, without drowning you in subtle `0.6`-pawn engine nitpicks.
2. **`--max-per-game 3`:** Taking only the single worst blunder per game leaves a lot of good training moments on the table, while uncapping it lets one ugly time-trouble collapse dump ten repetitive positions into your deck. Capping at 3 per game roughly doubles useful volume without letting any single game dominate.
3. **`--since 2023-01-01` (and standard games only):** Makes a clean break between your current play and older habits from years ago, while automatically excluding Lichess AI practice games and non-standard variants.

---

## What Each Drill Looks Like (Stockfish + Maia3 Together)

Every exported drill is a standalone FEN-based PGN entry where the **mainline** is the best move, the **variation** is the blunder you actually played in the game, and the comment carries both Stockfish's evaluation and **Maia3**'s top human candidate moves:

```text
[Event "Blunder Drill (middlegame, -22.4% win)"]
[Site "lichess #412 (rapid 15+10)"]
[Date "2026.11.18"]
[Round "?"]
[White "Player"]
[Black "Opponent"]
[Result "*"]
[ECO "B23"]
[SetUp "1"]
[FEN "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 9"]

9. dxc5 {Best: dxc5 (+1.45). Played: Re1 (-22.4% win, middlegame). Maia3@2400: 1.dxc5 2.e4 3.Qe2}
(9. Re1 {Blunder played in game: -22.4% win}) *
```

Putting **Maia3** next to **Stockfish** inside the drill comment is surprisingly helpful when reviewing a miss:

- If Stockfish's best move is *also* Maia3's `#1` choice at `2400`, that's a genuinely human pattern you should train yourself to find over the board.
- If Stockfish demands a bizarre quiet computer move that doesn't even show up in Maia3's top three, you can appreciate the idea without beating yourself up over missing a 3600-Elo computer line.

---

## How `blunderbase-to-scid-drills` Builds and Maintains the Deck

```mermaid
flowchart TD
    BB["Blunderbase SQLite (read-only)\nlatest Stockfish 19 + Maia3 runs"]
    SQL["Windowed SQL query\nwin_loss >= 15% · top 3/game · since 2023"]
    Dedup["4-field FEN deduplication\n(--append prepends only new puzzles)"]
    SCID["my_blunders.si5\n(fuser-checked safe rebuild)"]
    Web["Read-only scid-web\n(Quiz Mode via Tailscale)"]

    BB --> SQL
    SQL --> Dedup
    Dedup --> SCID
    SCID -->|"scid-sync-to-server"| Web
```

[`scripts/blunderbase-to-scid-drills`](https://github.com/aacero/chess-workbench/blob/main/scripts/blunderbase-to-scid-drills) handles both initial seeding and incremental weekly refreshes:

- **Fast windowed SQL query:** When `--max-per-game != 1` or `--since` is set, `--source auto` queries Blunderbase's SQLite DB read-only using `ROW_NUMBER() OVER (PARTITION BY g.id ORDER BY me.win_loss DESC, me.ply ASC)` so ranking hundreds of games takes milliseconds. *(For single-worst-per-game pulls, `--source mcp` also works over Blunderbase's MCP endpoint.)*
- **4-field FEN deduplication:** With `--append`, the script normalizes existing drills to their 4-field FEN (board, side to move, castling rights, en passant — ignoring move counters), preserves your existing deck, and prepends only brand-new positions so recurring opening mistakes never create duplicate entries.
- **Overlapping weekly timer:** [`scripts/scid-update-blunders.sh`](https://github.com/aacero/chess-workbench/blob/main/scripts/scid-update-blunders.sh) runs weekly via `scid-blunders-update.timer` with a **14-day lookback** (`--days 14 --append`). Even if your workstation was powered off over the weekend or a backfill finished late, nothing falls through the cracks — and whenever new drills are imported, it calls `scid-sync-to-server` to refresh your Tailscale `scid-web` host automatically.

```bash
# Seed a full deck from 2023 onward (up to 3 blunders/game, >= 15% win loss)
blunderbase-to-scid-drills \
  --since 2023-01-01 \
  --max-per-game 3 \
  --min-win-loss 15.0 \
  --amount 500 \
  --import-si5

# Weekly incremental refresh (preserving existing drills, adding only new FENs)
blunderbase-to-scid-drills \
  --append \
  --days 14 \
  --since 2023-01-01 \
  --max-per-game 3 \
  --import-si5
```

---

## Drilling Spoiler-Free in `scid-web` (Quiz Mode)

The first time I opened `my_blunders.si5` in a standard database viewer, I immediately hit a UX problem: **a database viewer is designed to show you the game, which ruins it as a puzzle.**

By default, loading a drill shows:
- The best-move arrow right on the board,
- The solution text right beside it in the Notation pane, and
- The winning move sitting at the top of the Opening Tree if the tree is pointed at the current database.

`scid-web`'s **Quiz** toggle cleans all of that up in one click:

1. **Hides board move arrows** and collapses/hides the Notation spoiler until you're ready to check your answer.
2. **Keeps the Explorer spoiler-free** (pointing at Polyglot books or a reference mega-database instead of leaking the drill's solution).
3. **Auto-orients the board to the side to move** and keeps the side-to-move indicator visible so you never waste 30 seconds calculating for the wrong color.

<!-- TODO: Drop a screenshot in public/blog/images/scid-web-quiz-mode.png and uncomment:
![Drilling my_blunders.si5 spoiler-free in scid-web Quiz mode](/blog/images/scid-web-quiz-mode.png)
-->

### A Deliberate Choice: Cold-Start Positions Without Last-Move Highlight

When you drill puzzles on Lichess or Chess.com, the opponent's previous move animates onto the board and stays highlighted — which quietly acts as a huge hint telling you *where* on the board to look.

Because `my_blunders.si5` starts cold at the target FEN with no last-move highlight, you have to scan the entire board from scratch: checks, captures, hanging pieces, and positional threats on both flanks. It feels noticeably harder at first, which is precisely why it transfers better to real tournament games where nobody highlights your opponent's threat in yellow.

---

## Up Next: Part 4

Online games are now completely automated — from play to engine grading to spoiler-free drills. What about **over-the-board tournament games** written in pencil on paper scoresheets?

In **Part 4**, we'll walk through `scoresheet-validator`: turning a phone photo of a handwritten scoresheet into a clean, legality-verified PGN using Vision OCR, a `python-chess` beam-search legality repair solver (with time-trouble missing-ply recovery), board-FEN reconciliation against Lichess Studies, and automatic USCF Ratings API header enrichment.

---

## Acknowledgments

- **[Blunderbase](https://github.com/philphilphil/blunderbase)** (`philphilphil`) for the win-probability scoring model and clean SQLite schema that makes windowed blunder extraction trivial.
- **[Lichess](https://lichess.org/)** for the open logistic win-probability curve and **Chessground**.
- **[Maia Chess (CSSLab)](https://www.maiachess.com/)** and **[Stockfish](https://stockfishchess.org/)** for pairing human-realistic move expectations with exact tactical truth.

---

## Changelog

- **2026-12-16:** Initial publication covering win-probability drill thresholds, `blunderbase-to-scid-drills`, weekly FEN-deduplicated updates, and `scid-web` Quiz mode.
