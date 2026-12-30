const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { loadSource } = require("./test-helpers.cjs");

test("applyConfig merges providerStatusDeltas without wiping providerOrder and prunes on full statuses", () => {
	const { T3Client } = loadSource("t3client");
	const c = new T3Client("http://127.0.0.1:3773", {}, () => {});
	c.emitChange = () => {};
	c.applyConfig({
		type: "snapshot",
		config: {
			environment: { environmentId: "env-1" },
			providers: [
				{ instanceId: "claude", driver: "claudeAgent", enabled: true, auth: { status: "authenticated" }, displayName: "Claude" },
				{ instanceId: "codex", driver: "codex", enabled: true, auth: { status: "authenticated" }, displayName: "Codex" },
			],
		},
	});
	assert.deepEqual(c.providerOrder, ["claude", "codex"]);

	c.applyConfig({
		type: "providerStatusDeltas",
		payload: {
			providers: [
				{ instanceId: "codex", driver: "codex", enabled: true, auth: { status: "authenticated" }, usageLimits: { windows: [{ id: "w", kind: "session", label: "5h", usedPercent: 42 }] } },
				{ instanceId: "cursor", driver: "cursor", enabled: true, auth: { status: "authenticated" } },
			],
		},
	});
	assert.deepEqual(c.providerOrder, ["claude", "codex", "cursor"]);
	assert.equal(c.providers.get("claude").displayName, "Claude");
	assert.equal(c.providers.get("codex").displayName, "Codex");
	assert.equal(c.providers.get("codex").usageLimits.windows[0].usedPercent, 42);

	c.applyConfig({
		type: "providerStatuses",
		payload: {
			providers: [{ instanceId: "claude", driver: "claudeAgent", enabled: true, auth: { status: "authenticated" } }],
		},
	});
	assert.deepEqual(c.providerOrder, ["claude"]);
	assert.equal(c.providers.has("codex"), false);
	assert.equal(c.providers.has("cursor"), false);
});

