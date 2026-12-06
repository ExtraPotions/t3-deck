const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
	checkNoUpdaterOrChannelCode,
	checkProtocolIsolation,
	checkNoTokenLogging,
	checkIdentityAndTrackedFiles,
	checkManifestAndIcons,
	checkUiRules,
	checkRepoHooksSetup,
	collectRepoState,
} = require("./policy-checks.cjs");
const { checkPreCommit, checkCommitMsg, EXPECTED_NAME, EXPECTED_EMAIL } = require("./git-hook-check.cjs");

const ROOT = path.resolve(__dirname, "..");

test("checkNoUpdaterOrChannelCode passes on repo and fails on updater files, tokens, or visible legacy update", () => {
	const repo = collectRepoState(ROOT);
	assert.deepEqual(checkNoUpdaterOrChannelCode(repo), { ok: true, errors: [] });

	assert.equal(checkNoUpdaterOrChannelCode({ ...repo, files: [...repo.files, "src/update.ts"] }).ok, false);
	assert.equal(checkNoUpdaterOrChannelCode({ ...repo, contents: { "src/actions.ts": 'const dir = "t3code-updater";' } }).ok, false);
	assert.equal(checkNoUpdaterOrChannelCode({ ...repo, contents: { "src/t3client.ts": 'args.push("--channel", "nightly");' } }).ok, false);

	const badManifest = structuredClone(repo.manifest);
	badManifest.Actions.find((a) => a.UUID === "com.expdare.t3deck.update").VisibleInActionsList = true;
	assert.equal(checkNoUpdaterOrChannelCode({ ...repo, manifest: badManifest }).ok, false);
});

test("checkProtocolIsolation passes on src/ and fails when protocol or transport leaks outside src/t3client.ts", () => {
	const repo = collectRepoState(ROOT);
	assert.deepEqual(checkProtocolIsolation({ srcFiles: repo.srcFiles }), { ok: true, errors: [] });

	for (const snippet of [
		'import { execFile } from "node:child_process";',
		"new WebSocket('ws://127.0.0.1:3773')",
		"await fetch('http://127.0.0.1:3773')",
		'const u = "t3code://threads/a/b";',
	]) {
		const res = checkProtocolIsolation({ srcFiles: { ...repo.srcFiles, "src/actions.ts": snippet } });
		assert.equal(res.ok, false, `expected failure for snippet: ${snippet}`);
	}
});

test("checkNoTokenLogging passes on src/ and fails on trace/debug logging or logging token identifiers", () => {
	const repo = collectRepoState(ROOT);
	assert.deepEqual(checkNoTokenLogging({ srcFiles: repo.srcFiles }), { ok: true, errors: [] });

	assert.equal(
		checkNoTokenLogging({ srcFiles: { "src/plugin.ts": 'streamDeck.logger.setLevel("trace");' } }).ok,
		false,
	);
	assert.equal(
		checkNoTokenLogging({ srcFiles: { "src/plugin.ts": 'streamDeck.logger.setLevel("info");', "src/t3client.ts": "this.log(`got ${token}`);" } }).ok,
		false,
	);
	assert.equal(
		checkNoTokenLogging({ srcFiles: { "src/plugin.ts": 'streamDeck.logger.setLevel("info");', "src/actions.ts": "console.log(t3Token);" } }).ok,
		false,
	);
	// Static string mentioning the word "token" without interpolating a variable stays allowed.
	assert.equal(
		checkNoTokenLogging({ srcFiles: { "src/plugin.ts": 'streamDeck.logger.setLevel("info");', "src/t3client.ts": 'this.log("T3 token was rejected");' } }).ok,
		true,
	);
});

