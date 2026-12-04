# T3 Deck

Stream Deck plugin (`com.expdare.t3deck`) for the Stream Deck Neo on Desktop. It shows T3 Code projects, approvals, questions and provider usage, and drives the Neo info bar. Author: expDARE.

- Start with `HANDOFF.md`: current state, how the T3 protocol works, owned files.
- Build: `npm run build`. The plugin is linked into Stream Deck from `com.expdare.t3deck.sdPlugin`. To reload code, kill the plugin's `node.exe`; manifest changes need a Stream Deck app restart.
- Protocol code lives only in `src/t3client.ts`. T3 Code Nightly changes often, so check the installed server bundle before changing it.
- Never dispatch approvals or question answers to real user threads. Test against a throwaway thread.
- Never log or print the plugin's T3 token; it lives in Stream Deck global settings.
- T3 Deck must never download, stage, or run a T3 Code installer or change an environment's release channel. The legacy update action UUID is a focus shortcut. Leave updates and database compatibility checks to T3 Code.
- Edit Stream Deck profile files only with the app closed, and back them up first.
