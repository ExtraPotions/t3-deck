const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { loadSource } = require("./test-helpers.cjs");

function makeKey(id, row = 0, col = 0) {
	const images = [];
	const feedbacks = [];
	let okCount = 0;
	let alertCount = 0;
	return {
		id,
		isKey: () => true,
		coordinates: { row, column: col },
		device: { id: "neo" },
		images,
		feedbacks,
		okCount: () => okCount,
		alertCount: () => alertCount,
		setImage: async (img) => images.push(img),
		setFeedbackLayout: async () => {},
		setFeedback: async (fb) => feedbacks.push(fb),
		showOk: async () => {
			okCount++;
		},
		showAlert: async () => {
			alertCount++;
		},
	};
}

test("ApproveAction / DenyAction / AskAction enforce visibility, lockout, and single-send guards", async () => {
	let fakeNow = 10_000;
	const FakeDate = class extends Date {
		static now() {
			return fakeNow;
		}
	};
	const dispatched = [];
	const sdk = { logger: { warn: () => {}, info: () => {} } };
	const actions = loadSource(
		"actions",
		{
			"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
			"./render": {
				answerKey: (d, w) => `${d}:${w?.kind ?? "none"}`,
				askKey: (o, n) => `ask:${o?.text ?? o?.note ?? n}`,
			},
		},
		{ Date: FakeDate },
	);
	const { Board } = loadSource("board", {}, { Date: FakeDate });
	const client = {
		state: "online",
		projects: new Map([["p", { id: "p", title: "Proj", workspaceRoot: "E:\\P" }]]),
		threads: new Map([
			["t1", { id: "t1", projectId: "p", title: "One", status: "running", activityRunStatus: "running", pendingRuntimeRequest: { id: "req-1", kind: "command", createdAt: "2026-11-17T00:00:00Z" }, updatedAt: "2026-11-17T00:00:00Z", lineage: {} }],
		]),
		dispatch: async (cmd) => dispatched.push(cmd),
		getQuestions: async () => [{ id: "q1", header: "Color", question: "Pick", options: [{ label: "Blue", description: "" }] }],
	};
	const board = new Board(client, () => {});
	const ctx = { client, board, refresh: () => {} };
	const approve = new actions.ApproveAction(ctx);
	const deny = new actions.DenyAction(ctx);
	const kApp = makeKey("approve");
	const kDeny = makeKey("deny");
	approve.actions = [kApp];
	deny.actions = [kDeny];

	// Pressing before render (no shown id) alerts.
	await approve.onKeyDown({ action: kApp });
	assert.equal(kApp.alertCount(), 1);

	// Render marks firstShown = 10_000; pressing within 1000ms alerts.
	approve.render();
	fakeNow += 500;
	await approve.onKeyDown({ action: kApp });
	assert.equal(kApp.alertCount(), 2);
	assert.equal(dispatched.length, 0);

	// After MIN_VISIBLE_MS, approval succeeds; immediate Deny on same request is rejected.
	fakeNow += 600;
	deny.render();
	await approve.onKeyDown({ action: kApp });
	assert.equal(dispatched.length, 1);
	assert.equal(dispatched[0].decision, "accept");
	assert.equal(kApp.okCount(), 1);

	await deny.onKeyDown({ action: kDeny });
	assert.equal(kDeny.alertCount(), 1);
	assert.equal(dispatched.length, 1);

	// New request during LOCKOUT_MS (1500ms) is blocked even if visible >= 1000ms? Wait until visible 1s (<1500ms lockout).
	client.threads.get("t1").pendingRuntimeRequest = { id: "req-2", kind: "file-change", createdAt: "2026-11-17T00:01:00Z" };
	deny.render();
	fakeNow += 1100;
	await deny.onKeyDown({ action: kDeny });
	assert.equal(dispatched.length, 1);
	assert.equal(kDeny.alertCount(), 2);

	fakeNow += 500;
	await deny.onKeyDown({ action: kDeny });
	assert.equal(dispatched.length, 2);
	assert.equal(dispatched[1].decision, "decline");

	// pruneGuards cleans resolved requests when online, keeps when offline.
	client.threads.get("t1").pendingRuntimeRequest = null;
	client.state = "offline";
	actions.pruneGuards(client);
	client.state = "online";
	actions.pruneGuards(client);
	// Re-adding req-1 now behaves as a fresh request instead of being blocked as already answered.
	client.threads.get("t1").pendingRuntimeRequest = { id: "req-1", kind: "command", createdAt: "2026-11-17T00:02:00Z" };
	approve.render();
	fakeNow += 2000;
	await approve.onKeyDown({ action: kApp });
	assert.equal(dispatched.length, 3);
});

test("StopAction activates for working and waiting runs, guards shown mismatch, and interrupts run", async () => {
	const dispatched = [];
	const sdk = { logger: { warn: () => {}, info: () => {} } };
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": { stopKey: (w) => `stop:${w}` },
	});
	const { Board } = loadSource("board");
	const client = {
		state: "online",
		projects: new Map([["p", { id: "p", title: "Proj", workspaceRoot: "E:\\P" }]]),
		threads: new Map([
			["t1", { id: "t1", projectId: "p", title: "One", status: "running", activityRunStatus: "running", activeRunId: "run-1", pendingRuntimeRequest: { id: "r1", kind: "command", createdAt: "2026-11-17T00:00:00Z" }, updatedAt: "2026-11-17T00:00:00Z", lineage: {} }],
		]),
		dispatch: async (cmd) => dispatched.push(cmd),
	};
	const board = new Board(client, () => {});
	const stop = new actions.StopAction({ client, board, refresh: () => {} });
	const kStop = makeKey("stop-1");
	stop.actions = [kStop];

	// Waiting approval with activeRunId should light up Stop.
	stop.render();
	assert.equal(kStop.images.at(-1), "stop:true");

	// Active run shifts before draw() -> guard rejects stale press.
	client.threads.get("t1").activeRunId = "run-2";
	await stop.onKeyDown({ action: kStop });
	assert.equal(kStop.alertCount(), 1);
	assert.equal(dispatched.length, 0);

	// Re-render and press -> interrupts run-2.
	stop.render();
	await stop.onKeyDown({ action: kStop });
	assert.equal(dispatched.length, 1);
	assert.deepEqual(structuredClone(dispatched[0]), { type: "run.interrupt", threadId: "t1", runId: "run-2", reason: "Stopped from Stream Deck" });
	assert.equal(kStop.okCount(), 1);

	// Completed thread without activeRunId renders idle.
	client.threads.get("t1").activeRunId = null;
	client.threads.get("t1").pendingRuntimeRequest = null;
	client.threads.get("t1").activityRunStatus = "completed";
	stop.render();
	assert.equal(kStop.images.at(-1), "stop:false");
});