test("checkIdentityAndTrackedFiles passes on repo and fails on wrong author, forbidden tracked files, or credit bleed", () => {
	const repo = collectRepoState(ROOT);
	assert.deepEqual(checkIdentityAndTrackedFiles(repo), { ok: true, errors: [] });

	assert.equal(checkIdentityAndTrackedFiles({ ...repo, pkg: { ...repo.pkg, author: "Other" } }).ok, false);
	assert.equal(checkIdentityAndTrackedFiles({ ...repo, manifest: { ...repo.manifest, Author: "Other" } }).ok, false);
	assert.equal(checkIdentityAndTrackedFiles({ ...repo, trackedFiles: [...repo.trackedFiles, "HANDOFF.md"] }).ok, false);
	assert.equal(checkIdentityAndTrackedFiles({ ...repo, trackedFiles: [...repo.trackedFiles, "tok3.txt"] }).ok, false);
	assert.equal(checkIdentityAndTrackedFiles({ ...repo, gitignore: "node_modules/\n" }).ok, false);
	assert.equal(checkIdentityAndTrackedFiles({ ...repo, fileContents: { "src/actions.ts": "// Co-Authored-By: Claude <noreply@anthropic.com>" } }).ok, false);
	assert.equal(checkIdentityAndTrackedFiles({ ...repo, fileContents: { "README.md": "Built for TypicalBits" } }).ok, false);
});

