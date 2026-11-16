const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

function loadSource(name, mocks = {}) {
	const exports = {};
	const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src", `${name}.ts`), "utf8"), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
	}).outputText;
	vm.runInNewContext(code, {
		exports, process, setTimeout, clearTimeout,
		require: (id) => id in mocks ? mocks[id] : require(id),
	});
	return exports;
}

function setup() {
	const calls = [];
	const sdk = { logger: { warn: () => {} } };
	const actions = loadSource("actions", {
		"@elgato/streamdeck": { __esModule: true, default: sdk, action: () => (type) => type, SingletonAction: class {} },
		"./render": { projectKey: (p) => p },
	});
	const { Board } = loadSource("board");
	const client = {
		state: "online", projects: new Map(), threads: new Map(),
		openProject: async (id) => calls.push(id),
	};
	for (const [id, title] of [["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]]) {
		client.projects.set(id, { id, title, workspaceRoot: `E:\\${title}` });
		client.threads.set(id, { id, projectId: id, updatedAt: "2026-11-15T00:00:00Z", lineage: {} });
	}
	const board = new Board(client, () => {});
	const ctx = { client, board, refresh: () => {} };
	let alerts = 0;
	const event = { action: { showAlert: async () => { alerts++; } } };
	return { actions, client, board, ctx, event, calls, alerts: () => alerts };
}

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
	s.client.openProject = async () => { throw new Error("Desktop unavailable"); };
	await new s.actions.ProjectAction(s.ctx).onKeyDown(s.event);
	assert.equal(s.alerts(), 1);
});

test("packaged CLI gets literal paths, serializes presses and recovers after failure", async () => {
	const calls = [];
	const { T3Client } = loadSource("t3client", {
		"node:child_process": { execFile: (...args) => calls.push(args) },
	});
	const client = new T3Client("http://127.0.0.1:3773", {}, () => {});
	const workspaceRoot = "E:\\Projects & tools\\$project'; literal";
	client.projects.set("a", { workspaceRoot });
	client.projects.set("b", { workspaceRoot: "E:\\Other" });
	const first = client.openProject("a");
	const rejected = assert.rejects(first, /could not open/);
	const second = client.openProject("b");
	await Promise.resolve();
	assert.equal(calls.length, 1);
	const [exe, args, options, finish] = calls[0];
	assert.match(exe, /T3 Code \(Nightly\)\.exe$/);
	assert.equal(args[1], "app");
	assert.equal(args[2], workspaceRoot);
	assert.equal(options.shell, undefined);
	assert.equal(options.env.ELECTRON_RUN_AS_NODE, "1");
	assert.equal(options.timeout, 20000);
	finish(new Error("Desktop unavailable"));
	await rejected;
	assert.equal(calls.length, 2);
	assert.equal(calls[1][1][2], "E:\\Other");
	calls[1][3](null);
	await second;
});

test("unknown and non-Windows projects do not launch the desktop CLI", async () => {
	const { T3Client } = loadSource("t3client", {
		"node:child_process": { execFile: () => assert.fail("must not launch") },
	});
	const client = new T3Client("http://127.0.0.1:3773", {}, () => {});
	client.projects.set("remote", { workspaceRoot: "/home/user/project" });
	await assert.rejects(client.openProject("missing"), /local Windows workspace/);
	await assert.rejects(client.openProject("remote"), /local Windows workspace/);
});