test("UsageAction formats window tags and cycles windows on key press", () => {
	const sdk = { logger: { warn: () => {}, info: () => {} }, ui: { sendToPropertyInspector: async () => {} } };
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": { usageKey: (p) => p },
	});
	const { Board } = loadSource("board");
	const client = {
		state: "online",
		providerOrder: ["claude"],
		providers: new Map([
			[
				"claude",
				{
					instanceId: "claude",
					driver: "claudeAgent",
					displayName: "Claude",
					enabled: true,
					auth: { status: "authenticated" },
					usageLimits: {
						windows: [
							{ id: "s", kind: "session", label: "Session", windowDurationMins: 300, usedPercent: 20 },
							{ id: "w", kind: "weekly", label: "Weekly", windowDurationMins: 10080, usedPercent: 60 },
							{ id: "m", kind: "weekly", label: "Sonnet · Weekly", modelIds: ["claude-sonnet"], windowDurationMins: 10080, usedPercent: 90 },
						],
					},
				},
			],
		]),
	};
	const board = new Board(client, () => {});
	const usage = new actions.UsageAction({ client, board, refresh: () => usage.render() });
	const kUsage = makeKey("usage-1");
	usage.actions = [kUsage];

	// Default picks highest-used general window (Weekly = 60% used -> 40% remaining, tag "7d").
	usage.render();
	assert.equal(kUsage.images.at(-1).remaining, 40);
	assert.equal(kUsage.images.at(-1).windowTag, "7d");
	assert.equal(kUsage.images.at(-1).cycleCount, 3);
	assert.equal(kUsage.images.at(-1).cycleIndex, 1);

	// Short tap cycles to Sonnet (90% used -> 10% remaining, tag "Sonnet 7d"), then wraps to Session (80% remaining, "5h").
	usage.onKeyDown({ action: kUsage });
	usage.onKeyUp({ action: kUsage });
	assert.equal(kUsage.images.at(-1).remaining, 10);
	assert.equal(kUsage.images.at(-1).windowTag, "Sonnet 7d");
	usage.onKeyDown({ action: kUsage });
	usage.onKeyUp({ action: kUsage });
	assert.equal(kUsage.images.at(-1).remaining, 80);
	assert.equal(kUsage.images.at(-1).windowTag, "5h");
});

