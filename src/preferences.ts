import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type Data = { currentProjectId?: string; providers: Record<string, string>; windows: Record<string, string>; serverUrl?: string };

/** Non-secret choices live outside Stream Deck's process and profile cache. */
export class Preferences {
	private data: Data = { providers: {}, windows: {} };
	private pending: Promise<void> = Promise.resolve();
	private writable = false;

	constructor(readonly file = path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "T3Deck", "preferences.json")) {}

	async load(): Promise<void> {
		let missing = false;
		try {
			const value = JSON.parse(await readFile(this.file, "utf8"));
			if (
				!value ||
				typeof value !== "object" ||
				Array.isArray(value) ||
				value.version !== 1 ||
				!value.providers ||
				typeof value.providers !== "object" ||
				Array.isArray(value.providers) ||
				Object.values(value.providers).some((v) => typeof v !== "string") ||
				(value.windows !== undefined && (!value.windows || typeof value.windows !== "object" || Array.isArray(value.windows) || Object.values(value.windows).some((v) => typeof v !== "string"))) ||
				(value.currentProjectId !== undefined && typeof value.currentProjectId !== "string") ||
				(value.serverUrl !== undefined && !isValidHttpUrl(value.serverUrl))
			) {
				throw new Error("Invalid preferences file; preserved without overwriting");
			}
			this.data = {
				currentProjectId: value.currentProjectId,
				providers: value.providers,
				windows: value.windows ?? {},
				...(value.serverUrl !== undefined ? { serverUrl: value.serverUrl } : {}),
			};
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
			missing = true;
		}
		this.writable = true;
		if (missing) await this.save();
	}

	get currentProjectId(): string | undefined { return this.data.currentProjectId; }
	get serverUrl(): string | undefined { return this.data.serverUrl; }
	provider(actionId: string): string | undefined { return Object.hasOwn(this.data.providers, actionId) ? this.data.providers[actionId] : undefined; }
	window(actionId: string): string | undefined { return Object.hasOwn(this.data.windows, actionId) ? this.data.windows[actionId] : undefined; }

	selectProject(id: string): Promise<void> {
		if (!this.writable) return Promise.reject(new Error("Preferences were not loaded; original file preserved"));
		if (this.data.currentProjectId === id) return this.pending;
		this.data.currentProjectId = id;
		return this.save();
	}

	selectProvider(actionId: string, provider: string): Promise<void> {
		if (!this.writable) return Promise.reject(new Error("Preferences were not loaded; original file preserved"));
		if (this.provider(actionId) === provider) return this.pending;
		this.data.providers[actionId] = provider;
		return this.save();
	}

	selectWindow(actionId: string, windowId: string): Promise<void> {
		if (!this.writable) return Promise.reject(new Error("Preferences were not loaded; original file preserved"));
		if (this.window(actionId) === windowId) return this.pending;
		this.data.windows[actionId] = windowId;
		return this.save();
	}

	private save(): Promise<void> {
		if (!this.writable) return Promise.reject(new Error("Preferences were not loaded; original file preserved"));
		const content = JSON.stringify({ version: 1, ...this.data }, null, 2);
		const write = async () => {
			await mkdir(path.dirname(this.file), { recursive: true });
			const temporary = `${this.file}.${randomUUID()}.tmp`;
			try {
				await writeFile(temporary, content, { mode: 0o600 });
				await rename(temporary, this.file);
			} finally {
				await rm(temporary, { force: true });
			}
		};
		this.pending = this.pending.then(write, write);
		return this.pending;
	}
}

function isValidHttpUrl(value: unknown): value is string {
	if (typeof value !== "string") return false;
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}
