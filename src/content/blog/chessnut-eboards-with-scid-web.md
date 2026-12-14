---
title: "Playing and Studying Over the Board: Chessnut E-Boards with scid-web"
description: "A friendly walkthrough of connecting a Chessnut Pro, Air, Go, or Evo directly to scidCommunity's browser workbench — no external drivers required — plus Guided OTB Replay and Quiz mode."
pubDate: 2026-12-14
tags: ["chess", "scid", "scid-web", "eboard", "chessnut"]
repoUrl: "https://github.com/whelanh/scidCommunity"
heroImage: "/blog/images/chessnut-evo-guided-castling.jpg"
draft: false
---

Most electronic chessboards follow the same life cycle: you buy one excited to play real wood over the board, use it for a handful of online rapid games, and then watch it gather dust whenever you sit down to actually *study*.

Studying master games on a physical board usually feels like more trouble than it's worth. You read a move off the screen, play it on the wood, look back at the screen, lose your place in a dense block of notation, knock a piece over while setting up a variation, and quietly go back to clicking arrows with a mouse.

That was the itch behind adding **driver-free electronic board support** directly into **[scidCommunity](https://github.com/whelanh/scidCommunity)'s `scid-web` interface** (landing in **v5.1.4.91**, right alongside the desktop app's built-in support for Graham O'Neill's e-board drivers). There is nothing extra to install: open `scid-web` in your browser, click **Board**, and your physical Chessnut board syncs straight to your 13.5-million-game database, opening tree, and Stockfish.

More importantly, two small features — **Guided OTB Replay** and **Quiz Mode** — turned my Chessnut boards from a novelty into the best way I have ever studied a chess game.

---

## At a Glance: Three Ways to Connect

`scid-web` supports the entire Chessnut family, with three different connection paths depending on which board you own and where you want to sit:

| Board | How It Connects | Browser Requirement | Best For |
|---|---|---|---|
| **Chessnut Pro, Air, Air+, Go** | **USB-C** (WebHID) or **Bluetooth LE** (Web Bluetooth) | Chromium (Chrome, Brave, Edge, Vivaldi) | Zero-driver plug-and-play at a desk, laptop, or tablet |
| **Chessnut Evo** (wireless) | **Direct WebSocket** via *Chessnut Socket* (`:8888`) | **Any browser** (Firefox, Safari, Chrome, Brave, Edge) | Zero-lag wireless play from a laptop/desktop with RGB color-coded LEDs |
| **Chessnut Evo** (standalone) | **Single-Pane layout + ChessVision** on the Evo's own screen | Firefox or Brave on the Evo | Studying directly on the Evo with no second device |

```mermaid
flowchart TD
    BoardPro["Chessnut Pro / Air / Air+ / Go\n(USB-C WebHID or Bluetooth LE)"]
    BoardEvoWS["Chessnut Evo\n(Chessnut Socket · ws://IP:8888)"]
    BoardEvoCV["Chessnut Evo Touchscreen\n(Single-Pane UI + ChessVision)"]

    Web["scid-web Browser Workbench\nPiece Sync · Guided OTB Replay · Quiz Mode"]
    Server["scid-web Native C++ Backend\n.si5 Databases · Opening Tree · Stockfish"]

    BoardPro -->|"WebHID / BLE"| Web
    BoardEvoWS -->|"Direct WebSocket + RGB LEDs"| Web
    BoardEvoCV -->|"HTTPS (e.g. Tailscale)"| Server
    Web --> Server
```

*(Need a refresher on running `scid-web` locally via **Windows ▸ Web Interface**, or exposing it privately across your devices with Tailscale? See [Part 1: Your Own Private Chess Cloud](/blog/private-chess-cloud-scid-web-tailscale/).)*

---

## Connecting a Chessnut Pro, Air, Air+, or Go

These boards all speak Chessnut's EasyLink protocol, which `scid-web` talks to natively through the browser's WebHID and Web Bluetooth APIs — no background daemon, no serial port hunting.

1. Open `scid-web` in a Chromium browser (**Chrome, Brave, Edge, or Vivaldi**) over `http://127.0.0.1:8780` (local) or `https://` (Tailscale / reverse proxy).
2. Click **Board** in the top bar.
3. Choose either:
   - **Connect USB:** Plug in a USB-C cable and pick your Chessnut board from the browser's device prompt.
   - **Connect Bluetooth:** Turn the board on so its blue LED is **slow-blinking**, click **Connect Bluetooth**, and pick the board from the prompt.

Once connected, the **Board** button shows a live status dot plus your board's battery percentage (and charging indicator).

> **Two Bluetooth Gotchas That Trip Everyone Up:**
> 1. **Leave the board unpaired in your OS Bluetooth settings.** Web Bluetooth talks straight to the board's BLE GATT service. If Windows, macOS, or Linux already holds a paired Bluetooth link to the board, the browser connection can fail or drop unexpectedly.
> 2. **Linux Chromium users:** Web Bluetooth is still gated behind an experimental flag on Linux. Open `chrome://flags/#enable-experimental-web-platform-features`, set it to **Enabled**, and relaunch your browser — **Connect Bluetooth** will light right up.

<figure class="wide-figure">
  <a href="/blog/images/scid-web-eboard-popover.png" target="_blank" rel="noopener">
    <img
      src="/blog/images/scid-web-eboard-popover.png"
      alt="scid-web desktop workbench with the Electronic Board popover open, showing Connect USB, Connect Bluetooth, Chessnut Evo WebSocket address input, and OTB replay options"
      width="2720"
      height="1720"
      loading="lazy"
    />
  </a>
  <figcaption>
    The <strong>Electronic Board</strong> popover in <code>scid-web</code>: driver-free Chessnut USB/Bluetooth controls, direct Chessnut Evo WebSocket input, and toggles for LEDs, Guided OTB Replay, board rotation, and audio cues. Click to view full size.
  </figcaption>
</figure>

---

## Connecting a Chessnut Evo

The Chessnut Evo is a different beast: it has a built-in `720×1920` portrait Android touchscreen and per-square RGB LEDs. You can use it with `scid-web` in two completely different ways.

### Option A: Direct WebSocket (`Chessnut WebSocket`) — Snappiest Experience

If you have a laptop, desktop, or tablet beside the board, **Chessnut WebSocket** (sometimes listed as *Chessnut Socket* in the Evo menu) gives you the cleanest, fastest Evo experience — zero ChessVision screen-scraping lag, full RGB color-coded LEDs, and it works in **any** browser (including Firefox and Safari).

1. On the Evo, turn **ChessVision off** (so it doesn't fight over the LEDs).
2. Swipe right from the Evo's home screen and open **Chessnut WebSocket** / **Chessnut Socket**. The screen will show `Running` along with your board's WebSocket address — something like `ws://192.168.1.50:8888/` (plus a Tailscale IP if you installed Tailscale on the Evo).
3. **Keep that Chessnut WebSocket screen visible on the Evo.** The Evo shuts down its `:8888` server the moment you switch away from the app.
4. On your computer's browser, open `scid-web`, click **Board**, type the IP shown on the Evo (just `192.168.1.50` is fine — `ws://` and `:8888` are filled in automatically), and click **Connect Evo**.

> **The HTTPS Mixed-Content Rule (and the 2-Line Tailscale `wss://` Fix):**  
> Modern browsers block an `https://` web page from opening an unencrypted `ws://` connection to another IP on your network. If you're connecting to an Evo over LAN or Tailscale, you have two clean options:
> - **Local `scid-web`:** Open `scid-web` at **`http://127.0.0.1:8780`**, which browsers allow to connect directly to `ws://<evo-ip>:8888`.
> - **Remote HTTPS `scid-web` over Tailscale:** Forward loopback `:8889` on your Tailscale host to the Evo and let `tailscale serve` terminate TLS for `wss://`:
>
> ```bash
> # On your Tailscale host (e.g. as a tiny systemd user service)
> socat TCP-LISTEN:8889,bind=127.0.0.1,reuseaddr,fork TCP:<evo-tailscale-ip>:8888
>
> # Expose it privately over TLS to your tailnet
> tailscale serve --bg --https=8889 http://127.0.0.1:8889
> ```
>
> Then connect in `scid-web` using the full Tailscale FQDN — **`wss://mybox.tailnet-name.ts.net:8889`** (saved in `localStorage` after the first connect; the full FQDN is required so the browser matches Tailscale's TLS certificate). This works from *any* laptop, tablet, or phone on your tailnet.

#### Evo RGB LED Color Legend

Because the Evo has full RGB LEDs under every square, `scid-web` color-codes what the board is telling you so you don't even have to glance up at the screen:

- **Warm orange:** Out-of-sync square(s) — a piece is missing, extra, or in the wrong place.
- **Sky blue → emerald green:** A guided move to play on the board (**sky blue** = pick up this piece, **emerald green** = place it here).

*(Chessnut Pro, Air, Air+, and Go use their built-in single-color LEDs for both sync diffs and guided moves.)*

<figure class="wide-figure">
  <a href="/blog/images/chessnut-evo-guided-castling.jpg" target="_blank" rel="noopener">
    <img
      src="/blog/images/chessnut-evo-guided-castling.jpg"
      alt="Chessnut Evo connected to scid-web via Chessnut WebSocket, lighting e8 in sky blue and g8 in emerald green to guide Black kingside castling while displaying the live board FEN on the right touchscreen"
      width="1600"
      height="995"
      loading="lazy"
    />
  </a>
  <figcaption>
    Guided OTB Replay live on a Chessnut Evo over WebSocket: <code>scid-web</code> lights <strong>e8</strong> in sky blue and <strong>g8</strong> in emerald green to cue Black's kingside castling (<code>O-O</code>), while the Evo screen shows <code>Chessnut WebSocket · Running · 1 client</code> and the live FEN. Click to view full size.
  </figcaption>
</figure>

### Option B: Standalone on the Evo Touchscreen (No Second Computer)

If you want to sit on the couch with *just* the Evo (connected over Tailscale to a home box running `scid-web`), `scid-web` automatically detects narrow portrait viewports and switches into **Single-Pane mode**:

- Full-width board with a bottom tab bar (**Board / Moves / Tree / Engine / Games**) and a compact header.
- Compact **SF engine eval strip** and **Last / Next move strip** right on the Board tab so you don't have to flip tabs every move.
- Works with the Evo's built-in **ChessVision** overlay.

*(Quick Evo browser tip: standard Chrome tends to crash on the Evo because Google Play Services isn't installed. **Firefox** and **Brave** both run cleanly on it — and you can install Tailscale via Aurora Store to reach your home `scid-web` server over HTTPS.)*

<figure style="max-width: 340px; margin-inline: auto;">
  <a href="/blog/images/scid-web-evo-single-pane.png" target="_blank" rel="noopener">
    <img
      src="/blog/images/scid-web-evo-single-pane.png"
      alt="scid-web in responsive Single-Pane portrait layout showing the full-width board, compact Stockfish depth-22 evaluation strip, and bottom Board, Moves, Tree, Engine, and Games tab bar"
      width="824"
      height="1720"
      loading="lazy"
    />
  </a>
  <figcaption>
    <code>scid-web</code> in responsive <strong>Single-Pane</strong> mode for narrow portrait displays like the Chessnut Evo touchscreen and phones, with live Stockfish evaluation right above the board. Click to view full size.
  </figcaption>
</figure>

---

## The Study Workflow That Makes It Click

Connecting the board is only half the story. Once it's connected, here is how everyday study actually feels:

### 1. Safe Piece Sync (Works for Any Position)

When you first connect — or whenever you load a new game, jump to move 24, or paste a FEN puzzle — `scid-web` **never** mistakes an old physical position for a fresh move. Instead:

- The **Board** button shows a yellow dot with the number of squares that don't match (`Board (14)`).
- Every misplaced or missing square lights up on the physical board (**warm orange** on the Evo).
- As you move each piece into place, the LEDs blink out **one by one**.
- The instant the board matches the screen, you hear a soft chime and the status dot turns green.

From that moment on, every legal move you make on the wood updates the screen — including captures, promotions, castling (whether you move the king first *or* the rook first), and physical takebacks. Take a move back and play a different move on the wood, and `scid-web` automatically starts a clean variation.

Playing from Black's side? Just check **Physical board rotated (Black nearest you)** inside the **Board** popover.

### 2. Guided OTB Replay (The Killer Feature)

Open any game from your database (say a 13.5M-game Gigabase classic), click **Board**, and check **Guide next game move (OTB replay)**.

The moment your pieces match the position, the board immediately lights up the next mainline move (**sky blue → emerald green** on the Evo). You play it on the wood, the screen advances, and the board immediately lights up the reply.

No squinting at a tiny move list. No losing your place at move 27. You just keep your eyes on the real pieces, feel the geometry of the position, and glance up at the screen only when you want to check the engine eval, opening tree, or an annotation comment.

### 3. Quiz Mode ("Guess the Move") + the King-Lift Hint

Click **Quiz** in the top bar while **Guide next game move** is on, and Guided Replay turns into an over-the-board **Guess the Move** trainer:

- `scid-web` hides arrows and notation, switches the Explorer to Polyglot Book, and locks onto the side to move.
- **On your turn, the board LEDs stay completely off** — no spoilers, even if you flip the on-screen board with `F`. You stare at the wooden pieces and play your candidate move.
- **On the opponent's turn, the LEDs automatically light up the opponent's reply**, so you simply make their move on the board and immediately start thinking about your next turn.
- **Stuck on a hard position?** Clicking **Hint** in the board toolbar — or on an e-board, **lifting your own king and holding it off the board for 1 second** — plays a soft chime, draws a hint arrow on screen, and lights up the answer on the board LEDs. Set your king back down and the answer stays glowing while you play the move *(normal king moves and castling placed in under a second never trigger a hint)*.

---

## What About Non-Chessnut Boards (DGT, Millennium, Certabo, …)?

Right now `scid-web`'s browser-native adapters cover the **Chessnut** lineup (USB WebHID, BLE, and Evo WebSocket), though the adapter interface (`EboardAdapter`) is hardware-agnostic so Web Serial / BLE adapters for DGT or Millennium boards can plug straight into the same reconciler, LED engine, and Quiz mode later.

In the meantime, if you own a DGT, Millennium, Certabo, iChessOne, Square Off, or Tabutronic board, desktop **scidCommunity** already supports all of them out of the box via Graham O'Neill's UCI e-board drivers (**Tools ▸ Connect Hardware…**).

If you take the new `scid-web` e-board support for a spin — especially on a Chessnut Air, Air+, Go, or another OS/browser combo — drop a note in [scidCommunity Discussions (#673](https://github.com/whelanh/scidCommunity/discussions/673) or [#658)](https://github.com/whelanh/scidCommunity/discussions/658) and let us know how it behaves on your setup!