test("UsageAction separates Codex Pro and Codex Plus buckets and pins Antigravity Gemini across page switches", () => {
	const piSent = [];
	const sdk = {
		logger: { warn: () => {}, info: () => {} },
		ui: { sendToPropertyInspector: async (msg) => piSent.push(msg) },
	};
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": { usageKey: (p) => p },
	});
	const { Board } = loadSource("board");
	const client = {
		state: "online",
		// codex_plus intentionally listed BEFORE codex to reproduce the old driver-match bug.
		providerOrder: ["codex_plus", "codex", "claudeAgent", "antigravity"],
		providers: new Map([
			[
				"codex_plus",
				{
					instanceId: "codex_plus",
					driver: "codex",
					displayName: "Codex Plus",
					enabled: true,
					auth: { status: "authenticated" },
					usageLimits: {
						windows: [
							{ id: "primary", kind: "session", label: "Session", usedPercent: 0 },
							{ id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 36 },
						],
					},
				},
			],
			[
				"codex",
				{
					instanceId: "codex",
					driver: "codex",
					displayName: "Codex Pro",
					enabled: true,
					auth: { status: "authenticated" },
					usageLimits: { windows: [{ id: "primary", kind: "weekly", label: "Weekly", usedPercent: 98 }] },
				},
			],
			[
				"claudeAgent",
				{
					instanceId: "claudeAgent",
					driver: "claudeAgent",
					displayName: "Claude",
					enabled: true,
					auth: { status: "authenticated" },
					usageLimits: {
						windows: [
							{ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 100 },
							{ id: "seven_day_fable", kind: "weekly", label: "Weekly · Fable", usedPercent: 43 },
						],
					},
				},
			],
			[
				"antigravity",
				{
					instanceId: "antigravity",
					driver: "antigravity",
					displayName: "Antigravity",
					enabled: true,
					auth: { status: "authenticated" },
					usageLimits: {
						windows: [
							{ id: "3p-5h", kind: "session", label: "Claude and GPT models · 5-hour", usedPercent: 27.3 },
							{ id: "gemini-5h", kind: "session", label: "Gemini Models · 5-hour", usedPercent: 19.3 },
							{ id: "3p-weekly", kind: "weekly", label: "Claude and GPT models · Weekly", usedPercent: 100 },
							{ id: "gemini-weekly", kind: "weekly", label: "Gemini Models · Weekly", usedPercent: 55.4 },
						],
					},
				},
			],
		]),
	};
	const savedProviders = new Map();
	const savedWindows = new Map();
	const preferences = {
		provider: (id) => savedProviders.get(id),
		window: (id) => savedWindows.get(id),
		selectProvider: async (id, v) => {
			savedProviders.set(id, v);
		},
		selectWindow: async (id, v) => {
			savedWindows.set(id, v);
		},
	};
	const board = new Board(client, () => {});
	// Board.providers() orders Codex Pro ("codex") ahead of Codex Plus ("codex_plus").
	assert.deepEqual(
		structuredClone(board.providers().map((p) => p.instanceId)),
		["claudeAgent", "codex", "codex_plus", "antigravity"],
	);

	const usage = new actions.UsageAction({ client, board, preferences, refresh: () => usage.render() });
	const kPro = makeKey("k-pro", 0, 0);
	const kPlus = makeKey("k-plus", 0, 1);
	const kUnpinned = makeKey("k-free", 0, 2);
	const kAgGem = makeKey("k-ag-gem", 1, 0);
	const kAg3p = makeKey("k-ag-3p", 1, 1);
	const kClaudeFable = makeKey("k-fable", 1, 2);
	for (const k of [kPro, kPlus, kUnpinned, kAgGem, kAg3p, kClaudeFable]) {
		k.saved = [];
		k.setSettings = async (s) => k.saved.push(s);
	}
	usage.actions = [kPro, kPlus, kUnpinned, kAgGem, kAg3p, kClaudeFable];

	// Pin Codex Pro ("codex") and Codex Plus ("codex_plus"), plus Antigravity Gemini group & 3P group, plus Claude Fable.
	usage.onWillAppear({ action: kPro, payload: { settings: { provider: "codex" } } });
	usage.onWillAppear({ action: kPlus, payload: { settings: { provider: "codex_plus" } } });
	usage.onWillAppear({ action: kUnpinned, payload: { settings: {} } });
	usage.onWillAppear({ action: kAgGem, payload: { settings: { provider: "antigravity", window: "group:Gemini Models" } } });
	usage.onWillAppear({ action: kAg3p, payload: { settings: { provider: "antigravity", window: "3p-weekly" } } });
	usage.onWillAppear({ action: kClaudeFable, payload: { settings: { provider: "claudeAgent", window: "seven_day_fable" } } });
	usage.render();

	// Codex Pro shows 2% remaining with "PRO" badge; Codex Plus shows 64% remaining with "PLUS" badge.
	assert.equal(kPro.images.at(-1).name, "Codex Pro");
	assert.equal(kPro.images.at(-1).remaining, 2);
	assert.equal(kPro.images.at(-1).badge, "PRO");
	assert.equal(kPlus.images.at(-1).name, "Codex Plus");
	assert.equal(kPlus.images.at(-1).remaining, 64);
	assert.equal(kPlus.images.at(-1).badge, "PLUS");

	// Antigravity Gemini tracks Gemini Weekly (44.6% remaining) even though 3P Weekly is 100% used!
	assert.equal(Math.round(kAgGem.images.at(-1).remaining * 10) / 10, 44.6);
	assert.equal(kAgGem.images.at(-1).badge, "GEM");
	assert.equal(kAgGem.images.at(-1).windowTag, "Gemini 7d");
	assert.equal(kAg3p.images.at(-1).remaining, 0);
	assert.equal(kAg3p.images.at(-1).badge, "3P");
	assert.equal(kAg3p.images.at(-1).windowTag, "3P 7d");
	assert.equal(kClaudeFable.images.at(-1).windowTag, "Fable 7d");

	// Unpinned key gets Codex Plus when only Codex Pro is pinned (does not claim whole "codex" driver).
	usage.onWillDisappear({ action: kPlus });
	usage.actions = [kPro, kUnpinned, kAgGem, kAg3p, kClaudeFable];
	usage.render();
	assert.equal(kUnpinned.images.at(-1).name, "Codex Plus");

	// Pressing Antigravity key cycles to gemini-weekly and persists across page flip (onWillDisappear -> onWillAppear).
	usage.onKeyDown({ action: kAg3p });
	usage.onKeyUp({ action: kAg3p });
	assert.equal(savedWindows.get("k-ag-3p"), "gemini-weekly");
	assert.equal(kAg3p.saved.at(-1).provider, "antigravity");
	assert.equal(kAg3p.saved.at(-1).window, "gemini-weekly");
	usage.onWillDisappear({ action: kAg3p });
	usage.onWillAppear({ action: kAg3p, payload: { settings: {} } });
	usage.render();
	assert.equal(kAg3p.images.at(-1).badge, "GEM");
	assert.equal(kAg3p.images.at(-1).windowTag, "Gemini 7d");

	// Property Inspector payload includes Antigravity family groups and individual windows.
	usage.onSendToPlugin({ payload: { event: "getProviders" } });
	const agOpt = piSent.at(-1).providers.find((p) => p.value === "antigravity");
	assert.ok(agOpt.windows.some((w) => w.value === "group:Gemini Models" && w.label === "Gemini (Auto)"));
	assert.ok(agOpt.windows.some((w) => w.value === "gemini-weekly"));
});

