import streamDeck from "@elgato/streamdeck";

import { ApproveAction, AskAction, CurrentProjectAction, DenyAction, FocusAction, InfobarAction, PlanAction, PreviousProjectAction, ProgressAction, ProjectAction, StopAction, UpdateAction, UsageAction } from "./actions";
import { Board } from "./board";
import { T3Client } from "./t3client";
import { UpdateWatcher } from "./update";

// Info level only: trace logging would record settings, which hold the T3 token.
streamDeck.logger.setLevel("info");

type Globals = { t3Token?: string };

const client = new T3Client(
	"http://127.0.0.1:3773",
	{
		load: async () => (await streamDeck.settings.getGlobalSettings<Globals>()).t3Token,
		save: async (token) => streamDeck.settings.setGlobalSettings<Globals>({ t3Token: token }),
	},
	(msg) => streamDeck.logger.info(msg),
);
const updates = new UpdateWatcher();

let pending: NodeJS.Timeout | undefined;
const refresh = (): void => {
	clearTimeout(pending);
	pending = setTimeout(() => {
		// Follow the current project's active thread so the progress bar has its todo list.
		client.follow(board.online ? board.activeThread()?.id : undefined);
		for (const a of actions) a.render();
	}, 30);
};

const board = new Board(client, refresh);
board.debug = (m) => streamDeck.logger.info(m);
const ctx = { client, board, updates, refresh };
const actions = [new ProjectAction(ctx), new CurrentProjectAction(ctx), new ProgressAction(ctx), new ApproveAction(ctx), new DenyAction(ctx), new UsageAction(ctx), new AskAction(ctx), new UpdateAction(ctx), new PlanAction(ctx), new InfobarAction(ctx), new FocusAction(ctx), new StopAction(ctx), new PreviousProjectAction(ctx)];
for (const a of actions) streamDeck.actions.registerAction(a);

client.on("change", refresh);
updates.on("change", refresh);
// The info bar clock and reset labels age; redraw every 15 s (unchanged images are skipped).
setInterval(refresh, 15_000);

await streamDeck.connect();
client.start();
updates.start();
