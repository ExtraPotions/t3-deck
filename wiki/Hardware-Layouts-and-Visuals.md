# Hardware Layouts & Visuals

![Stream Deck Neo Pages](https://raw.githubusercontent.com/ExtraPotions/t3-deck/main/assets/showcase-neo.png)

![Modes, All-Agent Branding & Stream Deck+ Dials](https://raw.githubusercontent.com/ExtraPotions/t3-deck/main/assets/showcase-controls.png)

## Stream Deck Neo (8 Keys + Info Bar)

| Page | Row | Slot 1 | Slot 2 | Slot 3 | Slot 4 |
| --- | --- | --- | --- | --- | --- |
| **1** | Top | Previous Project | Current Project | Next Project | Focus T3 |
| **1** | Bottom | Approve | Deny | Progress | Stop Turn |
| **2** | Top | Question Option | Question Option | Question Option | Needs You |
| **2** | Bottom | Usage (Claude) | Usage (Codex) | Usage (Cursor) | Usage (Antigravity) |

- **Neo Display Strip:** Place **Info Bar** (`232×50`).
- **Optional Page 3:** Place **Plan / Default Mode**, **Approval Mode**, **Settle / Snooze**, and extra **Thread Slot** or pinned **Current Project** keys.

## Stream Deck MK.2 (15 Keys) & XL (32 Keys)

Bigger decks let you eliminate page flipping:

- **Top row:** Previous / Current / Next Project + 1–2 **Pinned Current Project** keys (configured via the `Project` dropdown) + Focus T3.
- **Middle row:** Approve, Deny, Progress, Stop Turn, **Plan / Default Mode**, **Approval Mode**, **Settle / Snooze**, Needs You.
- **Thread wall (XL / MK.2):** Place 4–8 **Thread Slot** keys to see every active/waiting thread live and jump directly to any of them with one tap.
- **Quota row:** Dedicated **Usage** keys per account or bucket (e.g. separate `Codex Pro`, `Codex Plus`, `Antigravity GEM`, and `Antigravity 3P` keys side by side).

## Stream Deck+ (8 Keys + 4 Dials + Touch Strip)

Place up to 4 **T3 Dial** (`Encoder`) actions along the touch strip (`200×100` each):

- **Dial 1 (`Project`):** Rotate to cycle projects; push to open active thread.
- **Dial 2 (`Usage`):** Rotate through all provider buckets and accounts; push to refresh live quota.
- **Dial 3 (`Queue`):** Rotate through waiting approvals/questions; push to jump directly to the selected request.
- Tap any dial's touch strip at any time to cycle its mode (`Project` → `Usage` → `Queue`).

## Revamped Info Bar & Live Animations

- **232×50 Info Bar:** Features a phase-coloured left status rail, halo beacon, clipped title/subtitle, todo progress bar with animated working sheen (or blue scanner rail when working without todos), amber other-projects waiting count badge (the subtitle then names the first waiting project), and a framed clock card.
- **Demand-driven animations:** A 400 ms animation loop runs **only** while an agent is working, an approval/question is waiting, or a Usage key is refreshing. When idle, T3 Deck drops back to a calm 15 s clock refresh with zero unnecessary key redraws.

## Stream Deck Neo Standby Screensaver

T3 Deck includes a **480×320** standby screensaver (`assets/screensaver/t3-deck-neo.gif`, 80 frames, 8 s seamless loop, plus static PNG) featuring a radial slate vignette, 4×2 key-matrix wave, breathing crimson halo, specular T3 sheen, and recessed crimson comet rail.

To install on your Neo:
1. Open Stream Deck **Preferences → Devices → Stream Deck Neo → Set Screensaver → Image from file**.
2. Select `t3-deck-neo.gif` (from the repo or any GitHub Release) and choose **Set Animation**.
3. Set **Sleep After** to control when standby starts.
