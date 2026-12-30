# Usage & Multi-Account Quotas

T3 Deck reads live provider usage limits directly from T3 Code's `subscribeServerConfig` stream and hub `usageLimitSources`.

## Multi-Account Tracking (e.g. Codex Pro & Codex Plus)

T3 Deck identifies providers by exact `instanceId` first (falling back to `driver` only for legacy pins), so multiple accounts under the same provider never collide:

- **Single key (tap to cycle):** If you place one **Usage** key for Codex, short-tapping it cycles through all unclaimed distinct Codex accounts and their windows (for example: `PRO 2% 7d` → `PLUS 64% 7d` → `PLUS 100% 5h`), persisting both account and bucket across page flips and restarts.
- **Multiple keys (isolated):** If you place two Codex keys (one pinned to `Codex Pro`, one to `Codex Plus`), each key stays locked to its own account and cycles only its own windows.
- **Same-account deduplication:** Wrapper instances that share the same authenticated email/workspace (such as `Claude` and `ClaudeAPI`) are excluded from tap cycling to avoid duplicate stops, while still selectable explicitly in the **Provider** dropdown.

## Multi-Bucket Providers (e.g. Antigravity Gemini & Claude/GPT)

Providers with separate model-family buckets (such as Antigravity's `Gemini Models` and `Claude and GPT models`, or Claude's `Weekly` and `Weekly · Fable`) can be tracked two ways:

1. **Short-tap cycling:** Tap the key on your deck to step through every bucket. Your selection sticks across page switches and Stream Deck restarts.
2. **Property Inspector (`Provider` + `Bucket`):** Select the key in the Stream Deck app to pin a specific provider and bucket—including family auto groups like **Gemini (Auto)** or **Claude & GPT (Auto)**, which track the tightest window within that model family.

## Badges, Cycle Dots & Live Refresh

- **Word & number badges:** Shown beside an unobstructed provider mark at 16 px bold inside a crimson rounded rectangle:
  - `PRO`, `PLUS`, `API`, `GEM`, `3P`
  - Trailing digits or keycap numbers (e.g. `Codex 2` → `2`, `Codex #️⃣1️⃣` → `1`)
- **Cycle-position dots:** Multi-bucket / multi-account keys show compact dots along the top edge indicating how many stops exist and which stop is active.
- **Hold to refresh (~600 ms):** Holding any Usage key triggers `server.refreshProviders` for that provider, animating a blue border sweep and flashing `OK` on completion without cycling the bucket.
- **Staleness cue:** If a provider's `checkedAt` timestamp is older than 15 minutes, its bottom caption tints amber so you know to hold-refresh.

## Supported Agents & Hub Sources

Built-in vector logos are included for:

- **Claude** (`claudeAgent`)
- **Codex / OpenAI** (`codex`)
- **Cursor / Grok Build** (`cursor`)
- **Antigravity** (`antigravity`)
- **OpenCode** (`opencode`)
- **GitHub Copilot** (`acpRegistry`)
- **Kiro** (`kiro`), **Grok** (`grok`), **Muse** (`muse`), **Pi** (`pi`), **fx** (`fx`)

Any other provider exposing an embedded `data:image/` `iconUrl` renders its icon automatically; remote icon addresses are never loaded, and those keys show the provider's initials. Accounts reported via T3 Code's `usageLimitSources` (`usageLimitSourcesUpdated`) are merged into the provider list as selectable hub Usage entries.
