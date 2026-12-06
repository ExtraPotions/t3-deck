const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const BANNED_UPDATER_RE = /t3code-updater|update-info\.json|autoInstallOnAppQuit|T3-Code-|--updated|--force-run|installer\.exe|\btaskkill\b|Invoke-WebRequest|api\.github\.com\/repos\/pingdotgg|desktop-last-started-version|update-track|release-channel|--channel/i;
const PROTOCOL_TRANSPORT_RE = /node:child_process|["']child_process["']|\bWebSocket\b|\bfetch\s*\(|wss?:\/\/|\/api\/auth\/|\bwsTicket\b|orchestrationProtocol|\borchestration\.|subscribeServerConfig|t3code:\/\/|t3\.cmd/;
const FORBIDDEN_TRACKED_RE = /^(HANDOFF\.md|assets\/screensaver\/receipt\.md|com\.expdare\.t3deck\.sdPlugin\/(bin|logs)\/|com\.expdare\.t3deck\.sdPlugin\/\.testhook|.*tok[^/]*\.txt$|.*preferences\.json$)/i;
const REQUIRED_GITIGNORE = ["HANDOFF.md", "assets/screensaver/receipt.md", "*.sdPlugin/bin/", "*.sdPlugin/logs/", "*.sdPlugin/.testhook"];
const ATTRIBUTION_SKIP = new Set(["tools/policy-checks.cjs", "tools/policy-checks.test.cjs", "tools/git-hook-check.cjs"]);
const ATTRIBUTION_RES = [
	/^\s*Co-Authored-By\s*:/im,
	/Generated (?:with|by) (?:Claude|AI|ChatGPT|Codex|Cursor|Antigravity|Gemini|Copilot)/i,
	/noreply@(?:anthropic|openai)\.com/i,
	/\bTypicalBits\b/i,
];
const TOKEN_IDENT_RE = /\b(t3Token|token|authorization|bearer|wsTicket)\b/i;
const LOG_CALL_RE = /\b(?:streamDeck\.logger\.(?:trace|debug|info|warn|error)|this\.log|console\.(?:log|info|warn|error|debug|trace))\s*\(/g;

function result(errors) {
	return { ok: errors.length === 0, errors };
}

function listFilesRecursive(dir, base = dir) {
	if (!fs.existsSync(dir)) return [];
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === ".git") continue;
			out.push(...listFilesRecursive(full, base));
		} else {
			out.push(path.relative(base, full).replace(/\\/g, "/"));
		}
	}
	return out;
}

function readTextFiles(rootDir, relPaths) {
	const out = {};
	for (const rel of relPaths) {
		const full = path.join(rootDir, rel);
		if (fs.existsSync(full) && fs.statSync(full).isFile()) {
			out[rel] = fs.readFileSync(full, "utf8");
		}
	}
	return out;
}

function checkNoUpdaterOrChannelCode({ rootDir, files, contents, manifest }) {
	const errors = [];
	const fileList = Array.isArray(files) ? files : files ? Object.keys(files) : rootDir ? listFilesRecursive(rootDir) : [];
	if (fileList.includes("src/update.ts") || (rootDir && fs.existsSync(path.join(rootDir, "src/update.ts")))) {
		errors.push("src/update.ts must not exist");
	}
	let scanMap = contents;
	if (!scanMap) {
		if (files && !Array.isArray(files)) scanMap = files;
		else if (rootDir) {
			const targets = fileList.filter((f) => (/^src\/[^/]+\.ts$/.test(f) || /^com\.expdare\.t3deck\.sdPlugin\/ui\/[^/]+\.html$/.test(f)));
			scanMap = readTextFiles(rootDir, targets);
		} else scanMap = {};
	}
	for (const [rel, text] of Object.entries(scanMap)) {
		if (!/^src\/[^/]+\.ts$/.test(rel) && !/^com\.expdare\.t3deck\.sdPlugin\/ui\/[^/]+\.html$/.test(rel)) continue;
		const m = text.match(BANNED_UPDATER_RE);
		if (m) errors.push(`${rel} contains banned updater/channel token: ${m[0]}`);
	}
	const updateAction = manifest?.Actions?.find((a) => a.UUID === "com.expdare.t3deck.update");
	if (!updateAction) errors.push("manifest.json is missing legacy action com.expdare.t3deck.update");
	else if (updateAction.VisibleInActionsList !== false) {
		errors.push("com.expdare.t3deck.update must set VisibleInActionsList: false");
	}
	return result(errors);
}

