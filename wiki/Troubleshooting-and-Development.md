# Troubleshooting & Development

## Troubleshooting

### Keys show "T3 offline"
- Confirm **T3 Code** is running locally and `~/.t3/userdata/server-runtime.json` exists.
- Check the latest plugin log at `com.expdare.t3deck.sdPlugin/logs/com.expdare.t3deck.0.log` (the plugin logs at `info` level and never logs tokens or thread text).
- If T3 Code runs on a non-standard port, set `T3DECK_URL` or `serverUrl` in `%APPDATA%\T3Deck\preferences.json`. Another computer's address must use `https`; T3 Deck ignores a plain `http` address that isn't this computer and logs a warning.

### New actions don't appear in Stream Deck's picker
- Code changes reload via `npm run reload`, but any change to `manifest.json` (new actions, layouts, icons, or version bump) requires a **full Stream Deck app restart**.

### Usage quota looks stale
- Readings older than 15 minutes tint their bottom caption amber. **Hold the Usage key for ~600 ms** to trigger `server.refreshProviders` directly from the deck.

### Focus / project navigation doesn't raise T3 Code
- On Windows, T3 Deck discovers the running `T3 Code*` executable and hands off `t3code://` links via Electron's single-instance activation channel (exit code `130` is expected and handled). Make sure T3 Code Desktop is running.
- On macOS, T3 Deck invokes `open` for `t3code://` links and `open -a "T3 Code"` to focus.

## Development

```bash
npm install
npm run check   # TypeScript typecheck, full test & policy suite, Rollup build
npm run reload  # Restart the running Stream Deck plugin process after rebuilding
```

### Regenerating Icons & Screensaver

```powershell
# Action and key PNG icons (20/40/72/144)
powershell.exe -ExecutionPolicy Bypass -File tools/icons.ps1 -Out com.expdare.t3deck.sdPlugin/imgs

# 480x320 Neo screensaver PNG & 80-frame GIF (requires Python + Pillow)
python tools/build-screensaver.py
```

### Packaging a `.streamDeckPlugin` Bundle

```bash
npx streamdeck pack com.expdare.t3deck.sdPlugin --ignore-validation --no-update-check -f -o dist
```

(`--ignore-validation` is needed because `@elgato/cli` 1.10.4 ships an older manifest schema that predates Stream Deck 7.6's `Neo` controller.)

### Automated Checks & CI

`npm run check` runs TypeScript (`tsc --noEmit`), unit tests (`tools/*.test.cjs`), and repository policy checks (`tools/policy-checks.cjs`) verifying:
- Protocol and transport code stays isolated in `src/t3client.ts`
- Logging stays at `info` level with no token logging
- Manifest version matches `package.json`, Neo `MinimumVersion >= 7.6`, and all PNG icons have valid IHDR dimensions
- Property Inspector UI uses rounded rectangles and avoids checkboxes/pills

GitHub Actions (`.github/workflows/ci.yml`) runs `npm run check` automatically on both **Windows** and **macOS** for every push, tag, and pull request.
