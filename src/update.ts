import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type UpdateStatus = { status: "checking" | "current" | "available" | "ready" | "unknown"; installed?: string; latest?: string };

const RELEASES = "https://api.github.com/repos/pingdotgg/t3code/releases?per_page=5";
const INSTALLED_FILE = path.join(os.homedir(), ".t3", "userdata", "desktop-last-started-version");
const PENDING_FILE = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "t3code-updater", "pending", "update-info.json");

/** Compares the installed T3 Code nightly with GitHub's newest and with a downloaded, not yet installed update. */
export class UpdateWatcher extends EventEmitter {
	state: UpdateStatus = { status: "checking" };

	start(): void {
		void this.check();
		setInterval(() => void this.check(), 30 * 60_000);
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

/** Short build label for a key, e.g. "0.1.10-nightly.20261115.4749" becomes "4749". */
export function buildLabel(v?: string): string {
	return v?.split(".").pop() ?? "";
}