test("UsageAction tap cycles sibling Codex accounts on one key while keeping separate keys and same-account siblings isolated", () => {
	const sdk = { logger: { warn: () => {}, info: () => {} }, ui: { sendToPropertyInspector: async () => {} } };
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": { usageKey: (p) => p },
	});
	const { Board } = loadSource("board");
	const client = {
		state: "online",
		providerOrder: ["codex_plus", "codex", "claudeAgent", "claudeAgent_claudeapi"],
		providers: new Map([
			[
				"codex_plus",
				{
					instanceId: "codex_plus",
					driver: "codex",
					displayName: "Codex Plus",
					enabled: true,
					auth: { status: "authenticated", email: "plus@example.com", workspaceId: "ws-plus" },
					usageLimits: {
						windows: [
							{ id: "primary", kind: "session", label: "Session", usedPercent: 0 },
							{ id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 36 },
						],
					},
				},
			],
			[
				"codex",
				{
					instanceId: "codex",
					driver: "codex",
					displayName: "Codex Pro",
					enabled: true,
					auth: { status: "authenticated", email: "pro@example.com", workspaceId: "ws-pro" },
					usageLimits: { windows: [{ id: "primary", kind: "weekly", label: "Weekly", usedPercent: 98 }] },
				},
			],
			[
				"claudeAgent",
				{
					instanceId: "claudeAgent",
					driver: "claudeAgent",
					displayName: "Claude",
					enabled: true,
					auth: { status: "authenticated", email: "pro@example.com", workspaceId: "ws-claude" },
					usageLimits: {
						windows: [
							{ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 100 },
							{ id: "seven_day_fable", kind: "weekly", label: "Weekly · Fable", usedPercent: 43 },
						],
					},
				},
			],
			[
				"claudeAgent_claudeapi",
				{
					instanceId: "claudeAgent_claudeapi",
					driver: "claudeAgent",
					displayName: "ClaudeAPI",
					enabled: true,
					auth: { status: "authenticated", email: "pro@example.com" },
					usageLimits: {
						windows: [
							{ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 100 },
							{ id: "seven_day_fable", kind: "weekly", label: "Weekly · Fable", usedPercent: 43 },
						],
					},
				},
			],
		]),
	};
	const savedProviders = new Map();
	const savedWindows = new Map();
	const preferences = {
		provider: (id) => savedProviders.get(id),
		window: (id) => savedWindows.get(id),
		selectProvider: async (id, v) => {
			savedProviders.set(id, v);
		},
		selectWindow: async (id, v) => {
			savedWindows.set(id, v);
		},
	};
	const board = new Board(client, () => {});
	const usage = new actions.UsageAction({ client, board, preferences, refresh: () => usage.render() });

	const kCodex = makeKey("k-codex", 1, 1);
	const kClaude = makeKey("k-claude", 0, 1);
	for (const k of [kCodex, kClaude]) {
		k.saved = [];
		k.setSettings = async (s) => k.saved.push(s);
	}
	usage.actions = [kClaude, kCodex];
	usage.onWillAppear({ action: kClaude, payload: { settings: { provider: "claudeAgent" } } });
	usage.onWillAppear({ action: kCodex, payload: { settings: { provider: "codex" } } });
	usage.render();

	// Single Codex key starts on Codex Pro (PRO 2% 7d).
	assert.equal(kCodex.images.at(-1).name, "Codex Pro");
	assert.equal(kCodex.images.at(-1).badge, "PRO");
	assert.equal(kCodex.images.at(-1).remaining, 2);

	const tap = (k) => {
		usage.onKeyDown({ action: k });
		usage.onKeyUp({ action: k });
	};

	// Tap 1 -> Codex Plus Weekly (PLUS 64% 7d), persisted to both settings and preferences.
	tap(kCodex);
	assert.equal(kCodex.images.at(-1).name, "Codex Plus");
	assert.equal(kCodex.images.at(-1).badge, "PLUS");
	assert.equal(kCodex.images.at(-1).remaining, 64);
	assert.equal(kCodex.images.at(-1).windowTag, "7d");
	assert.equal(kCodex.images.at(-1).cycleCount, 3);
	assert.equal(kCodex.images.at(-1).cycleIndex, 1);
	assert.equal(savedProviders.get("k-codex"), "codex_plus");
	assert.equal(savedWindows.get("k-codex"), "secondary");
	assert.deepEqual(structuredClone(kCodex.saved.at(-1)), { provider: "codex_plus", window: "secondary" });

	// Survives page switch (onWillDisappear -> onWillAppear).
	usage.onWillDisappear({ action: kCodex });
	usage.onWillAppear({ action: kCodex, payload: { settings: { provider: "codex_plus", window: "secondary" } } });
	usage.render();
	assert.equal(kCodex.images.at(-1).name, "Codex Plus");
	assert.equal(kCodex.images.at(-1).remaining, 64);

	// Tap 2 -> Codex Plus Session (+ 100% 5h).
	tap(kCodex);
	assert.equal(kCodex.images.at(-1).name, "Codex Plus");
	assert.equal(kCodex.images.at(-1).remaining, 100);
	assert.equal(kCodex.images.at(-1).windowTag, "5h");

	// Tap 3 -> wraps back to Codex Pro (PRO 2% 7d).
	tap(kCodex);
	assert.equal(kCodex.images.at(-1).name, "Codex Pro");
	assert.equal(kCodex.images.at(-1).badge, "PRO");
	assert.equal(kCodex.images.at(-1).remaining, 2);
	assert.equal(savedProviders.get("k-codex"), "codex");

	// Same-account sibling (ClaudeAPI with same email) is NOT mixed into Claude's tap cycle.
	tap(kClaude);
	assert.equal(kClaude.images.at(-1).name, "Claude");
	assert.equal(kClaude.images.at(-1).windowTag, "Fable 7d");
	tap(kClaude);
	assert.equal(kClaude.images.at(-1).name, "Claude");
	assert.equal(kClaude.images.at(-1).windowTag, "7d");

	// When a second Usage key is placed and pinned to Codex Plus, neither key cycles into the other's account.
	const kCodex2 = makeKey("k-codex-2", 2, 1);
	kCodex2.saved = [];
	kCodex2.setSettings = async (s) => kCodex2.saved.push(s);
	usage.actions = [kClaude, kCodex, kCodex2];
	usage.onWillAppear({ action: kCodex2, payload: { settings: { provider: "codex_plus" } } });
	usage.render();
	tap(kCodex);
	assert.equal(kCodex.images.at(-1).name, "Codex Pro");
	tap(kCodex2);
	assert.equal(kCodex2.images.at(-1).name, "Codex Plus");
	assert.equal(kCodex2.images.at(-1).windowTag, "5h");
	tap(kCodex2);
	assert.equal(kCodex2.images.at(-1).name, "Codex Plus");
	assert.equal(kCodex2.images.at(-1).windowTag, "7d");
});

