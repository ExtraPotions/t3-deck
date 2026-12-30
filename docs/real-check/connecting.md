# Connecting to T3 Code

Steps 1 and 2 walked on 2026-12-30; steps 3 to 5 not tried yet.

**What it does:** finds the local T3 Code server, gets a scoped token from the `t3` command and keeps every key live. Without T3 Code, keys show "T3 offline" and the plugin keeps retrying.

**Ways in:** automatic when the plugin starts; the `T3DECK_URL` environment variable; `serverUrl` in `preferences.json`; a rejected token.

## Try it

1. With T3 Code running, restart the Stream Deck app. Within a few seconds the keys show projects, threads and usage, and the plugin log says `T3 online: <n> threads in first snapshot page`.
2. Check the build: the plugin's `node` process shows the `manifest.json` version (see the README's Start).
3. Quit T3 Code. Within a minute the keys show "T3 offline" and the log says `T3 offline: ...; retrying in ...`. Start T3 Code again: the keys come back without touching the deck.
4. Address rule: set `serverUrl` to `http://` plus another computer's address and restart the plugin. The log says `serverUrl ignored: use https, or plain http only to this computer`, and the deck connects to the local T3 Code.
5. New token: revoke the plugin's session (`t3 auth session list`, then `t3 auth session revoke <id>` for `Stream Deck (T3 Deck)`). On the next connect the log says `T3 token was rejected; issuing a new one`, and `t3 auth session list` shows a new `Stream Deck (T3 Deck)` session that expires in 30 days.

Steps 3 to 5 disturb the deck: only on a computer nobody is using.

## Stand-ins

- `tools/protocol-and-board.test.cjs` fakes the socket and the ticket request for the connection cycle, the address rule and the log lines. Compared with the real plugin log on 2026-12-30.
- `tools/live-check.cjs` is no stand-in: it drives the real T3 Code on a throwaway thread.

## Traps

- `npm run reload` reloads code only; a new version in `manifest.json` needs a full app restart.
- The `-info` argument also holds the Windows version in a `"version"` field; read the one after `com.expdare.t3deck`.
