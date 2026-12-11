const assert = require("node:assert/strict");
const { test } = require("node:test");
const { loadSource } = require("./test-helpers.cjs");

const platformGlobals = (platform) => ({
	process: Object.create(process, {
		platform: { value: platform, enumerable: true },
		env: { value: { ...process.env }, enumerable: true },
		kill: { value: process.kill.bind(process), enumerable: true },
	}),
});

function setup(mocks = {}) {
	const calls = [];
	const focusCalls = [];
	const sdk = { logger: { warn: () => {}, info: () => {} } };
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": {
			projectKey: (p) => p,
			usageKey: (p) => p,
			needsYouKey: (count) => count,
			progressKey: (t, p) => ({ t, p }),
			askKey: (o, n) => ({ o, n }),
			focusKey: () => "focus",
		},
		...mocks,
	});
	const { Board } = loadSource("board");
	const client = {
		state: "online",
		projects: new Map(),
		threads: new Map(),
		openThread: async (id) => calls.push(id),
		focusApp: async () => focusCalls.push(true),
	};
	for (const [id, title] of [["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]]) {
		client.projects.set(id, { id, title, workspaceRoot: `E:\\${title}` });
		client.threads.set(id, { id, projectId: id, updatedAt: "2026-11-15T00:00:00Z", lineage: {} });
	}
	const board = new Board(client, () => {});
	const ctx = { client, board, refresh: () => {} };
	let alerts = 0;
	const event = { action: { id: "key-1", showAlert: async () => { alerts++; } } };
	return { actions, client, board, ctx, event, calls, focusCalls, alerts: () => alerts };
}

test("legacy Update key only focuses the running app, even with a staged Nightly", async () => {
	const commands = [];
	const { T3Client } = loadSource(
		"t3client",
		{
			"node:child_process": {
				execFile: (file, args, _opts, cb) => {
					commands.push({ file, args });
					if (file === "powershell.exe") cb(null, "D:\\Apps\\T3 Code (Beta).exe\r\n");
					else cb(null, "");
				},
			},
		},
		platformGlobals("win32"),
	);
	const s = setup();
	const realClient = new T3Client("http://127.0.0.1:3773", {}, () => {});
	const unexpectedUpdate = () => assert.fail("Legacy key must not call the updater");
	const ctx = {
		...s.ctx,
		client: realClient,
		updates: { state: { status: "ready", installed: "0.1.10", latest: "0.1.11-nightly.20261117.4851" }, stage: unexpectedUpdate, restart: unexpectedUpdate, check: unexpectedUpdate },
	};
	await new s.actions.UpdateAction(ctx).onKeyDown(s.event);
	assert.equal(commands.length, 2);
	assert.equal(commands[0].file, "powershell.exe");
	assert.equal(commands[1].file, "D:\\Apps\\T3 Code (Beta).exe");
	assert.deepEqual(structuredClone(commands[1].args), []);
	const script = commands[0].args.at(-1);
	assert.doesNotMatch(script, /Start-Process|Stop-Process|taskkill|Invoke-WebRequest|installer|t3code-updater/i);
});

test("FocusAction and UpdateAction alert if focusApp fails", async () => {
	const s = setup();
	s.client.focusApp = async () => {
		throw new Error("No running T3 desktop window found");
	};
	await new s.actions.FocusAction(s.ctx).onKeyDown(s.event);
	await new s.actions.UpdateAction(s.ctx).onKeyDown(s.event);
	assert.equal(s.alerts(), 2);
});

test("next/previous handlers navigate to the newly selected project and wrap", async () => {
	const s = setup();
	const next = new s.actions.ProjectAction(s.ctx);
	const prev = new s.actions.PreviousProjectAction(s.ctx);
	assert.equal(s.board.current().project.id, "a");
	await next.onKeyDown(s.event);
	assert.equal(s.board.current().project.id, "b");
	assert.deepEqual(s.calls, ["b"]);
	await prev.onKeyDown(s.event);
	await prev.onKeyDown(s.event);
	await next.onKeyDown(s.event);
	assert.deepEqual(s.calls, ["b", "a", "c", "a"]);
});

test("corrupt/unwritable preferences do not block project or Needs You navigation", async () => {
	const s = setup();
	s.ctx.preferences = {
		selectProject: async () => {
			throw new Error("Preferences were not loaded");
		},
	};
	s.board = new (loadSource("board").Board)(s.client, () => {}, s.ctx.preferences);
	s.ctx.board = s.board;
	await new s.actions.ProjectAction(s.ctx).onKeyDown(s.event);
	await new s.actions.CurrentProjectAction(s.ctx).onKeyDown(s.event);
	await new s.actions.PreviousProjectAction(s.ctx).onKeyDown(s.event);
	assert.deepEqual(s.calls, ["b", "b", "a"]);
	assert.equal(s.alerts(), 0);
});

test("empty project list alerts without launching anything", async () => {
	const s = setup();
	s.client.threads.clear();
	await new s.actions.ProjectAction(s.ctx).onKeyDown(s.event);
	await new s.actions.PreviousProjectAction(s.ctx).onKeyDown(s.event);
	await new s.actions.CurrentProjectAction(s.ctx).onKeyDown(s.event);
	assert.deepEqual(s.calls, []);
	assert.equal(s.alerts(), 3);
});

test("three project keys show previous/current/next; centre opens without cycling", async () => {
	const s = setup();
	const prev = new s.actions.PreviousProjectAction(s.ctx);
	const current = new s.actions.CurrentProjectAction(s.ctx);
	const next = new s.actions.ProjectAction(s.ctx);
	assert.equal(prev.draw().title, "Gamma");
	assert.equal(current.draw().title, "Alpha");
	assert.equal(next.draw().title, "Beta");
	assert.equal(prev.draw().direction, "prev");
	assert.equal(current.draw().direction, undefined);
	assert.equal(next.draw().direction, "next");
	await current.onKeyDown(s.event);
	assert.deepEqual(s.calls, ["a"]);
	assert.equal(s.board.current().project.id, "a");
	await next.onKeyDown(s.event);
	assert.equal(current.draw().title, "Beta");
	assert.equal(prev.draw().title, "Alpha");
	assert.equal(next.draw().title, "Gamma");
	s.client.threads.delete("c");
	s.client.threads.delete("b");
	assert.equal(current.draw().title, "Alpha");
	assert.equal(next.draw().title, "Alpha");
	assert.equal(prev.draw().title, "Alpha");
});

test("navigation failure is handled with a key alert", async () => {
	const s = setup();
	s.client.openThread = async () => {
		throw new Error("Desktop unavailable");
	};
	await new s.actions.ProjectAction(s.ctx).onKeyDown(s.event);
	assert.equal(s.alerts(), 1);
});

test("provider choices restore after losing native settings and explicit By position stays cleared", () => {
	const s = setup();
	const saved = new Map();
	s.ctx.preferences = {
		provider: (id) => saved.get(id),
		selectProvider: async (id, value) => {
			saved.set(id, value);
		},
	};
	s.board.providers = () => [
		{ instanceId: "codex", driver: "codex", displayName: "Codex" },
		{ instanceId: "cursor", driver: "cursor", displayName: "Cursor" },
	];
	const restoredSettings = [];
	const key = { id: "key", isKey: () => true, coordinates: { row: 0, column: 0 }, device: { id: "neo" }, setSettings: async (value) => { restoredSettings.push(value); } };
	const original = new s.actions.UsageAction(s.ctx);
	original.onWillAppear({ action: key, payload: { settings: { provider: "cursor" } } });
	original.onWillDisappear({ action: key });
	const restored = new s.actions.UsageAction(s.ctx);
	restored.actions = [key];
	restored.onWillAppear({ action: key, payload: { settings: {} } });
	assert.equal(restored.draw(0, key).driver, "cursor");
	assert.equal(restoredSettings[0].provider, "cursor");
	restored.onDidReceiveSettings({ action: key, payload: { settings: { provider: "" } } });
	assert.equal(saved.get("key"), "");
	assert.equal(restored.draw(0, key).driver, "codex");
});

test("rapid project presses open each selected destination while persistence is pending", async () => {
	const s = setup();
	s.ctx.preferences = { selectProject: async () => {} };
	const next = new s.actions.ProjectAction(s.ctx);
	await Promise.all([next.onKeyDown(s.event), next.onKeyDown(s.event)]);
	assert.deepEqual(s.calls, ["b", "c"]);
});

test("desktop deep links target existing threads, serialize presses and recover after failure", async () => {
	const calls = [];
	const { T3Client } = loadSource(
		"t3client",
		{
			"node:child_process": {
				execFile: (...args) => {
					if (args[0] === "powershell.exe") {
						assert.match(args[1].at(-1), /MainWindowHandle/);
						args[3](null, "D:\\Apps\\T3 Code (Beta).exe\r\n");
					} else calls.push(args);
				},
			},
		},
		platformGlobals("win32"),
	);
	const client = new T3Client("http://127.0.0.1:3773", {}, () => {});
	client.applyConfig({ type: "snapshot", config: { environment: { environmentId: "desktop-env" }, providers: [] } });
	client.threads.set("mcp:a/b", { id: "mcp:a/b", projectId: "a" });
	client.threads.set("b", { id: "b", projectId: "b" });
	const first = client.openThread("mcp:a/b");
	const rejected = assert.rejects(first, /could not open/);
	const second = client.openThread("b");
	await new Promise(setImmediate);
	assert.equal(calls.length, 1);
	const [exe, args, options, finish] = calls[0];
	assert.match(exe, /T3 Code \(Beta\)\.exe$/);
	assert.equal(exe, "D:\\Apps\\T3 Code (Beta).exe");
	assert.equal(args.length, 1);
	assert.equal(args[0], "t3code://threads/desktop-env/mcp%3Aa%2Fb");
	assert.equal(options.shell, undefined);
	assert.equal(options.env.ELECTRON_RUN_AS_NODE, undefined);
	assert.equal(options.timeout, 20000);
	finish(new Error("Desktop unavailable"));
	await rejected;
	await new Promise(setImmediate);
	assert.equal(calls.length, 2);
	assert.equal(calls[1][1][0], "t3code://threads/desktop-env/b");
	calls[1][3](Object.assign(new Error("Secondary instance"), { code: 130 }));
	await second;
});

test("desktop process PID caching skips PowerShell while alive and re-discovers after failure", async () => {
	let psCount = 0;
	let failNextLaunch = false;
	const launches = [];
	const { T3Client } = loadSource(
		"t3client",
		{
			"node:child_process": {
				execFile: (file, args, _opts, cb) => {
					if (file === "powershell.exe") {
						psCount++;
						assert.match(args.at(-1), /MainWindowHandle/);
						assert.match(args.at(-1), /\$all \| Select-Object -First 1/);
						cb(null, `${process.pid}\tD:\\Apps\\T3 Code (Beta).exe\r\n`);
					} else {
						launches.push({ file, args });
						if (failNextLaunch) {
							failNextLaunch = false;
							cb(new Error("Exited"));
						} else {
							cb(null, "");
						}
					}
				},
			},
		},
		platformGlobals("win32"),
	);
	const client = new T3Client("http://127.0.0.1:3773", {}, () => {});
	client.applyConfig({ type: "snapshot", config: { environment: { environmentId: "env" }, providers: [] } });
	client.threads.set("t1", { id: "t1", projectId: "a" });
	await client.openThread("t1");
	await client.focusApp();
	assert.equal(psCount, 1);
	assert.deepEqual(structuredClone(launches.map((l) => l.args)), [["t3code://threads/env/t1"], []]);
	failNextLaunch = true;
	await assert.rejects(client.focusApp(), /Could not focus/);
	await client.focusApp();
	assert.equal(psCount, 2);
});

test("macOS deep links and focus use open without PowerShell", async () => {
	const calls = [];
	const { T3Client } = loadSource(
		"t3client",
		{
			"node:child_process": {
				execFile: (file, args, _opts, cb) => {
					calls.push({ file, args });
					cb(null, "");
				},
			},
		},
		platformGlobals("darwin"),
	);
	const client = new T3Client("http://127.0.0.1:3773", {}, () => {});
	client.applyConfig({ type: "snapshot", config: { environment: { environmentId: "mac-env" }, providers: [] } });
	client.threads.set("t1", { id: "t1", projectId: "a" });
	await client.openThread("t1");
	await client.focusApp();
	assert.deepEqual(structuredClone(calls), [
		{ file: "open", args: ["t3code://threads/mac-env/t1"] },
		{ file: "open", args: ["-a", "T3 Code"] },
	]);
});

test("missing or closed threads and missing environment do not launch anything", async () => {
	const { T3Client } = loadSource("t3client", {
		"node:child_process": { execFile: () => assert.fail("must not launch") },
	});
	const client = new T3Client("http://127.0.0.1:3773", {}, () => {});
	client.threads.set("live", { id: "live" });
	await assert.rejects(client.openThread("live"), /environment/);
	client.applyConfig({ type: "snapshot", config: { environment: { environmentId: "env" }, providers: [] } });
	client.threads.set("closed", { id: "closed", archivedAt: "2026-11-16T00:00:00Z" });
	await assert.rejects(client.openThread("missing"), /thread/);
	await assert.rejects(client.openThread("closed"), /thread/);
});

test("project buttons open the project's waiting/running thread rather than its newest idle thread", async () => {
	const s = setup();
	s.client.threads.set("running", { id: "running", projectId: "b", activityRunStatus: "running", updatedAt: "2026-11-14T00:00:00Z", lineage: {} });
	await new s.actions.ProjectAction(s.ctx).onKeyDown(s.event);
	assert.deepEqual(s.calls, ["running"]);
	s.client.threads.set("waiting", { id: "waiting", projectId: "b", pendingRuntimeRequest: { kind: "permission" }, updatedAt: "2026-11-13T00:00:00Z", lineage: {} });
	await new s.actions.CurrentProjectAction(s.ctx).onKeyDown(s.event);
	assert.deepEqual(s.calls, ["running", "waiting"]);
	await new s.actions.PreviousProjectAction(s.ctx).onKeyDown(s.event);
	assert.deepEqual(s.calls, ["running", "waiting", "a"]);
});

test("Needs You opens the oldest request, cycles queue on repeat presses, and ignores failing prefs", async () => {
	const s = setup();
	s.ctx.preferences = {
		selectProject: async () => {
			throw new Error("unwritable");
		},
	};
	s.board = new (loadSource("board").Board)(s.client, () => {}, s.ctx.preferences);
	s.ctx.board = s.board;
	const key = new s.actions.NeedsYouAction(s.ctx);
	const ask = s.client.threads.get("b");
	ask.pendingRuntimeRequest = { id: "ask", kind: "user_input", createdAt: "2026-11-17T01:00:00Z" };
	s.client.threads.get("a").pendingRuntimeRequest = { id: "approve", kind: "command", createdAt: "2026-11-17T02:00:00Z" };
	s.client.threads.get("c").pendingRuntimeRequest = { id: "auth", kind: "auth_refresh", createdAt: "2026-11-17T00:00:00Z" };
	assert.equal(key.draw(), 2);
	await key.onKeyDown(s.event);
	assert.equal(s.board.current().project.id, "b");
	await key.onKeyDown(s.event);
	assert.equal(s.board.current().project.id, "a");
	ask.pendingRuntimeRequest = null;
	await key.onKeyDown(s.event);
	assert.equal(s.board.current().project.id, "a");
	assert.equal(s.board.approval().request.id, "approve");
	assert.deepEqual(s.calls, ["b", "a", "a"]);
	assert.equal(s.alerts(), 0);
});

test("ProgressAction opens active thread when available or focuses app when none", async () => {
	const s = setup();
	const progress = new s.actions.ProgressAction(s.ctx);
	await progress.onKeyDown(s.event);
	assert.deepEqual(s.calls, ["a"]);
	s.client.threads.clear();
	await progress.onKeyDown(s.event);
	assert.equal(s.focusCalls.length, 1);
});

test("AskAction overflow/fallback keys deep-link to waiting thread and fall back to focusApp", async () => {
	const s = setup();
	const ask = s.client.threads.get("a");
	ask.pendingRuntimeRequest = { id: "q1", kind: "user_input", createdAt: "2026-11-17T01:00:00Z" };
	s.board.question = () => ({ thread: ask, request: ask.pendingRuntimeRequest, questions: "loading" });
	const key = new s.actions.AskAction(s.ctx);
	const keyAction = { id: "ask-0", isKey: () => true, coordinates: { row: 0, column: 0 }, device: { id: "neo" }, showAlert: async () => {} };
	key.draw(0, keyAction, 3);
	await key.onKeyDown({ action: keyAction });
	assert.deepEqual(s.calls, ["a"]);

	s.client.openThread = async () => {
		throw new Error("boom");
	};
	await key.onKeyDown({ action: keyAction });
	assert.equal(s.focusCalls.length, 1);
});

test("pressing Current Project on a fallback makes it both the live and the saved selection", async () => {
	const s = setup();
	const saved = { currentProjectId: "hidden", selectProject: async function (id) { this.currentProjectId = id; } };
	s.ctx.preferences = saved;
	s.ctx.board = s.board = new (loadSource("board").Board)(s.client, () => {}, saved);
	const shown = s.board.current().project.id;
	assert.equal(saved.currentProjectId, "hidden");
	await new s.actions.CurrentProjectAction(s.ctx).onKeyDown(s.event);
	assert.deepEqual(s.calls, [shown]);
	assert.equal(saved.currentProjectId, shown);
	s.client.projects.set("hidden", { id: "hidden", title: "Hidden" });
	s.client.threads.set("h", { id: "h", projectId: "hidden", updatedAt: "2026-11-16T00:00:00Z", lineage: {} });
	assert.equal(s.board.current().project.id, shown);
});

test("a hidden selection is logged once, and again only after it has been listed", () => {
	const s = setup();
	const logs = [];
	const board = new (loadSource("board").Board)(s.client, () => {}, { currentProjectId: "b", selectProject: async () => {} });
	board.debug = (m) => logs.push(m);
	const thread = s.client.threads.get("b");
	s.client.threads.delete("b");
	for (let i = 0; i < 5; i++) board.current();
	assert.equal(logs.length, 1);
	s.client.threads.set("b", thread);
	assert.equal(board.current().project.id, "b");
	s.client.threads.delete("b");
	for (let i = 0; i < 5; i++) board.current();
	assert.equal(logs.length, 2);
});