test("UsageAction long-press refreshes live quota without cycling and flags stale readings", async () => {
	const sdk = { logger: { warn: () => {}, info: () => {} }, ui: { sendToPropertyInspector: async () => {} } };
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": { usageKey: (p) => p },
	});
	const { Board } = loadSource("board");
	const refreshed = [];
	let failRefresh = false;
	const staleIso = new Date(Date.now() - 20 * 60 * 1000).toISOString();
	const client = {
		state: "online",
		providerOrder: ["codex"],
		providers: new Map([
			[
				"codex",
				{
					instanceId: "codex",
					driver: "codex",
					displayName: "Codex Pro",
					enabled: true,
					auth: { status: "authenticated" },
					usageLimits: {
						checkedAt: staleIso,
						windows: [
							{ id: "w1", kind: "session", label: "Session", usedPercent: 10 },
							{ id: "w2", kind: "weekly", label: "Weekly", usedPercent: 90 },
						],
					},
				},
			],
		]),
		refreshProvider: async (id) => {
			refreshed.push(id);
			if (failRefresh) throw new Error("boom");
			client.providers.get("codex").usageLimits.checkedAt = new Date().toISOString();
		},
	};
	const board = new Board(client, () => {});
	const usage = new actions.UsageAction({ client, board, holdMs: 15, refresh: () => usage.render() });
	const k = makeKey("k-hold");
	usage.actions = [k];
	usage.onWillAppear({ action: k, payload: { settings: { provider: "codex" } } });
	usage.render();

	assert.equal(k.images.at(-1).stale, true);
	assert.equal(k.images.at(-1).windowTag, "7d");

	// Hold past holdMs -> refreshes without cycling on release.
	usage.onKeyDown({ action: k });
	await new Promise((r) => setTimeout(r, 35));
	usage.onKeyUp({ action: k });
	assert.deepEqual(refreshed, ["codex"]);
	assert.equal(k.okCount(), 1);
	assert.equal(k.images.at(-1).stale, false);
	assert.equal(k.images.at(-1).windowTag, "7d");
	assert.equal(usage.isAnimating(), false);

	// Failed refresh alerts cleanly.
	failRefresh = true;
	usage.onKeyDown({ action: k });
	await new Promise((r) => setTimeout(r, 35));
	usage.onKeyUp({ action: k });
	assert.equal(k.alertCount(), 1);
	assert.equal(usage.isAnimating(), false);
});

test("InfobarAction includes otherWaiting badge when idle/working and hides it during current alert", () => {
	const sdk = { logger: { warn: () => {}, info: () => {} } };
	const rendered = [];
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": {
			infobarImage: (arg) => {
				rendered.push(arg);
				return JSON.stringify(arg);
			},
		},
	});
	const { Board } = loadSource("board");
	const client = {
		state: "online",
		projects: new Map([["a", { id: "a", title: "Alpha", workspaceRoot: "E:\\A" }], ["b", { id: "b", title: "Beta", workspaceRoot: "E:\\B" }]]),
		threads: new Map([
			["ta", { id: "ta", projectId: "a", title: "Work <A>", status: "running", activityRunStatus: "running", pendingRuntimeRequest: null, updatedAt: "2026-11-17T00:00:00Z", lineage: {} }],
			["tb", { id: "tb", projectId: "b", title: "Wait B", status: "running", activityRunStatus: "running", pendingRuntimeRequest: { id: "rb", kind: "command", createdAt: "2026-11-17T00:00:00Z" }, updatedAt: "2026-11-17T00:00:00Z", lineage: {} }],
		]),
		followedPlans: new Map(),
	};
	const board = new Board(client, () => {});
	board.selectProject("a");
	const bar = new actions.InfobarAction({ client, board, refresh: () => {} });
	const kBar = makeKey("bar");
	bar.actions = [kBar];
	bar.render();
	assert.equal(rendered.at(-1).tone, "working");
	assert.equal(rendered.at(-1).otherWaiting, 1);
	assert.equal(rendered.at(-1).sub, "Beta needs you");

	client.threads.get("tb").pendingRuntimeRequest = null;
	bar.render();
	assert.equal(rendered.at(-1).sub, "Working · Alpha");
	client.threads.get("tb").pendingRuntimeRequest = { id: "rb", kind: "command", createdAt: "2026-11-17T00:00:00Z" };

	client.threads.get("ta").pendingRuntimeRequest = { id: "ra", kind: "permission", createdAt: "2026-11-17T00:01:00Z" };
	bar.render();
	assert.equal(rendered.at(-1).tone, "alert");
	assert.equal(rendered.at(-1).otherWaiting, undefined);
});

test("render.ts outputs valid escaped SVGs, numeric count above 8 projects, and infobar otherWaiting badge", () => {
	const render = loadSource("render");
	const decode = (uri) => decodeURIComponent(uri.replace(/^data:image\/svg\+xml;charset=utf8,/, ""));
	const svgs = [
		render.offlineKey(),
		render.needsYouKey(3),
		render.projectKey({ title: 'A & B <1> "2"', index: 8, count: 10, needsYou: true, others: 2, direction: "next" }),
		render.progressKey({ done: 2, total: 5, current: "Step <3> & more" }, "working"),
		render.answerKey("accept", { kind: "Run command", title: "Fix & test" }, true),
		render.answerKey("decline", undefined, false),
		render.usageKey({ name: "Claude", driver: "claudeAgent", remaining: 75, windowTag: "5h", resetsAt: new Date(Date.now() + 3_600_000).toISOString() }),
		render.usageKey({ name: "Codex", driver: "codex", badge: "PRO", remaining: 0, cycleIndex: 0, cycleCount: 3 }),
		render.usageKey({ name: "Codex Plus", driver: "codex", badge: "PLUS", remaining: 64, windowTag: "7d", cycleIndex: 1, cycleCount: 3, stale: true }),
		render.usageKey({ name: "Antigravity", driver: "antigravity", badge: "GEM", remaining: 45, windowTag: "Gemini 7d", refreshing: true, tick: 3 }),
		render.planKey({ driver: "cursor", plan: "Pro", authed: false }),
		render.askKey({ n: 1, header: "Choice & Co", text: "<Option>" }, 1),
		render.focusKey(),
		render.stopKey(true),
		render.stopKey(false),
		render.infobarImage({ online: true, tone: "working", line: "Test & <Run>", sub: "Working", otherWaiting: 2, tick: 2 }),
		render.infobarImage({ online: true, tone: "alert", line: "Approve? Run command", sub: "T3 Deck", tick: 3 }),
	];

	for (const uri of svgs) {
		const xml = decode(uri);
		assert.match(xml, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>.*<\/svg>$/);
		// Ensure raw unescaped `<` does not appear inside text content.
		assert.doesNotMatch(xml, /<text[^>]*>[^<]*&(?!amp;|lt;|gt;|quot;)/);
	}

	const projSvg = decode(svgs[2]);
	assert.match(projSvg, />9\/10</);
	assert.match(projSvg, />A &amp; B &lt;1&gt;</);
	assert.match(projSvg, />&quot;2&quot;</);

	const barSvg = decode(svgs.at(-2));
	assert.match(barSvg, /<rect x="144" y="6" width="20" height="19" rx="4"/);
	assert.match(barSvg, /<rect x="169" y="4" width="60" height="42" rx="6"/);
	assert.match(barSvg, />2</);

	// Animations change SVG across ticks for active states, and stay static when idle.
	assert.notEqual(render.progressKey(undefined, "working", 0), render.progressKey(undefined, "working", 2));
	assert.equal(render.progressKey(undefined, "idle", 0), render.progressKey(undefined, "idle", 2));
	assert.notEqual(render.answerKey("accept", { kind: "Run command", title: "T" }, true, 0), render.answerKey("accept", { kind: "Run command", title: "T" }, true, 2));
	assert.notEqual(render.needsYouKey(2, 0), render.needsYouKey(2, 2));
	assert.equal(render.needsYouKey(0, 0), render.needsYouKey(0, 2));
	assert.notEqual(
		render.infobarImage({ online: true, tone: "working", line: "Build", done: 2, total: 4, tick: 0 }),
		render.infobarImage({ online: true, tone: "working", line: "Build", done: 2, total: 4, tick: 3 }),
	);
	assert.notEqual(
		render.usageKey({ name: "Codex", driver: "codex", remaining: 50, refreshing: true, tick: 0 }),
		render.usageKey({ name: "Codex", driver: "codex", remaining: 50, refreshing: true, tick: 3 }),
	);
});

