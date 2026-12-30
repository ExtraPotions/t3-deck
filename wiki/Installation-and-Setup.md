# Installation & Setup

## Requirements

- **OS:** Windows 10/11 or macOS 13+
- **Elgato Stream Deck:** 7.6 or newer (required for the Stream Deck Neo Info Bar controller)
- **T3 Code:** Installed and running locally with the `t3` CLI available (`~/.t3/bin/t3.cmd` on Windows, `~/.t3/bin/t3` on macOS)

## Installing from a Release

1. Download **`com.expdare.t3deck.streamDeckPlugin`** from the [latest GitHub Release](https://github.com/ExtraPotions/t3-deck/releases/latest).
2. Double-click the `.streamDeckPlugin` file to install it in the Stream Deck app.
3. Open the **T3 Deck** category in the right-hand actions list and drag actions onto your deck.

> **Upgrading:** When a new version adds actions or changes `manifest.json`, restart the Stream Deck app so new actions appear in the picker.

## Connecting to T3 Code

T3 Deck connects automatically with no manual token copy-paste:

1. **Port discovery order:**
   - `T3DECK_URL` environment variable (if set and `https`, or `http` to this computer)
   - `serverUrl` in `%APPDATA%\T3Deck\preferences.json` (same rule)
   - Live port from `~/.t3/userdata/server-runtime.json` (`http://127.0.0.1:<port>`)
   - Default fallback: `http://127.0.0.1:3773`
2. **Scoped session token:** On first connect (or if a token is rejected), T3 Deck calls `t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 30d --label "Stream Deck (T3 Deck)" --token-only` and saves the bearer token in Stream Deck global settings. To revoke it, see [Your Data](Your-Data).
3. **Desktop navigation:**
   - **Windows:** Discovers the running `T3 Code*` desktop process (caching its PID while alive) and forwards `t3code://threads/<environmentId>/<threadId>` deep links or empty focus handoffs without creating draft threads.
   - **macOS:** Uses `open <t3code://...>` for thread navigation and `open -a "T3 Code"` to focus the app.

## Local Preferences

Non-secret UI state is saved atomically to `%APPDATA%\T3Deck\preferences.json` (`version: 1`):

- `currentProjectId` — Last selected project
- `providers` — Per-key provider pins (restored automatically if Stream Deck drops native settings)
- `windows` — Per-key Usage bucket/window selections
- `serverUrl` — Optional custom T3 Code address (`https`, or `http` to this computer)

If `preferences.json` is invalid or unwritable, T3 Deck preserves the existing file rather than overwriting it and keeps all buttons operational in memory.
