# Actions Reference

All T3 Deck actions use a unified 144×144 status-ring visual language (grey track when idle, full colour when active or waiting on you).

## Project & Thread Navigation

| Action | Gesture | Behaviour |
| --- | --- | --- |
| **Previous Project** | Tap | Steps backward through open projects (alphabetical, wraps around) and opens that project's active thread. Previews the destination project. |
| **Current Project** | Tap | Opens the selected project's active thread without cycling. Can optionally be **pinned to a fixed project** in its Property Inspector (`Project` dropdown) for multi-key decks. |
| **Next Project** | Tap | Steps forward through open projects and opens the destination project's active thread. |
| **Thread Slot** | Tap | Displays open threads across all projects in urgency order (waiting → working → newest). Place multiple keys to build a live thread wall; tap any tile to jump directly to that thread. |
| **Needs You** | Tap | Shows the total count of pending approvals and questions across all projects. Tap to open the oldest waiting thread; repeat taps step through the queue. |
| **Focus T3** | Tap | Brings the running T3 Code desktop window to the foreground. |

## Decisions, Questions & Turn Control

| Action | Gesture | Behaviour |
| --- | --- | --- |
| **Approve / Deny** | Tap | Accepts or declines the oldest waiting approval in the current project (`command`, `file-read`, `file-change`, `permission`). |
| **Question Option** | Tap | Place 2–3 keys to display option choices for the waiting question. Automatically steps sequentially through multi-question cards (`1/2 → 2/2`) before submitting combined answers. Overflow or `multiSelect` cards open the waiting thread in T3 Code. |
| **Progress** | Tap | Shows active thread phase (`Working`, `Done`, `Error`, `Stopped`, `Idle`) or todo-plan progress (`done/total` + current step). Tap opens the active thread (or focuses T3 Code if idle). |
| **Stop Turn** | Tap / Hold | **Short tap:** Sends graceful `run.interrupt` to the active run. **Hold (~1 s):** Escalates to `orchestration.forceStopThread` if the run is still active. |

### Safety Guards

Decision and question keys enforce four guards so accidental or stale presses never misfire:

1. **Shown-match:** A key only responds to the exact request it was actively displaying.
2. **1-second visibility:** A request must be visible on the key for at least 1 s before a press is accepted.
3. **Single-send:** No request ID can be answered twice.
4. **1.5-second lockout:** Brief cooldown after each dispatched response so rapid double-taps cannot answer the next queued request.

## Mode Toggles & Triage

| Action | Gesture | Behaviour |
| --- | --- | --- |
| **Plan / Default Mode** | Tap | Toggles the active thread between **Default** and **Plan** interaction modes (`thread.interaction-mode.set`). |
| **Approval Mode** | Tap | Cycles the active thread's runtime permission mode (`thread.runtime-mode.set`): **Ask** (`approval-required`) → **Edits** (`auto-accept-edits`) → **Auto** (`auto`) → **Full** (`full-access`). |
| **Settle / Snooze** | Tap / Hold | **Short tap:** Settles or reopens the active thread (`thread.settle` / `thread.unsettle`). **Hold (~600 ms):** Snoozes the thread for 1 hour or wakes a snoozed thread (`thread.snooze` / `thread.unsnooze`). |

After a settle or snooze, the thread stays on **Settle / Snooze** for 10 seconds, so a second press undoes it. These keys, and **Stop Turn**, act only on a thread in the selected project. While that project is hidden (for example once its last open thread is settled) and the deck shows another project in its place, they turn grey and a press shows an alert. The grey Plan / Default Mode, Approval Mode and Settle / Snooze keys show the selected project's name, so you can see which project they wait on.

## Quotas, Displays & Dials

| Action | Controller | Gesture | Behaviour |
| --- | --- | --- | --- |
| **Usage** | Keypad | Tap / Hold | **Short tap:** Cycles buckets and unclaimed sibling accounts (persisted). **Hold (~600 ms):** Probes live quota via `server.refreshProviders`. |
| **Info Bar** | Neo | Display | `232×50` strip showing active step/alert, todo bar, waiting-project badge with the waiting project's name, and framed clock card. |
| **T3 Dial** | Encoder (Stream Deck+) | Rotate / Push / Touch | **Rotate:** Scrubs Projects, Usage buckets, or the `Needs You` queue. **Push:** Opens thread or refreshes quota. **Touch strip:** Switches between `Project`, `Usage`, and `Queue` modes. |
