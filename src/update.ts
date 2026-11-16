import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export type UpdateStatus = { status: "checking" | "current" | "available" | "staging" | "ready" | "unknown"; installed?: string; latest?: string };

const RELEASES = "https://api.github.com/repos/pingdotgg/t3code/releases?per_page=5";
const INSTALLED_FILE = path.join(os.homedir(), ".t3", "userdata", "desktop-last-started-version");
const UPDATER_DIR = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "t3code-updater");
const PENDING_DIR = path.join(UPDATER_DIR, "pending");
const PENDING_FILE = path.join(PENDING_DIR, "update-info.json");
const APP_EXE = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "Programs", "t3code", "T3 Code (Nightly).exe");
const APP_IMAGE = "T3 Code (Nightly).exe";

/** Compares the installed T3 Code nightly with GitHub's newest and with a downloaded, not yet installed update. */
export class UpdateWatcher extends EventEmitter {
	state: UpdateStatus = { status: "checking" };
	private busy = false;

	start(): void {
		void this.check();
		setInterval(() => void this.check(), 30 * 60_000);
	}

	/** Downloads and verifies the newest installer into the updater's cache. Nothing is installed until restart(). */
	async stage(): Promise<void> {
		const version = this.state.latest;
		if (this.busy || this.state.status !== "available" || !version) return;
		this.busy = true;
		this.state = { ...this.state, status: "staging" };
		this.emit("change");
		try {
			await stageInstaller(version);
		} finally {
			this.busy = false;
			await this.check();
		}
	}

	/** Closes T3 gracefully, runs the staged installer silently, and lets it start T3 again. */
	async restart(): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			await applyStagedUpdate();
		} finally {
			this.busy = false;
			await this.check();
		}
	}

	async check(): Promise<void> {
		try {
			const installed = (await readFile(INSTALLED_FILE, "utf8")).trim();
			const pending = await readPending();
			const latest = await fetchLatest().catch(() => undefined);
			let status: UpdateStatus["status"] = "current";
			if (pending && newer(pending, installed)) status = "ready";
			else if (latest && newer(latest, installed)) status = "available";
			else if (!latest) status = "unknown";
			this.state = { status, installed, latest: pending && status === "ready" ? pending : latest };
		} catch {
			this.state = { status: "unknown" };
		}
		this.emit("change");
	}
}

async function readPending(): Promise<string | undefined> {
	try {
		const info = JSON.parse(await readFile(PENDING_FILE, "utf8")) as { fileName?: string };
		return info.fileName?.match(/(\d+\.\d+\.\d+-[a-z]+\.\d+\.\d+)/)?.[1];
	} catch {
		return undefined;
	}
}

async function fetchLatest(): Promise<string | undefined> {
	const res = await fetch(RELEASES, { headers: { accept: "application/vnd.github+json", "user-agent": "t3deck" } });
	if (!res.ok) return undefined;
	const list = (await res.json()) as { tag_name: string; draft: boolean }[];
	return list.find((r) => !r.draft)?.tag_name.replace(/^v/, "");
}

function newer(a: string, b: string): boolean {
	const pa = a.split(/\D+/).filter(Boolean).map(Number);
	const pb = b.split(/\D+/).filter(Boolean).map(Number);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const d = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (d) return d > 0;
	}
	return false;
}

const GH_HEADERS = { accept: "application/vnd.github+json", "user-agent": "t3deck" };

function execFileP(cmd: string, args: string[], timeout = 30_000): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile(cmd, args, { windowsHide: true, timeout }, (err) => (err ? reject(err) : resolve()));
	});
}

/** Downloads the release installer, checks its sha256 against GitHub's digest, and writes the updater's pending record. */
async function stageInstaller(version: string): Promise<void> {
	const name = `T3-Code-${version}-x64.exe`;
	const release = (await (await fetch(`https://api.github.com/repos/pingdotgg/t3code/releases/tags/v${version}`, { headers: GH_HEADERS })).json()) as {
		assets?: { name: string; digest?: string; browser_download_url: string }[];
	};
	const asset = release.assets?.find((a) => a.name === name);
	const want = asset?.digest?.replace(/^sha256:/, "");
	if (!asset || !want) throw new Error(`release has no ${name} with a digest`);

	await mkdir(PENDING_DIR, { recursive: true });
	const tmp = path.join(PENDING_DIR, `${name}.partial`);
	const res = await fetch(asset.browser_download_url, { headers: { "user-agent": "t3deck" } });
	if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
	try {
		await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
		const sha256 = await hashFile(tmp, "sha256", "hex");
		if (sha256 !== want) throw new Error("installer checksum does not match the release");
		const sha512 = await hashFile(tmp, "sha512", "base64");
		await rename(tmp, path.join(PENDING_DIR, name));
		await writeFile(PENDING_FILE, JSON.stringify({ fileName: name, sha512, isAdminRightsRequired: false }));
	} catch (err) {
		await rm(tmp, { force: true });
		throw err;
	}
}

function hashFile(file: string, algorithm: string, encoding: "hex" | "base64"): Promise<string> {
	return new Promise((resolve, reject) => {
		const hash = createHash(algorithm);
		const stream = createReadStream(file);
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("error", reject);
		stream.on("end", () => resolve(hash.digest(encoding)));
	});
}

/**
 * electron-updater only auto-installs an update that the running process downloaded itself, so a staged file is ignored on quit.
 * This does what it does for an in-app update: T3 closes, the updater's installer runs with --updated, and --force-run starts T3 after it.
 */
async function applyStagedUpdate(): Promise<void> {
	const info = JSON.parse(await readFile(PENDING_FILE, "utf8")) as { fileName: string };
	const staged = path.join(PENDING_DIR, info.fileName);
	await stat(staged);
	// Graceful close (no /F). A failure here just means T3 was not running.
	await execFileP("taskkill", ["/IM", APP_IMAGE]).catch(() => undefined);
	await waitForT3Exit(90_000);
	const installer = path.join(UPDATER_DIR, "installer.exe");
	await copyFile(staged, installer);
	await execFileP(installer, ["--updated", "/S", "--force-run"], 15 * 60_000);
	await rm(PENDING_FILE, { force: true });
}

async function waitForT3Exit(timeoutMs: number): Promise<void> {
	const until = Date.now() + timeoutMs;
	while (await t3Running()) {
		if (Date.now() > until) throw new Error("T3 did not close, so the update was not installed");
		await new Promise((resolve) => setTimeout(resolve, 2_000));
	}
}

/** True while any process runs from T3's install folder (the app, its helpers, or its server). */
function t3Running(): Promise<boolean> {
	return new Promise((resolve) => {
		execFile(
			"powershell",
			["-NoProfile", "-Command", "(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -match 'Programs.t3code' }).Count"],
			{ windowsHide: true },
			(err, stdout) => resolve(!err && Number(stdout.trim()) > 0),
		);
	});
}

/** Short build label for a key, e.g. "0.1.10-nightly.20261115.4749" becomes "4749". */
export function buildLabel(v?: string): string {
	return v?.split(".").pop() ?? "";
}
