<img src="assets/icon.svg" width="64" height="64" alt="">

# T3 Deck

Hardware control surface for [T3 Code](https://github.com/pingdotgg/t3code) on **Elgato Stream Deck** (Neo, MK.2, XL, and Stream Deck+ on **Windows** and **macOS**).

Approve or deny tool requests, answer multi-question prompts, toggle Plan/Approval modes, settle or snooze threads, switch projects, follow active todo progress on the Neo Info Bar or Stream Deck+ dials, and monitor live multi-account provider quotas without leaving your editor.

> **Full documentation:** Browse the **[T3 Deck Wiki](wiki/Home.md)** (also published on the [GitHub Wiki](https://github.com/ExtraPotions/t3-deck/wiki)) for setup, every action & gesture, multi-account quotas, bigger layouts, and troubleshooting.

![T3 Deck Stream Deck Neo Showcase](assets/showcase-neo.png)

## Download & Install

Requires **Windows 10/11** or **macOS 13+**, **Stream Deck 7.6+**, and a local **T3 Code** desktop installation.

1. Download **`com.expdare.t3deck.streamDeckPlugin`** from the [latest release](https://github.com/ExtraPotions/t3-deck/releases/latest).
2. Double-click the downloaded `.streamDeckPlugin` file to install it into the Stream Deck app.
3. Drag **T3 Deck** actions onto your Stream Deck (including the **Info Bar** on Stream Deck Neo or **T3 Dial** on Stream Deck+). T3 Deck automatically discovers T3 Code's local port via `~/.t3/userdata/server-runtime.json` and issues a scoped session token on first connect.

## Features

- **Guarded approvals & multi-question prompts:** One-tap **Approve**, **Deny**, and **Question Option** keys (stepping sequentially through multi-question cards `1/2 → 2/2`) with visibility, single-send, and lockout guards so stale or accidental presses never fire.
- **Mode toggles, triage & force-stop:** Flip **Plan / Default Mode**, cycle **Approval Mode** (`Ask` → `Edits` → `Auto` → `Full`), **Settle / Snooze** threads (tap to settle, hold to snooze 1 h), and hold **Stop Turn** (~1 s) to escalate to `forceStopThread`.
- **Multi-key layouts & Stream Deck+ dials:** **Previous / Current / Next Project** (with optional pinned projects via Property Inspector), **Thread Slot** live thread walls for MK.2 / XL decks, **Needs You** cross-project queue, and **T3 Dial** (`200×100` touch strip) for Stream Deck+.
- **All-agent & multi-account Usage keys:**
  - Built-in logos for **Claude**, **Codex**, **Cursor / Grok Build**, **Antigravity**, **OpenCode**, **GitHub Copilot**, **Kiro**, **Grok**, **Muse**, **Pi**, and **fx**, plus embedded (`data:image/`) `iconUrl` pictures and hub `usageLimitSources`.
  - Tracks multiple accounts (`PRO`, `PLUS`, `1`) and model buckets (`GEM`, `3P`, `Fable`) independently; **short tap** cycles buckets & unclaimed sibling accounts (persisted with cycle-position dots), and **long-press (~600 ms)** probes live quota (`server.refreshProviders`) with amber staleness cues.
- **Revamped Neo Info Bar & live animations:** 232×50 display strip showing active step progress, waiting-project count, approval alerts, and a framed clock card. Subtle demand-driven animations run only while an agent is working, waiting on you, or refreshing quota.

![T3 Deck Modes, Agent Branding & Stream Deck+ Dials](assets/showcase-controls.png)

## Actions & Controls

| Action | Gesture | Behaviour |
| --- | --- | --- |
| **Previous / Current / Next Project** | Tap | Switch projects and open the project's active thread (Current Project can be pinned to a fixed project) |
| **Focus T3** | Tap | Bring the running T3 Code desktop window to the foreground |
| **Approve / Deny** | Tap | Accept or decline the visible approval request (1 s visibility + 1.5 s lockout guard) |
| **Progress** | Tap | Show active phase or todo progress (`done/total`); tap to open active thread |
| **Stop Turn** | Tap / Hold | Short tap sends `run.interrupt`; hold (~1 s) escalates to `forceStopThread` |
| **Question Option** | Tap | Answer single or multi-question cards (`1/2 → 2/2`) right from the deck |
| **Needs You** | Tap | Cycle through waiting approvals and questions across all projects |
| **Plan / Default Mode** | Tap | Toggle the active thread between Default and Plan interaction modes |
| **Approval Mode** | Tap | Cycle runtime permission mode (`Ask` → `Edits` → `Auto` → `Full`) |
| **Settle / Snooze** | Tap / Hold | Short tap settles/reopens the active thread; hold (~600 ms) snoozes 1 h / wakes |
| **Thread Slot** | Tap | Multi-key live thread wall for MK.2 / XL decks; tap to open that exact thread |
| **Usage** | Tap / Hold | Short tap cycles buckets & sibling accounts; hold (~600 ms) refreshes live quota |
| **Info Bar** | Display | Neo strip (`232×50`) with status rail, todo bar, alert beacon, and clock |
| **T3 Dial** | Rotate / Push / Touch | Stream Deck+ `200×100` encoder dial for Projects, Usage quotas, and Queue |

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

## Your Data

T3 Deck talks only to T3 Code and the Stream Deck app on your own computer. It sends no statistics, error reports or update checks, and key pictures never load anything from the internet. A custom server address must use `https`; plain `http` is accepted only for this computer.

What it keeps:

- **A T3 Code session token** in Stream Deck's settings for the plugin (on Windows, in the registry under your user). It can read and operate your threads and expires after 30 days, when T3 Deck asks T3 Code for a new one.
- **Your key choices** (last project, provider and usage bucket per key, optional server address) in `%APPDATA%\T3Deck\preferences.json`, or `~/AppData/Roaming/T3Deck/preferences.json` on a Mac.
- **Logs** in the plugin's `logs` folder. They record what happened and the kind of any error, never the token or thread text.

To remove everything:

1. Revoke the token, which makes any copy left in Stream Deck's settings useless: run `t3 auth session list`, then `t3 auth session revoke <id>` for the session labelled `Stream Deck (T3 Deck)`. The `t3` command is in `~/.t3/bin`.
2. Uninstall T3 Deck in the Stream Deck app. If its folder `com.expdare.t3deck.sdPlugin` is still in Stream Deck's `Plugins` folder, delete it; the logs are inside.
3. Delete the `T3Deck` folder that holds `preferences.json`.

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
