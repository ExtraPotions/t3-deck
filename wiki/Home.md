<img src="https://raw.githubusercontent.com/ExtraPotions/t3-deck/main/assets/icon.svg" width="64" height="64" alt="">

# T3 Deck Wiki

**T3 Deck** is an Elgato Stream Deck plugin for [T3 Code](https://github.com/pingdotgg/t3code) on **Windows** and **macOS**. It turns your Stream Deck Neo, MK.2, XL, or Stream Deck+ into a tactile control surface for agent approvals, questions, projects, modes, thread triage, and multi-account provider quotas.

## Pages

- **[Installation & Setup](Installation-and-Setup)** — Installing `.streamDeckPlugin`, connecting to T3 Code on Windows and macOS, custom ports, and preferences.
- **[Actions Reference](Actions-Reference)** — Every action, gesture (tap, long-press, rotate, touch), and safety guard.
- **[Usage & Multi-Account Quotas](Usage-and-Multi-Account-Quotas)** — Tracking Claude, multi-account Codex, Cursor / Grok Build, Antigravity (`GEM` / `3P`), hub sources, and all supported agents.
- **[Hardware Layouts & Visuals](Hardware-Layouts-and-Visuals)** — Recommended layouts for Stream Deck Neo, MK.2, XL, and Stream Deck+, plus Info Bar, animations, and standby screensaver.
- **[Troubleshooting & Development](Troubleshooting-and-Development)** — Fixing offline keys, reloading during development, running checks, and building releases.
- **[Your Data](Your-Data)** — What T3 Deck talks to, what it keeps, and how to remove it all.

## How It Connects

T3 Deck connects directly to your local T3 Code server over Effect RPC WebSocket (`orchestrationProtocol=2`) using a scoped session token (`orchestration:read`, `orchestration:operate`) stored in Stream Deck global settings. All protocol and transport code is isolated to `src/t3client.ts`.