test("ui/usage.html populates providers and buckets, preserves driver pin, updates dropdowns on didReceiveSettings, and clears", () => {
	const html = fs.readFileSync(path.join(__dirname, "../com.expdare.t3deck.sdPlugin/ui/usage.html"), "utf8");
	const match = html.match(/<script>([\s\S]*?)<\/script>/);
	assert.ok(match);

	const sent = [];
	const makeSelect = () => {
		const listeners = new Map();
		return {
			options: [],
			value: "",
			listeners,
			replaceChildren(...children) {
				this.options = children;
			},
			addEventListener(type, fn) {
				listeners.set(type, fn);
			},
		};
	};
	const selectEl = makeSelect();
	const windowSelectEl = makeSelect();
	let wsInstance;
	class FakeWebSocket {
		constructor(url) {
			this.url = url;
			this.readyState = 1;
			wsInstance = this;
		}
		send(raw) {
			sent.push(JSON.parse(raw));
		}
	}
	const win = {};
	vm.runInNewContext(match[1], {
		window: win,
		document: {
			getElementById: (id) => (id === "provider" ? selectEl : id === "window" ? windowSelectEl : null),
			createElement: () => ({ value: "", textContent: "" }),
		},
		WebSocket: FakeWebSocket,
	});

	win.connectElgatoStreamDeckSocket("1234", "pi-ctx", "registerPropertyInspector", "{}", JSON.stringify({ action: "com.expdare.t3deck.usage", payload: { settings: {} } }));
	wsInstance.onopen();
	assert.deepEqual(sent[0], { event: "registerPropertyInspector", uuid: "pi-ctx" });
	assert.deepEqual(sent[1].payload, { event: "getProviders" });

	wsInstance.onmessage({
		data: JSON.stringify({
			event: "sendToPropertyInspector",
			payload: {
				event: "providers",
				providers: [
					{ value: "cursor-inst", driver: "cursor", label: "Grok Build", windows: [{ value: "totalPercentUsed", label: "Overall" }] },
					{
						value: "antigravity",
						driver: "antigravity",
						label: "Antigravity",
						windows: [
							{ value: "group:Gemini Models", label: "Gemini (Auto)" },
							{ value: "gemini-weekly", label: "Gemini Models · Weekly" },
						],
					},
				],
			},
		}),
	});
	assert.equal(selectEl.value, "");
	assert.equal(windowSelectEl.value, "");

	// Restored settings arrive asynchronously after providers -> must update both dropdowns immediately.
	wsInstance.onmessage({ data: JSON.stringify({ event: "didReceiveSettings", payload: { settings: { provider: "cursor" } } }) });
	assert.equal(selectEl.value, "cursor-inst");

	// Switching provider resets window to "" and populates the new provider's buckets.
	selectEl.value = "antigravity";
	selectEl.listeners.get("change")();
	assert.deepEqual(sent.at(-1), { event: "setSettings", context: "pi-ctx", payload: { provider: "antigravity", window: "" } });
	assert.ok(windowSelectEl.options.some((o) => o.value === "group:Gemini Models"));

	// Selecting Gemini bucket saves window alongside provider.
	windowSelectEl.value = "group:Gemini Models";
	windowSelectEl.listeners.get("change")();
	assert.deepEqual(sent.at(-1), { event: "setSettings", context: "pi-ctx", payload: { provider: "antigravity", window: "group:Gemini Models" } });

	selectEl.value = "";
	selectEl.listeners.get("change")();
	assert.deepEqual(sent.at(-1), { event: "setSettings", context: "pi-ctx", payload: { provider: "", window: "" } });
});