test("checkManifestAndIcons passes on repo and fails on Neo MinimumVersion, version drift, or bad PNG dimensions", () => {
	const repo = collectRepoState(ROOT);
	assert.deepEqual(checkManifestAndIcons(repo), { ok: true, errors: [] });

	const oldMin = structuredClone(repo.manifest);
	oldMin.Software.MinimumVersion = "7.1";
	assert.equal(checkManifestAndIcons({ ...repo, manifest: oldMin }).ok, false);

	const badVer = structuredClone(repo.manifest);
	badVer.Version = "0.1.0.0";
	assert.equal(checkManifestAndIcons({ ...repo, manifest: badVer }).ok, false);

	// Synthetic temp plugin folder with wrong PNG dimension (180x180 for a 20x20 action icon).
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3deck-icon-check-"));
	try {
		const imgs = path.join(tmpDir, "imgs");
		fs.mkdirSync(imgs, { recursive: true });
		const makeFakePng = (file, w, h) => {
			const buf = Buffer.alloc(24);
			buf.writeUInt32BE(0x89504e47, 0);
			buf.writeUInt32BE(0x0d0a1a0a, 4);
			buf.writeUInt32BE(w, 16);
			buf.writeUInt32BE(h, 20);
			fs.writeFileSync(file, buf);
		};
		makeFakePng(path.join(imgs, "plugin.png"), 288, 288);
		makeFakePng(path.join(imgs, "plugin@2x.png"), 576, 576);
		makeFakePng(path.join(imgs, "category.png"), 28, 28);
		makeFakePng(path.join(imgs, "category@2x.png"), 56, 56);
		makeFakePng(path.join(imgs, "focus.png"), 180, 180);
		makeFakePng(path.join(imgs, "focus@2x.png"), 180, 180);
		makeFakePng(path.join(imgs, "focus-key.png"), 72, 72);
		makeFakePng(path.join(imgs, "focus-key@2x.png"), 144, 144);
		const miniManifest = {
			Version: `${repo.pkg.version}.0`,
			Software: { MinimumVersion: "7.6" },
			Icon: "imgs/plugin",
			CategoryIcon: "imgs/category",
			Actions: [{ UUID: "com.expdare.t3deck.focus", Icon: "imgs/focus", Controllers: ["Keypad"], States: [{ Image: "imgs/focus-key" }] }],
		};
		const badDimRes = checkManifestAndIcons({ pkg: repo.pkg, manifest: miniManifest, pluginDir: tmpDir });
		assert.equal(badDimRes.ok, false);
		assert.match(badDimRes.errors[0], /180x180/);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("checkUiRules passes on ui/ and fails on checkbox inputs or pill border-radius", () => {
	const repo = collectRepoState(ROOT);
	assert.deepEqual(checkUiRules({ uiFiles: repo.uiFiles }), { ok: true, errors: [] });

	assert.equal(checkUiRules({ uiFiles: { "ui/bad.html": '<input type="checkbox" id="x">' } }).ok, false);
	assert.equal(checkUiRules({ uiFiles: { "ui/bad.html": ".btn { border-radius: 999px; }" } }).ok, false);
	assert.equal(checkUiRules({ uiFiles: { "ui/bad.html": ".btn { border-radius: 50%; }" } }).ok, false);
});

test("checkRepoHooksSetup passes on repo and fails if repo core.hooksPath is set, hook missing, or CRLF", () => {
	const repo = collectRepoState(ROOT);
	assert.equal(repo.localHooksPath, "");
	assert.deepEqual(checkRepoHooksSetup({ rootDir: ROOT, localHooksPath: repo.localHooksPath }), { ok: true, errors: [] });

	const setLocalRes = checkRepoHooksSetup({ rootDir: ROOT, localHooksPath: ".githooks" });
	assert.equal(setLocalRes.ok, false);
	assert.match(setLocalRes.errors[0], /unset/);

	const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "t3deck-hooks-check-"));
	try {
		fs.mkdirSync(path.join(tmpRepo, ".githooks"), { recursive: true });
		fs.writeFileSync(path.join(tmpRepo, ".githooks", "pre-commit"), "#!/bin/sh\r\nnode tools/git-hook-check.cjs\r\n");
		fs.writeFileSync(path.join(tmpRepo, ".githooks", "commit-msg"), "#!/bin/sh\nnode tools/git-hook-check.cjs\n");
		const res = checkRepoHooksSetup({ rootDir: tmpRepo, localHooksPath: "" });
		assert.equal(res.ok, false);
		assert.match(res.errors[0], /LF/);

		fs.rmSync(path.join(tmpRepo, ".githooks", "pre-commit"));
		const missingRes = checkRepoHooksSetup({ rootDir: tmpRepo, localHooksPath: "" });
		assert.equal(missingRes.ok, false);
		assert.match(missingRes.errors[0], /Missing repo hook/);
	} finally {
		fs.rmSync(tmpRepo, { recursive: true, force: true });
	}
});

test("git-hook-check pre-commit and commit-msg pass valid expDARE commits and block violations", () => {
	const goodPre = checkPreCommit({
		authorName: EXPECTED_NAME,
		authorEmail: EXPECTED_EMAIL,
		committerName: EXPECTED_NAME,
		committerEmail: EXPECTED_EMAIL,
		stagedFiles: ["src/board.ts"],
		stagedContents: { "src/board.ts": "export const x = 1;" },
	});
	assert.deepEqual(goodPre, { ok: true, errors: [] });

	assert.equal(
		checkPreCommit({
			authorName: "Someone Else",
			authorEmail: EXPECTED_EMAIL,
			stagedFiles: ["src/board.ts"],
			stagedContents: {},
		}).ok,
		false,
	);
	assert.equal(
		checkPreCommit({
			authorName: EXPECTED_NAME,
			authorEmail: EXPECTED_EMAIL,
			stagedFiles: ["HANDOFF.md"],
			stagedContents: {},
		}).ok,
		false,
	);
	assert.equal(
		checkPreCommit({
			authorName: EXPECTED_NAME,
			authorEmail: EXPECTED_EMAIL,
			stagedFiles: ["src/test.ts"],
			stagedContents: { "src/test.ts": 'const h = "Authorization: Bearer super_secret_token_value_1234";' },
		}).ok,
		false,
	);
	assert.equal(
		checkPreCommit({
			authorName: EXPECTED_NAME,
			authorEmail: EXPECTED_EMAIL,
			stagedFiles: ["src/test.ts"],
			stagedContents: { "src/test.ts": "// TypicalBits" },
		}).ok,
		false,
	);

	assert.deepEqual(checkCommitMsg("Fix Usage key layout\n\n- Keep rounded rectangle badge"), { ok: true, errors: [] });
	assert.equal(checkCommitMsg("Update\n\nCo-Authored-By: Claude <noreply@anthropic.com>").ok, false);
	assert.equal(checkCommitMsg("Update\n\nGenerated with Codex").ok, false);
});
