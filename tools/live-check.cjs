// Live check against the running T3 Code, for use after T3 Code updates or changes to src/t3client.ts.
// It issues a 10-minute session, creates one throwaway thread in this repo's T3 project, sends that thread the
// commands the deck keys send (Plan / Default, Approval Mode, Settle, Snooze), checks each through the shell
// stream, then deletes the thread and revokes the session. It starts no turn and never touches another thread.
// Run: node tools/live-check.cjs
"use strict";
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { loadSource } = require("./test-helpers.cjs");

const T3_CLI = process.env.T3_CLI || path.join(os.homedir(), ".t3", "bin", process.platform === "win32" ? "t3.cmd" : "t3");
const TITLE = "T3 Deck live check (throwaway)";

function t3(args) {
	const [cmd, argv] = process.platform === "win32" ? ["cmd.exe", ["/d", "/c", T3_CLI, ...args]] : [T3_CLI, args];
	return execFileSync(cmd, argv, { encoding: "utf8", windowsHide: true, timeout: 60_000 });
}

function issueSession() {
	const out = t3(["auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--ttl", "10m", "--label", "T3 Deck live check", "--json"]);
	try {
		const s = JSON.parse(out.slice(out.indexOf("{")));
		if (typeof s.token === "string" && typeof s.sessionId === "string") return s;
	} catch {
		// The parse error would quote the output, which holds the token.
	}
	throw new Error("t3 auth session issue --json returned an unexpected shape");
}

function waitFor(what, test, ms = 15_000) {
	const started = Date.now();
	return new Promise((resolve, reject) => {
		const poll = () => {
			const v = test();
			if (v) return resolve(v);
			if (Date.now() - started > ms) return reject(new Error(`timed out waiting for ${what}`));
			setTimeout(poll, 100);
		};
		poll();
	});
}

async function main() {
	const session = issueSession();
	// If our token were rejected, the client would mint a 30-day plugin token. A missing CLI path stops that.
	process.env.T3_CLI = path.join(os.tmpdir(), "t3deck-live-check-no-cli");
	const { T3Client, discoverServerUrl } = loadSource("t3client");
	const tokens = { load: async () => session.token, save: async () => Promise.reject(new Error("the live check saves no tokens")) };
	const client = new T3Client(discoverServerUrl(), tokens, (msg) => console.log(`  client: ${msg}`));
	const threadId = randomUUID();
	const thread = () => client.threads.get(threadId);
	const describe = () => {
		const t = thread();
		return t ? `interaction=${t.interactionMode} runtime=${t.runtimeMode} settled=${t.settledOverride} snoozedUntil=${t.snoozedUntil}` : "not in the active list";
	};
	let created = false;
	let failures = 0;
	try {
		client.start();
		await waitFor("T3 Code to come online", () => client.state === "online", 20_000);
		const repo = path.resolve(__dirname, "..").toLowerCase();
		const project = [...client.projects.values()].find((p) => !p.archivedAt && path.resolve(p.workspaceRoot).toLowerCase() === repo);
		if (!project) throw new Error(`no T3 project has ${repo} as its folder`);
		const modelSelection = [...client.threads.values()].find((t) => t.projectId === project.id && t.modelSelection)?.modelSelection;
		if (!modelSelection) throw new Error(`no thread in "${project.title}" to copy a model selection from`);

		await client.dispatch({ type: "thread.create", threadId, projectId: project.id, title: TITLE, modelSelection, runtimeMode: "approval-required", interactionMode: "default", branch: null, worktreePath: null, createdBy: "agent", creationSource: "server" });
		created = true;
		await waitFor("the throwaway thread to appear", thread);
		console.log(`created "${TITLE}" in "${project.title}": ${describe()}`);

		const snoozed = () => !!thread()?.snoozedUntil && Date.parse(thread().snoozedUntil) > Date.now();
		const steps = [
			["Plan mode", () => client.setInteractionMode(threadId, "plan"), () => thread()?.interactionMode === "plan"],
			["Default mode", () => client.setInteractionMode(threadId, "default"), () => thread()?.interactionMode === "default"],
			["Approval Mode: edits", () => client.setRuntimeMode(threadId, "auto-accept-edits"), () => thread()?.runtimeMode === "auto-accept-edits"],
			["Approval Mode: auto", () => client.setRuntimeMode(threadId, "auto"), () => thread()?.runtimeMode === "auto"],
			["Approval Mode: full", () => client.setRuntimeMode(threadId, "full-access"), () => thread()?.runtimeMode === "full-access"],
			["Approval Mode: ask", () => client.setRuntimeMode(threadId, "approval-required"), () => thread()?.runtimeMode === "approval-required"],
			// A settled or snoozed thread may leave the active list; the deck's undo grace covers that.
			["Settle", () => client.settleThread(threadId, true), () => !thread() || thread().settledOverride === "settled"],
			["Reopen", () => client.settleThread(threadId, false), () => !!thread() && thread().settledOverride !== "settled"],
			["Snooze 1 h", () => client.snoozeThread(threadId, 60), () => !thread() || snoozed()],
			["Wake", () => client.snoozeThread(threadId, 0), () => !!thread() && !snoozed()],
		];
		for (const [name, send, done] of steps) {
			try {
				await send();
				await waitFor(name, done);
				console.log(`ok    ${name}: ${describe()}`);
			} catch (e) {
				failures++;
				console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : e} (${describe()})`);
			}
		}
	} finally {
		if (created) {
			try {
				await client.dispatch({ type: "thread.delete", threadId });
				await waitFor("the throwaway thread to go", () => !thread());
				console.log("deleted the throwaway thread");
			} catch (e) {
				failures++;
				console.log(`FAIL  could not delete throwaway thread ${threadId}: ${e instanceof Error ? e.message : e}`);
			}
		}
		client.stop();
		try {
			t3(["auth", "session", "revoke", session.sessionId]);
			console.log("revoked the live check session");
		} catch {
			console.log(`could not revoke session ${session.sessionId}; it expires at ${session.expiresAt}`);
		}
	}
	return failures;
}

main().then(
	(failures) => {
		console.log(failures ? `${failures} step(s) failed` : "all steps passed");
		process.exit(failures ? 1 : 0);
	},
	(e) => {
		console.log(`live check failed: ${e instanceof Error ? e.message : e}`);
		process.exit(1);
	},
);
