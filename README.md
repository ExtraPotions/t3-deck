# T3 Deck

Hardware control surface for [T3 Code](https://github.com/pingdotgg/t3code) on the **Elgato Stream Deck Neo** (Windows).

Approve or deny tool requests, answer agent questions, switch projects, follow active todo progress on the Neo Info Bar, and monitor live provider quotas across multiple accounts and model buckets without leaving your editor.

![T3 Deck Stream Deck Neo Showcase](assets/showcase-neo.png)

## Download & Install

Requires **Windows 10/11**, **Stream Deck 7.6+**, and a local **T3 Code** desktop installation.

1. Download **`com.expdare.t3deck.streamDeckPlugin`** from the [latest release](https://github.com/ExtraPotions/t3-deck/releases/latest).
2. Double-click the downloaded `.streamDeckPlugin` file to install it into the Stream Deck app.
3. Drag **T3 Deck** actions onto your Stream Deck Neo (including the **Info Bar** onto the Neo display strip). T3 Deck automatically discovers T3 Code's local port via `~/.t3/userdata/server-runtime.json` and issues a scoped session token on first connect.

## Features

- **Guarded approvals & questions:** One-tap **Approve**, **Deny**, and **Question Option** keys with visibility, single-send, and lockout guards so stale or accidental presses never fire.
- **Cross-project queue (`Needs You`):** Shows the live count of waiting approvals and questions across all projects; tap to jump straight to the oldest waiting thread.
- **Project navigation & focus:** **Previous**, **Current**, and **Next Project** keys deep-link directly to each project's active thread without creating draft threads; **Focus T3** brings the running app to the foreground.
- **Multi-account & multi-bucket Usage keys:**
  - Tracks **Claude**, **Codex** (multiple accounts such as `PRO` and `PLUS`), **Cursor / Grok Build**, and **Antigravity** (`GEM` and `3P` buckets) independently.
  - **Short tap** cycles buckets and unclaimed sibling accounts on a single key (persisted across page switches and restarts) with compact cycle-position dots.
  - **Long-press (~600 ms)** probes live quota via T3 Code (`server.refreshProviders`) with an animated border sweep; readings older than 15 minutes tint amber.
  - Configure fixed provider and bucket pins anytime from the Stream Deck Property Inspector (`Provider` + `Bucket` dropdowns).
- **Revamped Neo Info Bar & live animations:** 232×50 display strip showing active step progress, waiting-project count, approval alerts, and a framed clock card. Subtle demand-driven animations run only while an agent is working, waiting on you, or refreshing quota.

## Actions & Controls

| Action | Gesture | Behaviour |
| --- | --- | --- |
| **Previous / Current / Next Project** | Tap | Switch projects and open the project's active thread in T3 Code |
| **Focus T3** | Tap | Bring the running T3 Code desktop window to the foreground |
| **Approve / Deny** | Tap | Accept or decline the visible approval request (1 s visibility + 1.5 s lockout guard) |
| **Progress** | Tap | Show active phase or todo progress (`done/total`); tap to open active thread |
| **Stop Turn** | Tap | Interrupt the active turn (`run.interrupt`) |
| **Question Option** | Tap | Answer the waiting question's 1st/2nd/3rd option (or open T3 on overflow) |
| **Needs You** | Tap | Cycle through waiting approvals and questions across all projects |
| **Usage** | Tap / Hold | Short tap cycles buckets & sibling accounts; hold (~600 ms) refreshes live quota |
| **Info Bar** | Display | Neo strip (`232×50`) with status rail, todo bar, alert beacon, and clock |

## Recommended Neo Layout

| Page | Row | Slot 1 | Slot 2 | Slot 3 | Slot 4 |
| --- | --- | --- | --- | --- | --- |
| **1** | Top | Previous Project | Current Project | Next Project | Focus T3 |
| **1** | Bottom | Approve | Deny | Progress | Stop Turn |
| **2** | Top | Question Option | Question Option | Question Option | Needs You |
| **2** | Bottom | Usage (Claude) | Usage (Codex) | Usage (Cursor) | Usage (Antigravity) |

Neo Display Strip: **Info Bar**.

## Neo Standby Screensaver

An animated **480×320** standby screensaver (`80` frames, `8 s` loop) matching T3 Deck's slate-and-crimson palette is included in [assets/screensaver](assets/screensaver/README.md) and attached to every release.

![T3 Deck Neo Standby Screensaver](assets/screensaver/t3-deck-neo.gif)

Install in Stream Deck via **Preferences → Devices → Stream Deck Neo → Set Screensaver → Image from file**, select `t3-deck-neo.gif`, and choose **Set Animation**.

## Development

```bash
npm install
npm run check   # TypeScript typecheck, automated test & policy suite, Rollup build
npm run reload  # Restart the running Stream Deck plugin process after rebuilding
```

To build a distributable `.streamDeckPlugin` bundle:

```bash
npx streamdeck pack com.expdare.t3deck.sdPlugin --ignore-validation --no-update-check -f -o dist
```

## License

[MIT](LICENSE) — Copyright © 2026 expDARE.
