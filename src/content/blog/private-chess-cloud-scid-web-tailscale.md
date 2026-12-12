---
title: "Your Own Private Chess Cloud: scid-web + Tailscale"
description: "How pairing scidCommunity's new native scid-web interface with Tailscale Serve turns a 13M-game SCID database and desktop Stockfish into a private chess workbench on any device."
pubDate: 2026-12-12
tags: ["chess", "scid", "scid-web", "tailscale", "selfhosted"]
series: "Self-Hosted Chess Workbench"
seriesOrder: 1
repoUrl: "https://github.com/aacero/chess-workbench"
draft: true
---

*Draft outline — flip `draft: false` when ready to publish.*

## Why Build a Web UI for SCID?

Running `scid-web` locally via **Windows ▸ Web Interface** in `scidCommunity 5.1.4.89` is already convenient, but the real unlock happens when you pair it with **Tailscale Serve** on an always-on home machine.

```mermaid
flowchart LR
    Workstation["Desktop SCID\n(Single Writer)"] -->|"rsync (.si5 + books)"| Server["Home Server\nscid-web --read-only\n+ 13.5M Ref DB + Stockfish 19"]
    Server -->|"tailscale serve (HTTPS)"| Devices["Laptop / Tablet / Phone\nAnywhere on Tailnet"]
```

## The Two-Command Setup

```bash
# 1. Run scid-web bound strictly to loopback, allowing your tailnet hostname
scid-web ~/scid-web/data \
  --read-only \
  --book-dir ~/scid-web/data/books \
  --allowed-host mybox.your-tailnet.ts.net:8780 \
  --allowed-origin https://mybox.your-tailnet.ts.net:8780

# 2. Expose privately over HTTPS on your tailnet
tailscale serve --bg --https=8780 http://127.0.0.1:8780
```

## Single-Writer Safety

*(Expand on why `.si5` files shouldn't live in Dropbox/Syncthing, using `--read-only` on the Tailscale host, and one-way `rsync` via `scid-sync-to-server` from `aacero/chess-workbench`.)*
