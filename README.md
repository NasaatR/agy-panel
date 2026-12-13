# Antigravity Control Panel

Russian-language Telegram Mini App for [Antigravity Telegram Bridge](https://github.com/NasaatR/Antigravity-Telegram-Bridge). GitHub Pages serves the generated [index.html](index.html) and retains the original .nojekyll marker.

## Open the panel

Open the app from the bot keyboard to load a snapshot and return commands through Telegram. The public [Pages URL](https://nasaatr.github.io/agy-panel/) opened by itself has no account data. A branch update does not deploy to Pages.

- Swipe right on the conversation canvas for chats. Swipe left to dismiss the drawer. Pull down at the top to request fresh data. Drag a sheet by its handle or switch sections using the bottom bar.
- Filter by project, status or unread activity. Combine filters with words from a title or message. Drafts are separate per target and last until the WebView closes or reloads.
- In **Настройки**, use **Копировать JSON** and **Импорт JSON**. Paste manually if clipboard access is unavailable. Imported appearance updates immediately. Review agent changes and choose **Применить настройки** to send them.
- Use Ctrl/Cmd + K for search, Ctrl/Cmd + Shift + O for a new conversation, Ctrl/Cmd + comma for settings, Alt + 1–4 for the four sections and Escape to return. Shortcuts use physical key positions in both RU and EN.

## Data boundaries

**Static mode** accepts URL-safe base64 snapshots in a query or fragment. The `d` form uses zlib and `j` uses plain JSON. A query reaches the hosting server before the app can clean up the address. Treat snapshot links as private and keep credentials out of them. A reduced display snapshot, including chat excerpts, may survive a same-tab reload in session storage. Appearance and hashed read markers use local storage. Neither is required to open the app.

**Live mode** requires a Bridge-rendered page with server-provided boot data. All API requests stay on the serving origin, including when a tunnel changes. The public build disables live API access. Keep the two delivery modes separate. Never publish a rendered live session.

## Build and verify

Use Node.js 22.18+ or 24 LTS. Edit `src/` and commit the regenerated `index.html` with the sources. The build hashes the inline script for CSP and checks its syntax and static boot fields.

```sh
npm ci
npx playwright-core install chromium
npm run verify
git diff --exit-code -- index.html
```

An installed Chromium can be selected with `CHROMIUM_PATH` instead of downloading a browser. Verification runs the build, ESLint, TypeScript checking of JavaScript and the Node/Chromium suites. No production service is needed.

Optional integration tests require Python with Playwright, Chromium and the Bridge dependencies installed. Use a trusted checkout of Bridge at `da02f88`.

```sh
PYTHONPATH=../Antigravity-Telegram-Bridge/src python tests/bridge_smoke.py -v
```

See [ASTRA_CHANGES.md](ASTRA_CHANGES.md) for the comparison, test matrix and deployment boundaries.

Made by Nasaat
