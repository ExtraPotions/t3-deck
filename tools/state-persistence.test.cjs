const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { loadSource } = require("./test-helpers.cjs");

test("metadata-only snapshots preserve projects and threads across newer sequences", () => {
	const { T3Client } = loadSource("t3client");
	const c = new T3Client("http://127.0.0.1:3773", {}, () => {});
	c.emitChange = () => {};
	c.state = "online";
	c.applyShell({ kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [{ id: "a", title: "Alpha" }, { id: "b", title: "Beta" }], threads: [{ id: "t", projectId: "a" }] } });
	c.applyShell({ kind: "snapshot", resolvedRepositoryIdentityRoots: ["E:\\Alpha"], snapshot: { snapshotSequence: 2, projects: [{ id: "a", title: "Enriched Alpha" }], threads: [] } });
	assert.equal(c.threads.size, 1);
	assert.equal(c.projects.size, 2);
	assert.equal(c.projects.get("a").title, "Enriched Alpha");
	c.applyShell({ kind: "snapshot", snapshot: { snapshotSequence: 3, projects: [{ id: "b", title: "Beta" }], threads: [] } });
	assert.equal(c.threads.size, 0);
	assert.equal(c.projects.has("a"), false);
});

test("preferences survive a new instance, concurrent saves, valid serverUrl, and explicit provider clearing", async () => {
	const { Preferences } = loadSource("preferences");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t3deck-prefs-test-"));
	try {
		const file = path.join(dir, "preferences.json");
		fs.writeFileSync(file, JSON.stringify({ version: 1, currentProjectId: "init", providers: {}, serverUrl: "http://100.64.0.5:3773" }));
		const p = new Preferences(file);
		await p.load();
		assert.equal(p.serverUrl, "http://100.64.0.5:3773");
		await Promise.all([p.selectProject("chosen"), p.selectProvider("key", "cursor"), p.selectWindow("key", "group:Gemini Models")]);
		const restored = new Preferences(file);
		await restored.load();
		assert.equal(restored.currentProjectId, "chosen");
		assert.equal(restored.provider("key"), "cursor");
		assert.equal(restored.window("key"), "group:Gemini Models");
		assert.equal(restored.serverUrl, "http://100.64.0.5:3773");
		await restored.selectProvider("key", "");
		await restored.selectWindow("key", "");
		const cleared = new Preferences(file);
		await cleared.load();
		assert.equal(cleared.provider("key"), "");
		assert.equal(cleared.window("key"), "");
		assert.deepEqual(fs.readdirSync(dir), ["preferences.json"]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("invalid preferences and invalid serverUrl are preserved rather than overwritten, and unwritable state stays clean", async () => {
	const { Preferences } = loadSource("preferences");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t3deck-prefs-test-"));
	try {
		const file = path.join(dir, "preferences.json");
		fs.writeFileSync(file, "broken");
		const p = new Preferences(file);
		await assert.rejects(p.load());
		await assert.rejects(p.selectProject("a"));
		await assert.rejects(p.selectProvider("k", "claude"));
		assert.equal(p.currentProjectId, undefined);
		assert.equal(p.provider("k"), undefined);
		assert.equal(fs.readFileSync(file, "utf8"), "broken");

		for (const badUrl of ["not-a-url", "", "file:///C:/foo"]) {
			const raw = JSON.stringify({ version: 1, providers: {}, serverUrl: badUrl });
			fs.writeFileSync(file, raw);
			const p2 = new Preferences(file);
			await assert.rejects(p2.load());
			assert.equal(fs.readFileSync(file, "utf8"), raw);
		}
		const badWinRaw = JSON.stringify({ version: 1, providers: {}, windows: { k: 42 } });
		fs.writeFileSync(file, badWinRaw);
		const p3 = new Preferences(file);
		await assert.rejects(p3.load());
		assert.equal(fs.readFileSync(file, "utf8"), badWinRaw);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("Board restores selected project without overwriting it during a partial list", async () => {
	const { Board } = loadSource("board");
	const projects = new Map([["a", { id: "a", title: "Alpha" }], ["b", { id: "b", title: "Beta" }]]);
	const threads = new Map([["a", { id: "a", projectId: "a", updatedAt: "2026-11-16T00:00:00Z", lineage: {} }]]);
	const saved = {
		currentProjectId: "b",
		selectProject: async function (id) {
			this.currentProjectId = id;
		},
	};
	const b = new Board({ projects, threads }, () => {}, saved);
	assert.equal(b.current().project.id, "a");
	assert.equal(saved.currentProjectId, "b");
	threads.set("b", { id: "b", projectId: "b", updatedAt: "2026-11-16T00:00:00Z", lineage: {} });
	assert.equal(b.current().project.id, "b");
	await b.cycleProject();
	assert.equal(saved.currentProjectId, "a");
	const restarted = new Board({ projects, threads }, () => {}, saved);
	assert.equal(restarted.current().project.id, "a");
});