test("InteractionMode, RuntimeMode, Triage, ThreadSlot, DeckDial, ForceStop, Multi-Question Ask, Pinned Project, and Keycap Badges", async () => {
	let fakeNow = Date.now();
	const FakeDate = class extends Date {
		static now() {
			return fakeNow;
		}
	};
	const piSent = [];
	const sdk = {
		logger: { warn: () => {}, info: () => {} },
		ui: { sendToPropertyInspector: async (msg) => piSent.push(msg) },
	};
	const actions = loadSource(
		"actions",
		{
			"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
			"./render": {
				modeKey: (kind, val, sub) => ({ kind, val, sub }),
				triageKey: (t, project) => t ?? { idle: true, project },
				threadKey: (t) => t,
				projectKey: (p) => p,
				askKey: (o, n) => ({ o, n }),
				stopKey: (w) => ({ w }),
				usageKey: (p) => p,
				dialStripImage: (d) => JSON.stringify(d),
			},
		},
		{ Date: FakeDate },
	);
	const { Board } = loadSource("board");
	const calls = [];
	const opened = [];
	const client = {
		state: "online",
		projects: new Map([
			["p1", { id: "p1", title: "Alpha", workspaceRoot: "E:\\A", archivedAt: null }],
			["p2", { id: "p2", title: "Beta", workspaceRoot: "E:\\B", archivedAt: null }],
		]),
		threads: new Map([
			[
				"t1",
				{
					id: "t1",
					projectId: "p1",
					title: "Main task",
					status: "running",
					activityRunStatus: "running",
					activeRunId: "run-1",
					interactionMode: "default",
					runtimeMode: "approval-required",
					pendingRuntimeRequest: { id: "q-multi", kind: "user_input", createdAt: "2026-12-06T00:00:00Z" },
					updatedAt: "2026-12-06T01:00:00Z",
					archivedAt: null,
					settledOverride: null,
					snoozedUntil: null,
					lineage: { relationshipToParent: null },
				},
			],
			[
				"t2",
				{
					id: "t2",
					projectId: "p2",
					title: "Second task",
					status: "completed",
					activityRunStatus: null,
					activeRunId: null,
					pendingRuntimeRequest: null,
					updatedAt: "2026-12-06T02:00:00Z",
					archivedAt: null,
					settledOverride: null,
					snoozedUntil: null,
					lineage: { relationshipToParent: null },
				},
			],
		]),
		providerOrder: ["codex"],
		providers: new Map([
			[
				"codex",
				{
					instanceId: "codex",
					driver: "codex",
					displayName: "Codex #️⃣1️⃣",
					enabled: true,
					auth: { status: "authenticated" },
					usageLimits: { windows: [{ id: "primary", kind: "weekly", label: "Weekly", usedPercent: 98 }] },
				},
			],
		]),
		followedPlans: new Map(),
		getQuestions: async () => [
			{ id: "q1", header: "Color", question: "Color?", options: [{ label: "Red" }, { label: "Blue" }] },
			{ id: "q2", header: "Size", question: "Size?", options: [{ label: "Small" }, { label: "Large" }] },
		],
		dispatch: async (cmd) => calls.push(cmd),
		forceStopThread: async (tid, rid) => calls.push({ forceStop: true, tid, rid }),
		setInteractionMode: async (tid, mode) => {
			calls.push({ interactionMode: mode, tid });
			client.threads.get(tid).interactionMode = mode;
		},
		setRuntimeMode: async (tid, mode) => {
			calls.push({ runtimeMode: mode, tid });
			client.threads.get(tid).runtimeMode = mode;
		},
		settleThread: async (tid, settled) => {
			calls.push({ settled, tid });
			client.threads.get(tid).settledOverride = settled ? "settled" : null;
		},
		snoozeThread: async (tid, mins) => {
			calls.push({ snoozeMins: mins, tid });
		},
		refreshProvider: async (id) => calls.push({ refreshProvider: id }),
		openThread: async (tid) => opened.push(tid),
		focusApp: async () => opened.push("focus"),
	};

	const board = new Board(client, () => {});
	const ctx = { client, board, holdMs: 15, undoGraceMs: 40, refresh: () => {} };

	// Keycap emoji name "Codex #️⃣1️⃣" resolves badge "1".
	const usage = new actions.UsageAction(ctx);
	const kU = makeKey("u1");
	usage.actions = [kU];
	usage.render();
	assert.equal(kU.images.at(-1).badge, "1");

	// InteractionMode toggles default -> plan.
	const im = new actions.InteractionModeAction(ctx);
	const kIm = makeKey("im1");
	im.actions = [kIm];
	im.render();
	assert.equal(kIm.images.at(-1).val, "default");
	await im.onKeyDown({ action: kIm });
	assert.equal(calls.at(-1).interactionMode, "plan");

	// RuntimeMode cycles approval-required -> auto-accept-edits.
	const rm = new actions.RuntimeModeAction(ctx);
	const kRm = makeKey("rm1");
	rm.actions = [kRm];
	rm.render();
	assert.equal(kRm.images.at(-1).val, "approval-required");
	await rm.onKeyDown({ action: kRm });
	assert.equal(calls.at(-1).runtimeMode, "auto-accept-edits");

	// Triage short tap settles, long press snoozes 60m.
	const tr = new actions.TriageAction(ctx);
	const kTr = makeKey("tr1");
	tr.actions = [kTr];
	tr.render();
	tr.onKeyDown({ action: kTr });
	await new Promise((r) => setTimeout(r, 35));
	tr.onKeyUp({ action: kTr });
	assert.equal(calls.at(-1).snoozeMins, 60);

	tr.onKeyDown({ action: kTr });
	tr.onKeyUp({ action: kTr });
	await new Promise(setImmediate);
	assert.equal(calls.at(-1).settled, true);

	// For the undo grace period the settled thread stays on the key, so a second tap reopens that same thread.
	assert.equal(board.current().project.id, "p1");
	tr.render();
	tr.onKeyDown({ action: kTr });
	tr.onKeyUp({ action: kTr });
	await new Promise(setImmediate);
	assert.deepEqual(calls.at(-1), { settled: false, tid: "t1" });

	// Settle again and let the grace period run out.
	tr.onKeyDown({ action: kTr });
	tr.onKeyUp({ action: kTr });
	await new Promise(setImmediate);
	assert.equal(calls.at(-1).settled, true);
	await new Promise((r) => setTimeout(r, 120));

	// Settling hides Alpha, so the deck shows Beta as a fallback: thread-changing keys alert and leave Beta's thread alone.
	const callsBefore = calls.length;
	const alertsBefore = kIm.alertCount() + kRm.alertCount() + kTr.alertCount();
	await im.onKeyDown({ action: kIm });
	await rm.onKeyDown({ action: kRm });
	tr.onKeyDown({ action: kTr });
	tr.onKeyUp({ action: kTr });
	await new Promise(setImmediate);
	tr.onKeyDown({ action: kTr });
	await new Promise((r) => setTimeout(r, 35));
	tr.onKeyUp({ action: kTr });
	assert.equal(board.current().project.id, "p2");
	assert.equal(calls.length, callsBefore);
	assert.equal(kIm.alertCount() + kRm.alertCount() + kTr.alertCount(), alertsBefore + 4);
	// The grey keys name the chosen project (Alpha), not the fallback the deck shows.
	im.render();
	rm.render();
	tr.render();
	assert.deepEqual(kIm.images.at(-1), { kind: "interaction", val: undefined, sub: "Alpha" });
	assert.deepEqual(kRm.images.at(-1), { kind: "runtime", val: undefined, sub: "Alpha" });
	assert.deepEqual(kTr.images.at(-1), { idle: true, project: "Alpha" });
	client.threads.get("t1").settledOverride = null;

	// ThreadSlot renders top threads in urgency order and opens exact thread.
	const ts = new actions.ThreadSlotAction(ctx);
	const kT1 = makeKey("ts1", 0, 0);
	const kT2 = makeKey("ts2", 0, 1);
	ts.actions = [kT1, kT2];
	ts.render();
	assert.equal(kT1.images.at(-1).title, "Main task");
	assert.equal(kT2.images.at(-1).title, "Second task");
	await ts.onKeyDown({ action: kT2 });
	assert.equal(opened.at(-1), "t2");
	assert.equal(kT2.okCount(), 1);

	// Pinned CurrentProject opens pinned project even when another project is active.
	const cp = new actions.CurrentProjectAction(ctx);
	const kCp = makeKey("cp1");
	cp.actions = [kCp];
	cp.onWillAppear({ action: kCp, payload: { settings: { project: "p1" } } });
	cp.render();
	assert.equal(kCp.images.at(-1).title, "Alpha");
	cp.onSendToPlugin({ payload: { event: "getProjects" } });
	assert.equal(piSent.at(-1).projects.length, 2);
	await cp.onKeyDown({ action: kCp });
	assert.equal(opened.at(-1), "t1");

	// StopAction long-press escalates to forceStopThread.
	const stop = new actions.StopAction(ctx);
	const kSt = makeKey("st1");
	stop.actions = [kSt];
	stop.render();
	await stop.onKeyDown({ action: kSt });
	await new Promise((r) => setTimeout(r, 35));
	stop.onKeyUp({ action: kSt });
	assert.ok(calls.some((c) => c.forceStop && c.tid === "t1" && c.rid === "run-1"));

	// Multi-question AskAction steps Q1/2 -> Q2/2 and submits combined answers.
	const ask = new actions.AskAction(ctx);
	const kA1 = makeKey("a1", 0, 0);
	const kA2 = makeKey("a2", 0, 1);
	ask.actions = [kA1, kA2];
	ask.render();
	await new Promise(setImmediate);
	ask.render();
	assert.equal(kA1.images.at(-1).o.header, "1/2 Color");
	fakeNow += 2_000;
	await ask.onKeyDown({ action: kA1 }); // picks "Red" for q1
	ask.render();
	assert.equal(kA2.images.at(-1).o.header, "2/2 Size");
	await ask.onKeyDown({ action: kA2 }); // picks "Large" for q2 -> submits both!
	const resp = calls.find((c) => c.type === "runtime-request.respond");
	assert.deepEqual(structuredClone(resp.answers), { q1: "Red", q2: "Large" });

	// Stream Deck+ DeckDialAction rotates, presses, and switches modes on touch tap.
	const dial = new actions.DeckDialAction(ctx);
	const dFeedback = [];
	const dKey = {
		id: "dial-1",
		setFeedbackLayout: async () => {},
		setFeedback: async (f) => dFeedback.push(JSON.parse(f.canvas)),
		setSettings: async () => {},
		showOk: async () => {},
		showAlert: async () => {},
	};
	dial.actions = [dKey];
	await dial.onWillAppear({ action: dKey, payload: { settings: {} } });
	dial.render();
	assert.equal(dFeedback.at(-1).mode, "Project");
	dial.onTouchTap({ action: dKey });
	dial.render();
	assert.equal(dFeedback.at(-1).mode, "Usage");
	await dial.onDialDown({ action: dKey });
	assert.ok(calls.some((c) => c.refreshProvider === "codex"));
	dial.onTouchTap({ action: dKey });
	dial.render();
	assert.equal(dFeedback.at(-1).mode, "Queue");
});