test("WebSocket lifecycle handles stale sockets, duplicate Exit, Pong heartbeat timeout, and reissued reset", async () => {
	const sockets = [];
	const scheduled = [];
	const cleared = [];
	let nextTimerId = 1;
	let fakeNow = 1000;
	let tokenStatus = 200;
	let issueCount = 0;

	class MockWebSocket {
		static OPEN = 1;
		static CLOSED = 3;
		constructor(url) {
			this.url = url;
			this.readyState = 1;
			this.sent = [];
			sockets.push(this);
		}
		send(data) {
			this.sent.push(JSON.parse(data));
		}
		close() {
			this.readyState = 3;
		}
	}

	const FakeDate = class extends Date {
		static now() {
			return fakeNow;
		}
	};

	const { T3Client } = loadSource(
		"t3client",
		{
			"node:child_process": {
				execFile: (_file, _args, _opts, cb) => {
					issueCount++;
					cb(null, `tok-${issueCount}\n`);
				},
			},
		},
		{
			Date: FakeDate,
			WebSocket: MockWebSocket,
			fetch: async () => ({
				ok: tokenStatus === 200,
				status: tokenStatus,
				json: async () => ({ ticket: "ws-tick" }),
			}),
			setTimeout: (fn, ms) => {
				const t = { id: nextTimerId++, fn, ms, kind: "timeout", cleared: false };
				scheduled.push(t);
				return t;
			},
			clearTimeout: (t) => {
				if (t) {
					t.cleared = true;
					cleared.push(t.id);
				}
			},
			setInterval: (fn, ms) => {
				const t = { id: nextTimerId++, fn, ms, kind: "interval", cleared: false };
				scheduled.push(t);
				return t;
			},
			clearInterval: (t) => {
				if (t) {
					t.cleared = true;
					cleared.push(t.id);
				}
			},
		},
	);

	let token = "initial-tok";
	const logs = [];
	const c = new T3Client(
		"http://127.0.0.1:3773",
		{
			load: async () => token,
			save: async (v) => {
				token = v;
			},
		},
		(m) => logs.push(m),
	);

	c.start();
	await new Promise(setImmediate);
	await new Promise(setImmediate);
	assert.equal(sockets.length, 1);
	const ws1 = sockets[0];
	ws1.onopen();

	const pingInterval = scheduled.find((t) => t.kind === "interval" && !t.cleared);
	assert.ok(pingInterval);

	// Receive first snapshot -> goes online and resets reissued.
	c.reissued = true;
	ws1.onmessage({ data: JSON.stringify({ _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [], threads: [] } }] }) });
	assert.equal(c.state, "online");
	assert.equal(c.reissued, false);

	// Server text can quote thread content: refusals and log lines name only its kind.
	const refused = c.call("orchestration.dispatchCommand", {});
	const callId = ws1.sent.at(-1).id;
	ws1.onmessage({ data: JSON.stringify({ _tag: "Exit", requestId: callId, exit: { _tag: "Failure", cause: { _tag: "Fail", error: { _tag: "OrchestrationDispatchCommandError", message: "Private title" } } } }) });
	await assert.rejects(refused, (e) => e.message === "T3 Code refused the request (OrchestrationDispatchCommandError)");
	ws1.onmessage({ data: "Private title" });
	const defect = JSON.stringify({ _tag: "Defect", defect: "Private title" });
	ws1.onmessage({ data: defect });
	assert.deepEqual(logs.slice(-2), ["bad message from T3 (SyntaxError)", `T3 defect (${defect.length} chars)`]);
	assert.ok(logs.every((m) => !m.includes("Private title")));

	// Pong refreshes activity timestamp; ping within 60s stays online.
	fakeNow += 30_000;
	ws1.onmessage({ data: JSON.stringify({ _tag: "Pong" }) });
	fakeNow += 25_000;
	pingInterval.fn();
	assert.equal(c.state, "online");

	// Stale Exit from shell + config must only fail once and schedule one retry timer.
	const retriesBefore = scheduled.filter((t) => t.kind === "timeout" && t.ms >= 2000 && !t.cleared).length;
	ws1.onmessage({ data: JSON.stringify({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure" } }) });
	ws1.onmessage({ data: JSON.stringify({ _tag: "Exit", requestId: "2", exit: { _tag: "Failure" } }) });
	assert.equal(c.state, "offline");
	const activeRetries = scheduled.filter((t) => t.kind === "timeout" && t.ms >= 2000 && !t.cleared);
	assert.equal(activeRetries.length - retriesBefore, 1);

	// Old socket messages after fail() must be ignored.
	ws1.onmessage({ data: JSON.stringify({ _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot", snapshot: { snapshotSequence: 99, projects: [{ id: "ghost", title: "Ghost", workspaceRoot: "E:\\G" }], threads: [] } }] }) });
	assert.equal(c.projects.size, 0);

	// Reconnect on 401 should succeed once because reissued was reset while online.
	tokenStatus = 401;
	let calls = 0;
	c.requestTicket = async (tok) => {
		calls++;
		if (calls === 1) return { ok: false, status: 401 };
		return { ok: true, status: 200, json: async () => ({ ticket: `t-${tok}` }) };
	};
	activeRetries[0].fn();
	for (let i = 0; i < 6; i++) await new Promise(setImmediate);
	assert.equal(sockets.length, 2);
	const ws2 = sockets[1];
	ws2.onopen();
	fakeNow += 65_000;
	const ping2 = scheduled.filter((t) => t.kind === "interval" && !t.cleared).pop();
	ping2.fn();
	assert.equal(c.state, "offline");

	c.stop();
	const remainingRetries = scheduled.filter((t) => t.kind === "timeout" && t.ms >= 2000 && !t.cleared);
	assert.equal(remainingRetries.length, 0);
});

test("Board classifies waiting kinds consistently, handles mcp-elicitation, retries errors, and caches frames", async () => {
	let fakeNow = 10_000;
	const FakeDate = class extends Date {
		static now() {
			return fakeNow;
		}
	};
	const { Board } = loadSource("board", {}, { Date: FakeDate });
	let qCalls = 0;
	let qFail = true;
	const client = {
		state: "online",
		projects: new Map([["p", { id: "p", title: "Proj", workspaceRoot: "E:\\P" }]]),
		threads: new Map([
			["t-unknown", { id: "t-unknown", projectId: "p", title: "Unknown", status: "completed", activityRunStatus: null, pendingRuntimeRequest: { id: "u1", kind: "future_unknown_kind", createdAt: "2026-11-17T00:00:00Z" }, updatedAt: "2026-11-17T00:00:00Z", lineage: {} }],
			["t-auth", { id: "t-auth", projectId: "p", title: "Auth", status: "completed", activityRunStatus: null, pendingRuntimeRequest: { id: "a1", kind: "auth_refresh", createdAt: "2026-11-17T00:00:00Z" }, updatedAt: "2026-11-17T00:00:00Z", lineage: {} }],
			["t-mcp", { id: "t-mcp", projectId: "p", title: "MCP", status: "running", activityRunStatus: "running", pendingRuntimeRequest: { id: "m1", kind: "mcp-elicitation", createdAt: "2026-11-17T01:00:00Z" }, updatedAt: "2026-11-17T01:00:00Z", lineage: {} }],
		]),
		getQuestions: async () => {
			qCalls++;
			if (qFail) throw new Error("transient");
			return [{ id: "q1", header: "Pick", question: "One?", options: [{ label: "Yes", description: "" }] }];
		},
	};
	const board = new Board(client, () => {});
	assert.equal(board.phaseOf(client.threads.get("t-unknown")), "done");
	assert.equal(board.phaseOf(client.threads.get("t-auth")), "done");
	assert.equal(board.phaseOf(client.threads.get("t-mcp")), "input");
	assert.equal(board.needsYouQueue().length, 1);

	const mcpQ = board.question();
	assert.equal(mcpQ.request.id, "m1");
	assert.deepEqual(structuredClone(mcpQ.questions), []);
	assert.equal(qCalls, 0);

	// Switch to user_input and test error backoff -> retry after 5s.
	client.threads.set("t-mcp", { id: "t-mcp", projectId: "p", title: "Ask", status: "running", activityRunStatus: "running", pendingRuntimeRequest: { id: "q-err", kind: "user_input", createdAt: "2026-11-17T01:00:00Z" }, updatedAt: "2026-11-17T01:00:00Z", lineage: {} });
	assert.equal(board.question().questions, "loading");
	await new Promise(setImmediate);
	assert.equal(board.question().questions, "error");
	assert.equal(qCalls, 1);

	fakeNow += 2_000;
	assert.equal(board.question().questions, "error");
	assert.equal(qCalls, 1);

	fakeNow += 4_000;
	qFail = false;
	assert.equal(board.question().questions, "loading");
	await new Promise(setImmediate);
	assert.equal(board.question().questions[0].header, "Pick");
	assert.equal(qCalls, 2);

	// Frame memoization & pruning.
	board.beginFrame();
	const p1 = board.projects();
	const p2 = board.projects();
	assert.equal(p1, p2);
	client.threads.delete("t-mcp");
	// Still cached within the frame, then refreshed after endFrame.
	assert.equal(board.projects(), p1);
	board.endFrame();
	assert.notEqual(board.projects(), p1);
});

test("discoverServerUrl follows env -> pref -> server-runtime.json -> default and refreshProvider merges updates", async () => {
	const { discoverServerUrl, T3Client } = loadSource("t3client");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t3deck-runtime-"));
	try {
		const runtimeFile = path.join(dir, "server-runtime.json");
		fs.writeFileSync(runtimeFile, JSON.stringify({ port: 4123, host: "0.0.0.0" }));
		assert.equal(discoverServerUrl({ envUrl: "http://127.0.0.1:9999", preferredUrl: "http://127.0.0.1:8888", runtimeFile }), "http://127.0.0.1:9999");
		assert.equal(discoverServerUrl({ envUrl: "", preferredUrl: "http://127.0.0.1:8888", runtimeFile }), "http://127.0.0.1:8888");
		assert.equal(discoverServerUrl({ envUrl: "", preferredUrl: "", runtimeFile }), "http://127.0.0.1:4123");
		const warnings = [];
		const warn = (m) => warnings.push(m);
		assert.equal(discoverServerUrl({ envUrl: "http://192.0.2.10:3773", preferredUrl: "http://t3.example.com", runtimeFile, warn }), "http://127.0.0.1:4123");
		assert.deepEqual(warnings, ["T3DECK_URL ignored: use https, or plain http only to this computer", "serverUrl ignored: use https, or plain http only to this computer"]);
		assert.equal(discoverServerUrl({ envUrl: "https://t3.example.com", runtimeFile }), "https://t3.example.com");
		assert.equal(discoverServerUrl({ envUrl: "", preferredUrl: "http://localhost:3773", runtimeFile }), "http://localhost:3773");
		assert.equal(discoverServerUrl({ envUrl: "", preferredUrl: "http://[::1]:3773", runtimeFile }), "http://[::1]:3773");
		assert.equal(discoverServerUrl({ envUrl: "http://localhost.example.com", preferredUrl: "not a url", runtimeFile }), "http://127.0.0.1:4123");
		fs.writeFileSync(runtimeFile, JSON.stringify({ port: "bad" }));
		assert.equal(discoverServerUrl({ envUrl: "", preferredUrl: "", runtimeFile }), "http://127.0.0.1:3773");
		assert.equal(discoverServerUrl({ envUrl: "", preferredUrl: "", runtimeFile: path.join(dir, "missing.json") }), "http://127.0.0.1:3773");

		const c = new T3Client("http://127.0.0.1:3773", {}, () => {});
		let changes = 0;
		c.emitChange = () => {
			changes++;
		};
		c.applyConfig({
			type: "snapshot",
			config: {
				providers: [{ instanceId: "codex", driver: "codex", displayName: "Codex Pro", enabled: true, auth: { status: "authenticated" }, usageLimits: { windows: [{ id: "primary", kind: "weekly", label: "Weekly", usedPercent: 98 }] } }],
			},
		});
		const calls = [];
		c.call = async (tag, payload) => {
			calls.push({ tag, payload });
			return {
				providers: [
					{
						instanceId: "codex",
						driver: "codex",
						displayName: "Codex Pro",
						enabled: true,
						auth: { status: "authenticated" },
						usageLimits: { checkedAt: new Date().toISOString(), windows: [{ id: "primary", kind: "weekly", label: "Weekly", usedPercent: 50 }] },
					},
				],
			};
		};
		await c.refreshProvider("codex");
		assert.deepEqual(structuredClone(calls), [{ tag: "server.refreshProviders", payload: { instanceId: "codex" } }]);
		assert.equal(c.providers.get("codex").usageLimits.windows[0].usedPercent, 50);
		assert.ok(changes >= 2);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("T3Client merges hub usageLimitSources, dispatches mode/triage/forceStop commands, and Board.activeThreads sorts by urgency", async () => {
	const { T3Client } = loadSource("t3client");
	const { Board } = loadSource("board");
	const c = new T3Client("http://127.0.0.1:3773", {}, () => {});
	c.emitChange = () => {};
	const dispatched = [];
	const rpcCalls = [];
	c.dispatch = async (cmd) => dispatched.push(cmd);
	c.call = async (tag, payload) => {
		rpcCalls.push({ tag, payload });
		return {};
	};

	c.applyConfig({
		type: "snapshot",
		config: {
			providers: [{ instanceId: "codex", driver: "codex", displayName: "Codex #️⃣1️⃣", enabled: true, auth: { status: "authenticated" } }],
			usageLimitSources: [
				{
					id: "hub-1",
					label: "Team Hub",
					accounts: [{ id: "acc-1", driver: "claudeAgent", label: "Work", plan: "Max", usageLimits: { windows: [{ id: "w", kind: "weekly", label: "Weekly", usedPercent: 25 }] } }],
				},
			],
		},
	});

	const board = new Board(c, () => {});
	assert.deepEqual(
		structuredClone(board.providers().map((p) => p.instanceId)),
		["hub:hub-1:acc-1", "codex"],
	);

	// usageLimitSourcesUpdated replaces hub sources without wiping regular providers.
	c.applyConfig({
		type: "usageLimitSourcesUpdated",
		payload: { usageLimitSources: [] },
	});
	assert.deepEqual(
		structuredClone(board.providers().map((p) => p.instanceId)),
		["codex"],
	);

	// New RPC methods send exact verified schemas.
	await c.forceStopThread("t1", "r1");
	await c.setInteractionMode("t1", "plan");
	await c.setRuntimeMode("t1", "auto");
	await c.settleThread("t1", true);
	await c.settleThread("t1", false);
	await c.snoozeThread("t1", 60);
	await c.snoozeThread("t1", 0);

	assert.deepEqual(structuredClone(rpcCalls), [{ tag: "orchestration.forceStopThread", payload: { threadId: "t1", runId: "r1" } }]);
	assert.equal(dispatched[0].type, "thread.interaction-mode.set");
	assert.equal(dispatched[0].interactionMode, "plan");
	assert.equal(dispatched[1].type, "thread.runtime-mode.set");
	assert.equal(dispatched[1].runtimeMode, "auto");
	assert.equal(dispatched[2].type, "thread.settle");
	assert.equal(dispatched[3].type, "thread.unsettle");
	assert.equal(dispatched[3].reason, "user");
	assert.equal(dispatched[4].type, "thread.snooze");
	assert.ok(Date.parse(dispatched[4].snoozedUntil) > Date.now());
	assert.equal(dispatched[5].type, "thread.unsnooze");
	assert.equal(dispatched[5].reason, "user");

	// Board.activeThreads orders waiting -> working -> newest idle across projects.
	c.projects.set("p1", { id: "p1", title: "Alpha", workspaceRoot: "E:\\A", archivedAt: null });
	c.projects.set("p2", { id: "p2", title: "Beta", workspaceRoot: "E:\\B", archivedAt: null });
	c.threads.set("t-idle", { id: "t-idle", projectId: "p1", title: "Idle", status: "completed", activityRunStatus: null, pendingRuntimeRequest: null, updatedAt: "2026-12-06T03:00:00Z", archivedAt: null, settledOverride: null, snoozedUntil: null, lineage: { relationshipToParent: null } });
	c.threads.set("t-work", { id: "t-work", projectId: "p1", title: "Work", status: "running", activityRunStatus: "running", pendingRuntimeRequest: null, updatedAt: "2026-12-06T01:00:00Z", archivedAt: null, settledOverride: null, snoozedUntil: null, lineage: { relationshipToParent: null } });
	c.threads.set("t-wait", { id: "t-wait", projectId: "p2", title: "Wait", status: "running", activityRunStatus: "running", pendingRuntimeRequest: { id: "req1", kind: "command", createdAt: "2026-12-06T02:00:00Z" }, updatedAt: "2026-12-06T02:00:00Z", archivedAt: null, settledOverride: null, snoozedUntil: null, lineage: { relationshipToParent: null } });
	assert.deepEqual(
		structuredClone(board.activeThreads().map((x) => x.thread.id)),
		["t-wait", "t-work", "t-idle"],
	);
});