function checkProtocolIsolation({ srcFiles }) {
	const errors = [];
	for (const [rel, text] of Object.entries(srcFiles)) {
		const normalized = rel.replace(/\\/g, "/");
		if (normalized === "src/t3client.ts" || normalized === "t3client.ts") continue;
		const m = text.match(PROTOCOL_TRANSPORT_RE);
		if (m) errors.push(`${normalized} contains protocol/transport code outside src/t3client.ts: ${m[0]}`);
	}
	return result(errors);
}

function extractCallArgs(text, openParenIndex) {
	let depth = 0;
	let quote = null;
	let escaped = false;
	for (let i = openParenIndex; i < text.length; i++) {
		const ch = text[i];
		if (escaped) {
			escaped = false;
			continue;
		}
		if (quote) {
			if (ch === "\\") escaped = true;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			quote = ch;
			continue;
		}
		if (ch === "(") depth++;
		else if (ch === ")") {
			depth--;
			if (depth === 0) return text.slice(openParenIndex + 1, i);
		}
	}
	return text.slice(openParenIndex + 1);
}

function stripStaticStringsKeepExprs(code) {
	let out = "";
	let i = 0;
	while (i < code.length) {
		const ch = code[i];
		if (ch === '"' || ch === "'") {
			const q = ch;
			i++;
			while (i < code.length) {
				if (code[i] === "\\") i += 2;
				else if (code[i] === q) {
					i++;
					break;
				} else i++;
			}
			out += " ";
			continue;
		}
		if (ch === "`") {
			i++;
			while (i < code.length) {
				if (code[i] === "\\") i += 2;
				else if (code[i] === "$" && code[i + 1] === "{") {
					i += 2;
					let depth = 1;
					const start = i;
					while (i < code.length && depth > 0) {
						if (code[i] === "{") depth++;
						else if (code[i] === "}") depth--;
						i++;
					}
					out += ` ${code.slice(start, i - 1)} `;
				} else if (code[i] === "`") {
					i++;
					break;
				} else i++;
			}
			continue;
		}
		out += ch;
		i++;
	}
	return out;
}

