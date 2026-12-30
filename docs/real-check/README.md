# Real check

Things to try on the real deck, with the real Stream Deck app and the real T3 Code, before calling a change done. The tests use stand-ins (a fake T3 Code socket, key art as SVG text); this list is for the real thing.

## Start

- **Open:** the Stream Deck app with T3 Deck installed (a release package, or this repo's plugin folder linked into Stream Deck's `Plugins` folder), and T3 Code running on the same computer.
- **Right build:** the running plugin's `node` process has `"version":"x.y.z.0"` after `com.expdare.t3deck` in its `-info` argument; it must match `manifest.json`. A `manifest.json` change loads only after a full Stream Deck app restart; code-only changes load with `npm run reload`.
- **Apart from real work:** anything that changes a thread runs on a throwaway thread. `node tools/live-check.cjs` creates one in the project whose folder is this repo, walks the thread commands on it, deletes it and revokes its 10-minute session.
- **Close:** delete any throwaway thread and revoke any session you issued (`t3 auth session revoke <id>`).

## Never

- Answer an approval or a question, settle, snooze, stop or change the mode of a real thread.
- Press keys or open the Stream Deck window on a deck someone is using, or change its settings or token.
- Edit Stream Deck profile files while the app runs, or without a backup.
- Print, log or paste the plugin's token.

Names, accounts and machine paths go in `local.md` here and proof in `evidence/`; Git ignores both.

## Table

| Feature | Last tried | Build | Where | Result |
| --- | --- | --- | --- | --- |
| [Connecting to T3 Code](connecting.md) | 2026-12-30 | 0.5.6.0 | Windows 11, Stream Deck Neo | partly: steps 1 and 2 work (plugin log `T3 online` 2 s after an app restart, version read from the process); the keys themselves not looked at; steps 3 to 5 not tried because the deck was in use |
| [Usage keys](usage-keys.md) | not tried yet | | | T3 Code's real provider list read on 2026-12-30: no provider sends an icon address, so no key looks different in 0.5.6 |
