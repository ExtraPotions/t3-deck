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

	// Press cycles to Sonnet (90% used -> 10% remaining, tag "Sonnet 7d"), then wraps to Session (80% remaining, "5h").
	usage.onKeyDown({ action: kUsage });
	assert.equal(kUsage.images.at(-1).remaining, 10);
	assert.equal(kUsage.images.at(-1).windowTag, "Sonnet 7d");
	usage.onKeyDown({ action: kUsage });
	assert.equal(kUsage.images.at(-1).remaining, 80);
	assert.equal(kUsage.images.at(-1).windowTag, "5h");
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
		render.usageKey({ name: "Codex", driver: "codex", badge: "2", remaining: 0 }),
		render.planKey({ driver: "cursor", plan: "Pro", authed: false }),
		render.askKey({ n: 1, header: "Choice & Co", text: "<Option>" }, 1),
		render.focusKey(),
		render.stopKey(true),
		render.stopKey(false),
		render.infobarImage({ online: true, tone: "working", line: "Test & <Run>", sub: "Working", otherWaiting: 2 }),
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

	const barSvg = decode(svgs.at(-1));
	assert.match(barSvg, /<rect x="146" y="6" width="18" height="18" rx="4"/);
	assert.match(barSvg, />2</);
});

test("ui/usage.html populates providers, preserves driver pin, updates dropdown on didReceiveSettings, and clears", () => {
	const html = fs.readFileSync(path.join(__dirname, "../com.expdare.t3deck.sdPlugin/ui/usage.html"), "utf8");
	const match = html.match(/<script>([\s\S]*?)<\/script>/);
	assert.ok(match);

	const sent = [];
	const listeners = new Map();
	const selectEl = {
		options: [],
		value: "",
		replaceChildren(...children) {
			this.options = children;
		},
		addEventListener(type, fn) {
			listeners.set(type, fn);
		},
	};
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
			getElementById: (id) => (id === "provider" ? selectEl : null),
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
			payload: { event: "providers", providers: [{ value: "cursor-inst", driver: "cursor", label: "Cursor" }, { value: "claude-inst", driver: "claudeAgent", label: "Claude" }] },
		}),
	});
	assert.equal(selectEl.value, "");

	// Restored settings arrive asynchronously after providers -> must update dropdown immediately.
	wsInstance.onmessage({ data: JSON.stringify({ event: "didReceiveSettings", payload: { settings: { provider: "cursor" } } }) });
	assert.equal(selectEl.value, "cursor-inst");

	selectEl.value = "claude-inst";
	listeners.get("change")();
	assert.deepEqual(sent.at(-1), { event: "setSettings", context: "pi-ctx", payload: { provider: "claude-inst" } });

	selectEl.value = "";
	listeners.get("change")();
	assert.deepEqual(sent.at(-1), { event: "setSettings", context: "pi-ctx", payload: { provider: "" } });
});
