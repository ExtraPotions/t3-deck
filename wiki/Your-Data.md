# Your Data

T3 Deck talks only to T3 Code and the Stream Deck app on your own computer. It sends no statistics, error reports or update checks, and key pictures never load anything from the internet.

## Connections

- **T3 Code:** the local server found through `~/.t3/userdata/server-runtime.json` (`http://127.0.0.1:<port>`). A custom address in `T3DECK_URL` or `serverUrl` must use `https`; plain `http` is accepted only for this computer (`127.0.0.1`, `localhost`, `[::1]`). Any other address is ignored and the log says so.
- **Stream Deck:** the Stream Deck app's local connection for drawing keys and saving settings.

## What It Keeps

| What | Where | Removed by |
| --- | --- | --- |
| T3 Code session token (reads and operates threads, expires after 30 days) | Stream Deck's settings for the plugin; on Windows, the registry under your user | Revoking it in T3 Code |
| Key choices: last project, provider and usage bucket per key, optional server address | `%APPDATA%\T3Deck\preferences.json`; on a Mac `~/AppData/Roaming/T3Deck/preferences.json` | Deleting the `T3Deck` folder |
| Logs: what happened and the kind of any error, never the token or thread text | `logs` inside the plugin folder `com.expdare.t3deck.sdPlugin` | Uninstalling the plugin |

## Removing Everything

1. Revoke the token, which makes any copy left in Stream Deck's settings useless:
   ```bash
   t3 auth session list
   t3 auth session revoke <id>
   ```
   Use the id of the session labelled `Stream Deck (T3 Deck)`. The `t3` command is in `~/.t3/bin`.
2. Uninstall T3 Deck in the Stream Deck app. If its folder `com.expdare.t3deck.sdPlugin` is still in Stream Deck's `Plugins` folder, delete it.
3. Delete the `T3Deck` folder that holds `preferences.json`.