function checkNoTokenLogging({ srcFiles }) {
	const errors = [];
	const pluginKey = Object.keys(srcFiles).find((k) => k.replace(/\\/g, "/") === "src/plugin.ts" || k === "plugin.ts");
	if (pluginKey) {
		const pluginSrc = srcFiles[pluginKey];
		if (!/streamDeck\.logger\.setLevel\(\s*["']info["']\s*\)/.test(pluginSrc)) {
			errors.push("src/plugin.ts must keep streamDeck.logger.setLevel(\"info\")");
		}
		if (/setLevel\(\s*["'](?:trace|debug)["']\s*\)/.test(pluginSrc)) {
			errors.push("src/plugin.ts must never enable trace or debug logging");
		}
	}
	for (const [rel, text] of Object.entries(srcFiles)) {
		LOG_CALL_RE.lastIndex = 0;
		let m;
		while ((m = LOG_CALL_RE.exec(text)) !== null) {
			const openIdx = m.index + m[0].length - 1;
			const args = extractCallArgs(text, openIdx);
			const activeCode = stripStaticStringsKeepExprs(args);
			const hit = activeCode.match(TOKEN_IDENT_RE);
			if (hit) {
				errors.push(`${rel} logs potential secret identifier (${hit[0]}): ${args.trim().slice(0, 80)}`);
			}
		}
	}
	return result(errors);
}

function checkIdentityAndTrackedFiles({ pkg, manifest, trackedFiles, gitignore, fileContents }) {
	const errors = [];
	if (pkg?.author !== "expDARE") errors.push(`package.json author must be "expDARE", got ${JSON.stringify(pkg?.author)}`);
	if (manifest?.Author !== "expDARE") errors.push(`manifest.json Author must be "expDARE", got ${JSON.stringify(manifest?.Author)}`);
	for (const f of trackedFiles ?? []) {
		const normalized = f.replace(/\\/g, "/");
		if (FORBIDDEN_TRACKED_RE.test(normalized)) {
			errors.push(`Forbidden file is tracked in git: ${normalized}`);
		}
	}
	const giLines = new Set((gitignore ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
	for (const req of REQUIRED_GITIGNORE) {
		if (!giLines.has(req)) errors.push(`.gitignore missing required ignore rule: ${req}`);
	}
	for (const [rel, text] of Object.entries(fileContents ?? {})) {
		const normalized = rel.replace(/\\/g, "/");
		if (ATTRIBUTION_SKIP.has(normalized)) continue;
		for (const re of ATTRIBUTION_RES) {
			const hit = text.match(re);
			if (hit) errors.push(`${normalized} contains forbidden attribution/brand text: ${hit[0].trim()}`);
		}
	}
	return result(errors);
}

function readPngSize(filePath) {
	const buf = fs.readFileSync(filePath);
	if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
		throw new Error(`Invalid PNG signature in ${filePath}`);
	}
	return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function checkIconPair(pluginDir, baseRel, w1x, errors) {
	if (!baseRel) {
		errors.push(`Missing icon path for expected ${w1x}x${w1x} asset`);
		return;
	}
	for (const [suffix, dim] of [[".png", w1x], ["@2x.png", w1x * 2]]) {
		const rel = `${baseRel}${suffix}`;
		const full = path.join(pluginDir, rel);
		if (!fs.existsSync(full)) {
			errors.push(`Missing icon file: ${rel}`);
			continue;
		}
		try {
			const size = readPngSize(full);
			if (size.width !== dim || size.height !== dim) {
				errors.push(`Icon ${rel} is ${size.width}x${size.height}, expected ${dim}x${dim}`);
			}
		} catch (err) {
			errors.push(err instanceof Error ? err.message : String(err));
		}
	}
}

function versionAtLeast(actual, minimum) {
	const a = String(actual ?? "").split(".").map((n) => Number.parseInt(n, 10) || 0);
	const b = String(minimum ?? "").split(".").map((n) => Number.parseInt(n, 10) || 0);
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const av = a[i] ?? 0;
		const bv = b[i] ?? 0;
		if (av > bv) return true;
		if (av < bv) return false;
	}
	return true;
}

function checkManifestAndIcons({ pkg, manifest, pluginDir }) {
	const errors = [];
	if (typeof manifest?.Version !== "string" || !manifest.Version.startsWith(`${pkg?.version}.`)) {
		errors.push(`manifest.Version (${manifest?.Version}) must start with package.json version (${pkg?.version}.)`);
	}
	const usesNeo = (manifest?.Actions ?? []).some((a) => Array.isArray(a.Controllers) && a.Controllers.includes("Neo"));
	if (usesNeo && !versionAtLeast(manifest?.Software?.MinimumVersion, "7.6")) {
		errors.push(`manifest.Software.MinimumVersion (${manifest?.Software?.MinimumVersion}) must be >= 7.6 for Neo controller`);
	}
	checkIconPair(pluginDir, manifest?.Icon, 288, errors);
	checkIconPair(pluginDir, manifest?.CategoryIcon, 28, errors);
	for (const action of manifest?.Actions ?? []) {
		checkIconPair(pluginDir, action.Icon, 20, errors);
		for (const state of action.States ?? []) {
			checkIconPair(pluginDir, state.Image, 72, errors);
		}
		if (action.PropertyInspectorPath) {
			const piPath = path.join(pluginDir, action.PropertyInspectorPath);
			if (!fs.existsSync(piPath)) {
				errors.push(`Missing PropertyInspectorPath for ${action.UUID}: ${action.PropertyInspectorPath}`);
			}
		}
	}
	return result(errors);
}

function checkUiRules({ uiFiles }) {
	const errors = [];
	for (const [rel, html] of Object.entries(uiFiles ?? {})) {
		if (/<input\b[^>]*\btype\s*=\s*(?:["']?checkbox\b)/i.test(html)) {
			errors.push(`${rel} uses a checkbox input (use a toggle switch instead)`);
		}
		if (/border-radius\s*:\s*(?:999\d*px|50%)/i.test(html)) {
			errors.push(`${rel} uses pill border-radius (use rounded rectangles instead)`);
		}
	}
	return result(errors);
}

function checkRepoHooksSetup({ rootDir, hooksPath }) {
	const errors = [];
	if (hooksPath !== ".githooks") {
		errors.push(`git core.hooksPath must be ".githooks", got ${JSON.stringify(hooksPath)}`);
	}
	for (const hookName of ["pre-commit", "commit-msg"]) {
		const hookFile = path.join(rootDir, ".githooks", hookName);
		if (!fs.existsSync(hookFile)) {
			errors.push(`Missing repo hook: .githooks/${hookName}`);
			continue;
		}
		const content = fs.readFileSync(hookFile, "utf8");
		if (content.includes("\r")) errors.push(`.githooks/${hookName} must use LF line endings`);
		if (!content.includes("$GIT_COMMON_DIR/hooks/$HOOK_NAME")) {
			errors.push(`.githooks/${hookName} must chain to existing .git/hooks/${hookName}`);
		}
		if (!content.includes("tools/git-hook-check.cjs")) {
			errors.push(`.githooks/${hookName} must invoke tools/git-hook-check.cjs`);
		}
	}
	return result(errors);
}

function collectRepoState(rootDir) {
	const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
	const pluginDir = path.join(rootDir, "com.expdare.t3deck.sdPlugin");
	const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "manifest.json"), "utf8"));
	const gitignore = fs.readFileSync(path.join(rootDir, ".gitignore"), "utf8");
	const allFiles = listFilesRecursive(rootDir);
	const srcPaths = allFiles.filter((f) => /^src\/[^/]+\.ts$/.test(f));
	const uiPaths = allFiles.filter((f) => /^com\.expdare\.t3deck\.sdPlugin\/ui\/[^/]+\.html$/.test(f));
	const srcFiles = readTextFiles(rootDir, srcPaths);
	const uiFiles = readTextFiles(rootDir, uiPaths);
	const trackedRaw = execFileSync("git", ["ls-files", "-z"], { cwd: rootDir, encoding: "utf8" });
	const trackedFiles = trackedRaw.split("\0").filter(Boolean);
	const textTracked = trackedFiles.filter((f) => /\.(?:ts|js|cjs|mjs|json|md|html|css|py|ps1|sh|yml|yaml)$/i.test(f) || f.startsWith(".githooks/") || f === ".gitignore" || f === ".gitattributes");
	const fileContents = readTextFiles(rootDir, textTracked);
	let hooksPath = "";
	try {
		hooksPath = execFileSync("git", ["config", "--local", "--get", "core.hooksPath"], { cwd: rootDir, encoding: "utf8" }).trim();
	} catch {
		hooksPath = "";
	}
	return { rootDir, pluginDir, pkg, manifest, gitignore, files: allFiles, srcFiles, uiFiles, trackedFiles, fileContents, hooksPath };
}

module.exports = {
	checkNoUpdaterOrChannelCode,
	checkProtocolIsolation,
	checkNoTokenLogging,
	checkIdentityAndTrackedFiles,
	checkManifestAndIcons,
	checkUiRules,
	checkRepoHooksSetup,
	collectRepoState,
};
