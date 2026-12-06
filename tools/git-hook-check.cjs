const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const EXPECTED_NAME = "expDARE";
const EXPECTED_EMAIL = "5340947+ExtraPotions@users.noreply.github.com";

const FORBIDDEN_STAGED_RE = /^(HANDOFF\.md|assets\/screensaver\/receipt\.md|com\.expdare\.t3deck\.sdPlugin\/(bin|logs)\/|com\.expdare\.t3deck\.sdPlugin\/\.testhook|.*tok[^/]*\.txt$|.*\.env$|.*\.pem$|.*\.key$|.*preferences\.json$)/i;
const CONTENT_SKIP = new Set(["tools/policy-checks.cjs", "tools/policy-checks.test.cjs", "tools/git-hook-check.cjs"]);
const SECRET_CONTENT_RES = [
	{ label: "private key", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
	{ label: "Bearer token", re: /Authorization\s*:\s*Bearer\s+[A-Za-z0-9._-]{16,}/i },
	{ label: "TypicalBits brand reference", re: /\bTypicalBits\b/i },
	{ label: "Co-Authored-By line", re: /^\s*Co-Authored-By\s*:/im },
];
const COMMIT_MSG_FORBIDDEN_RES = [
	{ label: "Co-Authored-By trailer", re: /^\s*Co-Authored-By\s*:/im },
	{ label: "AI/bot generation credit", re: /Generated (?:with|by) (?:Claude|AI|ChatGPT|Codex|Cursor|Antigravity|Gemini|Copilot)/i },
	{ label: "AI noreply email", re: /noreply@(?:anthropic|openai)\.com/i },
	{ label: "TypicalBits brand reference", re: /\bTypicalBits\b/i },
];

function checkPreCommit({ authorName, authorEmail, committerName, committerEmail, stagedFiles, stagedContents }) {
	const errors = [];
	if (authorName !== EXPECTED_NAME || authorEmail !== EXPECTED_EMAIL) {
		errors.push(`Commit author must be ${EXPECTED_NAME} <${EXPECTED_EMAIL}>, got ${authorName} <${authorEmail}>`);
	}
	if ((committerName ?? authorName) !== EXPECTED_NAME || (committerEmail ?? authorEmail) !== EXPECTED_EMAIL) {
		errors.push(`Committer must be ${EXPECTED_NAME} <${EXPECTED_EMAIL}>, got ${committerName} <${committerEmail}>`);
	}
	for (const raw of stagedFiles ?? []) {
		const rel = raw.replace(/\\/g, "/");
		if (FORBIDDEN_STAGED_RE.test(rel)) {
			errors.push(`Forbidden file staged for commit: ${rel}`);
		}
	}
	for (const [raw, text] of Object.entries(stagedContents ?? {})) {
		const rel = raw.replace(/\\/g, "/");
		if (CONTENT_SKIP.has(rel)) continue;
		for (const rule of SECRET_CONTENT_RES) {
			if (rule.re.test(text)) {
				errors.push(`Staged file ${rel} contains forbidden ${rule.label}`);
			}
		}
	}
	return { ok: errors.length === 0, errors };
}

function checkCommitMsg(message) {
	const errors = [];
	const text = String(message ?? "");
	for (const rule of COMMIT_MSG_FORBIDDEN_RES) {
		if (rule.re.test(text)) {
			errors.push(`Commit message contains forbidden ${rule.label}`);
		}
	}
	return { ok: errors.length === 0, errors };
}

function gitConfigValue(key) {
	try {
		return execFileSync("git", ["config", "--get", key], { encoding: "utf8" }).trim();
	} catch {
		return "";
	}
}

function runCli(hookName, arg) {
	if (hookName === "pre-commit") {
		const authorName = process.env.GIT_AUTHOR_NAME || gitConfigValue("user.name");
		const authorEmail = process.env.GIT_AUTHOR_EMAIL || gitConfigValue("user.email");
		const committerName = process.env.GIT_COMMITTER_NAME || authorName;
		const committerEmail = process.env.GIT_COMMITTER_EMAIL || authorEmail;
		const stagedRaw = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], { encoding: "utf8" });
		const stagedFiles = stagedRaw.split("\0").filter(Boolean);
		const stagedContents = {};
		for (const rel of stagedFiles) {
			try {
				const buf = execFileSync("git", ["show", `:${rel}`]);
				if (!buf.includes(0)) stagedContents[rel] = buf.toString("utf8");
			} catch {
				/* ignore submodule/unreadable entry */
			}
		}
		const res = checkPreCommit({ authorName, authorEmail, committerName, committerEmail, stagedFiles, stagedContents });
		if (!res.ok) {
			for (const e of res.errors) console.error(`pre-commit blocked: ${e}`);
			process.exit(1);
		}
		return;
	}
	if (hookName === "commit-msg") {
		if (!arg) {
			console.error("commit-msg blocked: missing commit message file path");
			process.exit(1);
		}
		const msg = fs.readFileSync(arg, "utf8");
		const res = checkCommitMsg(msg);
		if (!res.ok) {
			for (const e of res.errors) console.error(`commit-msg blocked: ${e}`);
			process.exit(1);
		}
	}
}

if (require.main === module) {
	runCli(process.argv[2], process.argv[3]);
}

module.exports = { checkPreCommit, checkCommitMsg, EXPECTED_NAME, EXPECTED_EMAIL };
