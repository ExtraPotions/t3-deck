# Usage Keys

Not tried yet: the steps are a guess until someone walks them on a deck.

**What it does:** a Usage key shows one provider account's remaining quota with the provider's logo. Tap cycles its buckets and unclaimed sibling accounts; hold asks T3 Code for a fresh reading.

**Ways in:** the Usage action on any key; the T3 Dial in Usage mode on Stream Deck+; the provider and bucket menus in the key's settings.

## Try it

1. Put a Usage key on the deck and pick a provider. It shows the provider's logo, name and percent left, with a badge such as `PRO` or `PLUS` for a second account.
2. Tap it. The next bucket or account shows, and the dots under it move.
3. Hold it for about a second. It animates while T3 Code refreshes, then shows the new reading.
4. Pick a provider with no built-in logo. It shows its own picture only if T3 Code sends one embedded (`data:image/`), otherwise its first two letters. It never loads a picture from the internet.
5. Restart the Stream Deck app. Every key comes back with the same provider and bucket.

## Stand-ins

- `tools/actions-and-ui.test.cjs` checks key art as SVG text, including the icon rule. Compared with T3 Code's real provider list on 2026-12-30: 13 providers, none sends an icon address.

## Traps

- Stream Deck sometimes drops a key's settings; the plugin restores provider and bucket from `preferences.json`.
