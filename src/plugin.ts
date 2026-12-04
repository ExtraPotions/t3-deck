import streamDeck from "@elgato/streamdeck";

import { ApproveAction, AskAction, CurrentProjectAction, DenyAction, FocusAction, InfobarAction, NeedsYouAction, PlanAction, PreviousProjectAction, ProgressAction, ProjectAction, pruneGuards, StopAction, UpdateAction, UsageAction } from "./actions";
import { Board } from "./board";
import { T3Client } from "./t3client";
import { Preferences } from "./preferences";

// Info level only: trace logging would record settings, which hold the T3 token.
streamDeck.logger.setLevel("info");

type Globals = { t3Token?: string };

const preferences = new Preferences();
try {
	await preferences.load();
} catch {
	streamDeck.logger.warn("Could not load preferences; existing file preserved");
}

const baseUrl = process.env.T3DECK_URL?.trim() || preferences.serverUrl || "http://127.0.0.1:3773";

const client = new T3Client(
	baseUrl,
	{
		load: async () => (await streamDeck.settings.getGlobalSettings<Globals>()).t3Token,
		save: async (token) => streamDeck.settings.setGlobalSettings<Globals>({ t3Token: token }),
	},
	(msg) => streamDeck.logger.info(msg),
);

let pending: NodeJS.Timeout | undefined;
const refresh = (): void => {
	clearTimeout(pending);
	pending = setTimeout(() => {
		board.beginFrame();
		try {
			pruneGuards(client);
			// Follow the current project's active thread so the progress bar has its todo list.
			client.follow(board.online ? board.activeThread()?.id : undefined);
			for (const a of actions) a.render();
		} finally {
			board.endFrame();
		}
	}, 30);
};

const board = new Board(client, refresh, preferences);
board.debug = (m) => streamDeck.logger.info(m);
const ctx = { client, board, refresh, preferences };
const actions = [new ProjectAction(ctx), new CurrentProjectAction(ctx), new ProgressAction(ctx), new ApproveAction(ctx), new DenyAction(ctx), new UsageAction(ctx), new AskAction(ctx), new UpdateAction(ctx), new PlanAction(ctx), new InfobarAction(ctx), new FocusAction(ctx), new StopAction(ctx), new PreviousProjectAction(ctx), new NeedsYouAction(ctx)];
for (const a of actions) streamDeck.actions.registerAction(a);

client.on("change", refresh);
// The info bar clock and reset labels age; redraw every 15 s (unchanged images are skipped).
setInterval(refresh, 15_000);

await streamDeck.connect();
client.start();
