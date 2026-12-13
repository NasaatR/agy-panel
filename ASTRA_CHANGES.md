# AGY Panel 3.1.0 · Astra R1

13 December 2026 · [Pages base](https://github.com/NasaatR/agy-panel/commit/fd626ca8430755fedab1deb1a9194cd341c97e28) · [Bridge reference](https://github.com/NasaatR/Antigravity-Telegram-Bridge/commit/da02f88490fcb4e5d8ad320fe4bf953c2e0014cd)

## Source comparison

| Input | Git blob |
|---|---|
| Pages `index.html` | `1a2060daa9cd00d93ed9b05d61f1d3674b13f3df` |
| Bridge `agy-panel/index.html` | `be0affe38bb4228ce2c80da6f1ab929958b9cd32` |
| Bridge `src/agy_tg_bridge/webapp.py` | `3b90e65fb4ca048d1b2a2c3c15d8e3bd9e68988d` |

The Bridge static export matched its Python template byte for byte with static boot data. That export supplied the starting markup, CSS and JavaScript for this branch. The panel retains the Bridge 3.0.0 protocol version. The original Pages `.nojekyll` is unchanged.

This branch ships a generated Pages client. The Bridge repository still has its own embedded UI. A fresh export from that pinned Python file would overwrite the new Pages changes. Reconcile future Bridge changes in `src/` and rebuild here.

## User-visible changes

- Chat rows show task status, a project label and explicit priority when available. Running and online use green, waiting uses amber and failures use red. Text and shapes distinguish states. Folder colors are deterministic. Neutral surfaces in both themes leave media colors intact.
- Instant multi-word search combines with status, unread and project filters. The drawer, pull-to-refresh, section swipes, draggable sheets and optional haptics work alongside buttons and keyboard navigation. Reduced motion is respected.
- Viewport sizing accounts for Telegram insets, the visual viewport and the software keyboard. The app requests vertical swipe suppression where supported. Mobile fields use at least 16 px text and controls target 44 × 44 px or larger.
- Russian settings include a live density preview, system and manual themes, reader text size and haptics. Clipboard JSON is restricted to four display preferences and twelve agent settings. Invalid or extra fields reject the entire import. Complete legacy settings objects are also accepted.
- Drafts remain in memory per destination. Stale conversation results and settings reads cannot replace newer selections or confirmed saves. Writes are serialized. Failed submissions retain text without automatic replay.
- Zoomable gallery, image-only messages, message reader, copying and keyboard navigation remain available. Live events use `/api/events` with reconnect and polling fallback. Raster images load from `/api/media` through authenticated same-origin requests.

## Security and offline behavior

Static boot contains only the API mode and version. The build hashes the inline script. The page restricts scripts, blocks referrer forwarding, cleans launch parameters and rejects media redirects and off-origin requests. Chat text and metadata are escaped. Clipboard settings exclude chat content, launch parameters and connection data.

Snapshot decoding is size-bounded. Same-tab reload recovery stores selected display fields in session storage. An invalid new snapshot does not fall back to another chat. Offline mode retains the loaded view and pauses sending. A denied live session clears displayed server content. A cold offline launch still requires the page to be available.

## Verification

| Check | Result |
|---|---|
| Production build and Node syntax checks | Passed |
| ESLint and TypeScript checkJs | 0 errors, 0 lint warnings |
| Node unit tests | 26/26 |
| Chromium DOM and interaction tests | 33/33 |
| Local Bridge integrations | 5/5 |
| Total | **64/64** |
| npm audit | 0 reported vulnerabilities |

Chromium 158 ran 360 × 720, 390 × 844, 430 × 932 and 1280 × 900 in dark and light. The eight combinations cover the home view, chats, projects, work status, expanded settings and a long conversation. Across 48 layout checks there were zero detected horizontal overflows, undersized controls or console/page errors. Additional cases exercise denied storage, clipboard fallback, interrupted streams, IME composition, invalid media and concurrent reads and writes.

The Python suite used the pinned `webapp.py` HTTP server with this shell substituted, isolated import stubs for unrelated modules and synthetic data callbacks. It exercised compressed launch URLs, authenticated SSE with image retrieval, dispatch, settings and simulated tunnel origin rotation. No real Telegram account, physical WebView, external tunnel or production deployment was involved.

Built `index.html` SHA-256 · `33a4e4d19c3372cf4aa9a822a566211839d779ac666d84f6019be2f206a495a7`