test("render.ts supports all new provider logos, safe iconUrl, modeKey, triageKey, threadKey, and dialStripImage", () => {
	const render = loadSource("render");
	const decode = (uri) => decodeURIComponent(uri.replace(/^data:image\/svg\+xml;charset=utf8,/, ""));
	const svgs = [
		...["opencode", "acpRegistry", "kiro", "grok", "muse", "pi", "fx"].map((driver) => render.usageKey({ name: driver, driver, remaining: 50 })),
		render.usageKey({ name: "Custom", driver: "customAgent", iconUrl: "https://example.com/icon.png", remaining: 80 }),
		render.modeKey("interaction", "plan", "T3 Deck"),
		render.modeKey("runtime", "full-access", "T3 Deck"),
		render.triageKey({ settled: false, snoozed: true, title: "Main task" }),
		render.threadKey({ title: "Fix bug", project: "T3 Deck", phase: "working", index: 0, tick: 2 }),
		render.dialStripImage({ online: true, mode: "Usage", title: "Codex Plus", value: "64% · 7d", pct: 64, badge: "PLUS" }),
	];
	for (const uri of svgs) {
		const xml = decode(uri);
		assert.match(xml, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>.*<\/svg>$/);
	}
	assert.doesNotMatch(decode(svgs[7]), /<image /);
	assert.match(decode(svgs[7]), />CU<\/text>/);
	const embedded = render.usageKey({ name: "Custom", driver: "customAgent", iconUrl: "data:image/png;base64,iVBORw0KGgo=", remaining: 80 });
	assert.match(decode(embedded), /<image href="data:image\/png;base64,iVBORw0KGgo="/);
	assert.match(decode(svgs.at(-1)), /width="200" height="100"/);
	const idleTriage = decode(render.triageKey(undefined, "Sample"));
	assert.match(idleTriage, />Settle<\/text>/);
	assert.match(idleTriage, />Sample<\/text>/);
	assert.doesNotMatch(idleTriage, /Triage/);
	assert.match(decode(render.modeKey("runtime", undefined, "Sample")), />Access<\/text>.*>Sample<\/text>/);
	assert.doesNotMatch(decode(render.triageKey(undefined)), /<text[^>]*y="123"/);
});
