import streamDeck from "@elgato/streamdeck";

import {
	ApproveAction,
	AskAction,
	CurrentProjectAction,
	DeckDialAction,
	DenyAction,
	FocusAction,
	InfobarAction,
	InteractionModeAction,
	NeedsYouAction,
	PlanAction,
	PreviousProjectAction,
	ProgressAction,
	ProjectAction,
	pruneGuards,
	RuntimeModeAction,
	StopAction,
	ThreadSlotAction,
	TriageAction,
	UpdateAction,
	UsageAction,
} from "./actions";
import { Board } from "./board";
import { discoverServerUrl, T3Client } from "./t3client";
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

const baseUrl = discoverServerUrl({ preferredUrl: preferences.serverUrl, warn: (msg) => streamDeck.logger.warn(msg) });

const client = new T3Client(
	baseUrl,
	{
		load: async () => (await streamDeck.settings.getGlobalSettings<Globals>()).t3Token,
		save: async (token) => streamDeck.settings.setGlobalSettings<Globals>({ t3Token: token }),
	},
	(msg) => streamDeck.logger.info(msg),
);

let pending: NodeJS.Timeout | undefined;
let animTick = 0;
let animTimer: NodeJS.Timeout | undefined;

const refresh = (): void => {
	clearTimeout(pending);
	pending = setTimeout(() => {
		board.beginFrame();
		try {
			pruneGuards(client);
			// Follow the current project's active thread so the progress bar has its todo list.
			const active = board.online ? board.activeThread() : undefined;
			client.follow(active?.id);
			for (const a of actions) a.render();
			const animate =
				board.online &&
				(usageAction.isAnimating() ||
					board.needsYouQueue().length > 0 ||
					(!!active && board.phaseOf(active) === "working"));
			if (animate && !animTimer) {
				animTimer = setInterval(() => {
					animTick = (animTick + 1) % 240;
					refresh();
				}, 400);
			} else if (!animate && animTimer) {
				clearInterval(animTimer);
				animTimer = undefined;
				animTick = 0;
			}
		} finally {
			board.endFrame();
		}
	}, 30);
};

const board = new Board(client, refresh, preferences);
board.debug = (m) => streamDeck.logger.info(m);
const ctx = { client, board, refresh, preferences, tick: () => animTick };
const usageAction = new UsageAction(ctx);
const actions = [
	new ProjectAction(ctx),
	new CurrentProjectAction(ctx),
	new ProgressAction(ctx),
	new ApproveAction(ctx),
	new DenyAction(ctx),
	usageAction,
	new AskAction(ctx),
	new UpdateAction(ctx),
	new PlanAction(ctx),
	new InfobarAction(ctx),
	new FocusAction(ctx),
	new StopAction(ctx),
	new PreviousProjectAction(ctx),
	new NeedsYouAction(ctx),
	new InteractionModeAction(ctx),
	new RuntimeModeAction(ctx),
	new TriageAction(ctx),
	new ThreadSlotAction(ctx),
	new DeckDialAction(ctx),
];
for (const a of actions) streamDeck.actions.registerAction(a);

client.on("change", refresh);
// The info bar clock and reset labels age; redraw every 15 s (unchanged images are skipped).
setInterval(refresh, 15_000);

await streamDeck.connect();
client.start();
