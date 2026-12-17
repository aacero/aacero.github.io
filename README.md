<div align="center">
  <a href="https://aacero.github.io/blog/">
    <img src="docs/media/la-owl.png" alt="The Lapsed Academic's Workbench" width="200">
  </a>

  <h1>aacero.github.io</h1>

  <p>Personal GitHub Pages site and blog — <strong><a href="https://aacero.github.io/blog/">The Lapsed Academic's Workbench</a></strong> — built with <a href="https://astro.build/">Astro</a>.</p>

  <p>
    <a href="https://aacero.github.io/blog/"><img src="https://img.shields.io/badge/Blog-The%20Lapsed%20Academic's%20Workbench-58a6ff" alt="Blog"></a>
    <a href="https://astro.build/"><img src="https://img.shields.io/badge/Built%20with-Astro-a371f7" alt="Built with Astro"></a>
  </p>
</div>

- `/` redirects to [SkyOracle](https://aacero.github.io/sky-oracle/) (`public/index.html`)
- `/.well-known/assetlinks.json` is preserved verbatim from `public/.well-known/assetlinks.json`
- `/robots.txt` points crawlers to `/blog/sitemap.xml`
- `/blog/` serves the Markdown blog (with Shiki dual-theme syntax highlighting, lazy Mermaid diagrams, series navigation, JSON-LD structured data, `/blog/rss.xml`, and `/blog/sitemap.xml`)
- Post-deploy GitHub Actions notifies IndexNow (`api.indexnow.org`) with the published URLs in `/blog/sitemap.xml`

## Writing a New Post

Create a Markdown file in `src/content/blog/<slug>.md`:

```markdown
---
title: "Your Post Title"
description: "One-sentence summary used in the index card, RSS feed, and OpenGraph preview."
pubDate: 2026-12-12
tags: ["chess", "scid", "tailscale", "selfhosted"]
series: "Self-Hosted Chess Workbench"
seriesOrder: 1
repoUrl: "https://github.com/aacero/chess-workbench"
draft: false
---
```

Put screenshots or images in `public/blog/images/` and reference them as `![caption](/blog/images/example.png)`.

## Local Preview & Build

```bash
npm run dev      # live reload at http://localhost:4321/blog/
npm run build    # static output in dist/
npm run preview  # serve dist/ locally
```

## Deploying

Pushing to `main` triggers `.github/workflows/deploy.yml` and publishes `dist/` to GitHub Pages.

> **One-time GitHub setting:** Under **Settings → Pages → Build and deployment → Source**, switch from *Deploy from a branch* to **GitHub Actions** (or run `gh api -X PUT repos/aacero/aacero.github.io/pages -f build_type=workflow`).
