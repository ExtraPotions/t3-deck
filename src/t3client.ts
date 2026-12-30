import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Everything that depends on T3 Code's server protocol lives in this file.
// T3 Code Nightly changes often: if the handshake or a schema breaks, keys show "offline".

export type PendingRequest = { id: string; kind: string; createdAt: string; blocking?: boolean; userOnly?: boolean };

export type RuntimeMode = "approval-required" | "auto-accept-edits" | "auto" | "full-access";
export type InteractionMode = "default" | "plan";

export type ThreadShell = {
	id: string;
	projectId: string;
	title: string;
	status: string;
	activityRunStatus: string | null;
	/** The run currently executing on this thread, if any. The Stop key interrupts it. */
	activeRunId?: string | null;
	pendingRuntimeRequest: PendingRequest | null;
	runtimeMode?: RuntimeMode;
	interactionMode?: InteractionMode;
	providerInstanceId?: string;
	modelSelection?: { instanceId?: string; model?: string };
	pinnedAt?: string | null;
	lineage: { relationshipToParent: string | null; parentThreadId?: string | null; rootThreadId?: string | null; sideChat?: boolean };
	archivedAt: string | null;
	deletedAt?: string | null;
	settledOverride: string | null;
	snoozedUntil: string | null;
	updatedAt: string;
};

export type ProjectShell = { id: string; title: string; workspaceRoot: string; archivedAt?: string | null };

export type UsageWindow = {
	id: string;
	kind: string;
	label: string;
	usedPercent: number;
	resetsAt?: string;
	modelIds?: string[];
	providerIds?: string[];
	windowDurationMins?: number;
};

export type Provider = {
	instanceId: string;
	driver: string;
	displayName?: string;
	iconUrl?: string;
	enabled: boolean;
	auth: { status: string; type?: string; label?: string; email?: string; workspaceId?: string };
	usageLimits?: { windows: UsageWindow[]; unavailable?: { reason: string }; checkedAt?: string };
};

export type PlanStep = { id: string; text: string; status: "pending" | "running" | "completed" };
export type Plan = { id: string; kind: string; status: string; steps?: PlanStep[] };

export type Question = {
	id: string;
	header: string;
	question: string;
	options: { label: string; description: string }[];
	multiSelect?: boolean;
};

export type ConnectionState = "connecting" | "online" | "offline";

type TokenStore = { load(): Promise<string | undefined>; save(token: string): Promise<void> };
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

const ORCHESTRATION_PROTOCOL = "2";
const T3_CLI = process.env.T3_CLI || path.join(os.homedir(), ".t3", "bin", process.platform === "win32" ? "t3.cmd" : "t3");
const DEFAULT_SERVER_URL = "http://127.0.0.1:3773";

/** https anywhere, plain http only to this computer: the token and thread data must never cross a network unencrypted. */
export function isSafeServerUrl(value: string): boolean {
	try {
		const url = new URL(value);
		if (url.protocol === "https:") return true;
		return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(url.hostname));
	} catch {
		return false;
	}
}

/** Resolves T3 Code's HTTP origin: explicit override, saved preference (each only if safe), live server-runtime.json port, or 3773. */
export function discoverServerUrl(options?: { envUrl?: string; preferredUrl?: string; runtimeFile?: string; warn?: (message: string) => void }): string {
	const overrides: [string, string | undefined][] = [
		["T3DECK_URL", options?.envUrl ?? process.env.T3DECK_URL],
		["serverUrl", options?.preferredUrl],
	];
	for (const [source, value] of overrides) {
		const url = value?.trim();
		if (!url) continue;
		if (isSafeServerUrl(url)) return url;
		options?.warn?.(`${source} ignored: use https, or plain http only to this computer`);
	}
	const runtimeFile = options?.runtimeFile ?? path.join(process.env.T3CODE_HOME || path.join(os.homedir(), ".t3"), "userdata", "server-runtime.json");
	try {
		const raw = JSON.parse(fs.readFileSync(runtimeFile, "utf8")) as { port?: unknown };
		if (typeof raw?.port === "number" && Number.isInteger(raw.port) && raw.port > 0 && raw.port <= 65535) {
			return `http://127.0.0.1:${raw.port}`;
		}
	} catch {
		/* server-runtime.json absent or unreadable: fall back to default */
	}
	return DEFAULT_SERVER_URL;
}

export class T3Client extends EventEmitter {
	state: ConnectionState = "connecting";
	lastError = "";
	readonly threads = new Map<string, ThreadShell>();
	readonly projects = new Map<string, ProjectShell>();
	readonly providers = new Map<string, Provider>();
	readonly usageSources = new Map<string, Provider>();
	providerOrder: string[] = [];
	/** Todo plans of the one thread the deck is following. */
	followedThreadId: string | undefined;
	readonly followedPlans = new Map<string, Plan>();

	private ws: WebSocket | undefined;
	private nextId = 1;
	private shellId = "";
	private configId = "";
	private threadStreamId = "";
	private snapshotSequence: number | undefined;
	private pending = new Map<string, Pending>();
	private pingTimer: NodeJS.Timeout | undefined;
	private retryTimer: NodeJS.Timeout | undefined;
	private retryDelay = 2000;
	private lastActivityAt = 0;
	private disposed = false;
	private changeTimer: NodeJS.Timeout | undefined;
	private reissued = false;
	private projectNavigation: Promise<void> = Promise.resolve();
	private cachedProcess: { pid: number; path: string } | undefined;
	private environmentId: string | undefined;

	constructor(
		private readonly baseUrl: string,
		private readonly tokens: TokenStore,
		private readonly log: (msg: string) => void,
	) {
		super();
	}

	start(): void {
		this.disposed = false;
		void this.connect();
	}

	stop(): void {
		this.disposed = true;
		clearInterval(this.pingTimer);
		this.pingTimer = undefined;
		clearTimeout(this.retryTimer);
		this.retryTimer = undefined;
		clearTimeout(this.changeTimer);
		this.changeTimer = undefined;
		for (const [, p] of this.pending) {
			clearTimeout(p.timer);
			p.reject(new Error("T3 Code client stopped"));
		}
		this.pending.clear();
		const ws = this.ws;
		this.ws = undefined;
		try {
			ws?.close();
		} catch {
			/* already closed */
		}
	}

	/** Sends one orchestration command and resolves when the server accepts it. */
	dispatch(command: Record<string, unknown>): Promise<unknown> {
		return this.call("orchestration.dispatchCommand", { commandId: randomUUID(), ...command });
	}

	/** Asks T3 Code to probe live usage quotas for one provider instance (or all when omitted). */
	async refreshProvider(instanceId?: string): Promise<void> {
		const isHub = !!instanceId && this.usageSources.has(instanceId);
		const res = (await this.call("server.refreshProviders", instanceId && !isHub ? { instanceId } : {}, 25_000)) as { providers?: Provider[] } | null;
		if (Array.isArray(res?.providers) && res.providers.length > 0) {
			if (instanceId && !isHub) this.mergeProviders(res.providers);
			else this.replaceProviders(res.providers);
			this.emitChange();
		}
	}

	/** Escalates an unresponsive turn to T3 Code's force-stop endpoint. */
	forceStopThread(threadId: string, runId?: string): Promise<unknown> {
		return this.call("orchestration.forceStopThread", runId ? { threadId, runId } : { threadId });
	}

	/** Switches a thread between Default and Plan interaction modes. */
	setInteractionMode(threadId: string, interactionMode: InteractionMode): Promise<unknown> {
		return this.dispatch({ type: "thread.interaction-mode.set", threadId, interactionMode });
	}

	/** Switches a thread's runtime permission mode. */
	setRuntimeMode(threadId: string, runtimeMode: RuntimeMode): Promise<unknown> {
		return this.dispatch({ type: "thread.runtime-mode.set", threadId, runtimeMode });
	}

	/** Marks a thread settled or reopens it. */
	settleThread(threadId: string, settled: boolean): Promise<unknown> {
		return settled ? this.dispatch({ type: "thread.settle", threadId }) : this.dispatch({ type: "thread.unsettle", threadId, reason: "user" });
	}

	/** Snoozes a thread for `minutes` (or unsnoozes when `minutes <= 0`). */
	snoozeThread(threadId: string, minutes: number): Promise<unknown> {
		if (minutes <= 0) return this.dispatch({ type: "thread.unsnooze", threadId, reason: "user" });
		const snoozedUntil = new Date(Date.now() + minutes * 60_000).toISOString();
		return this.dispatch({ type: "thread.snooze", threadId, snoozedUntil });
	}

	/** Desktop thread links navigate existing threads; `t3 app` creates a draft instead. */
	openThread(threadId: string): Promise<void> {
		const thread = this.threads.get(threadId);
		if (!thread || thread.archivedAt || thread.deletedAt) return Promise.reject(new Error("No open thread to navigate to"));
		if (!this.environmentId) return Promise.reject(new Error("T3 environment is not loaded"));
		const link = `t3code://threads/${encodeURIComponent(this.environmentId)}/${encodeURIComponent(threadId)}`;
		return this.launchDesktop([link], "T3 Code could not open the selected thread");
	}

	/** Reveals the running T3 Code desktop window via Electron's second-instance handoff. */
	focusApp(): Promise<void> {
		return this.launchDesktop([], "Could not focus T3 Code");
	}

	private async discoverDesktopExe(): Promise<string> {
		if (this.cachedProcess) {
			try {
				process.kill(this.cachedProcess.pid, 0);
				return this.cachedProcess.path;
			} catch {
				this.cachedProcess = undefined;
			}
		}
		const psCmd =
			"$all = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'T3 Code*' -and $_.Path }); " +
			"$p = $all | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; " +
			"if (-not $p) { $p = $all | Select-Object -First 1 }; " +
			'if ($p) { "$($p.Id)`t$($p.Path)" }';
		return new Promise<string>((resolve, reject) => {
			execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psCmd], { windowsHide: true, timeout: 10_000 }, (err, stdout) => {
				const line = stdout.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
				if (err || !line) return reject(new Error("No running T3 desktop window found"));
				const tab = line.indexOf("\t");
				if (tab !== -1) {
					const pid = Number.parseInt(line.slice(0, tab), 10);
					const exePath = line.slice(tab + 1).trim();
					if (!exePath) return reject(new Error("No running T3 desktop window found"));
					if (Number.isInteger(pid) && pid > 0) this.cachedProcess = { pid, path: exePath };
					resolve(exePath);
				} else {
					resolve(line);
				}
			});
		});
	}

	private launchDesktop(args: string[], errorMessage: string): Promise<void> {
		const env = { ...process.env };
		delete env.ELECTRON_RUN_AS_NODE;
		delete env.T3CODE_DESKTOP_CLI_LAUNCHER;
		const run = async () => {
			if (process.platform === "darwin") {
				const openArgs = args.length > 0 ? args : ["-a", "T3 Code"];
				return new Promise<void>((resolve, reject) => {
					execFile("open", openArgs, { timeout: 20_000, env }, (err) => {
						if (err) reject(new Error(errorMessage));
						else resolve();
					});
				});
			}
			const executable = await this.discoverDesktopExe();
			return new Promise<void>((resolve, reject) => {
				execFile(
					executable,
					args,
					{
						windowsHide: true,
						timeout: 20_000,
						env,
					},
					(err) => {
						// T3's secondary instance forwards argv, then interrupts its Effect runtime (exit 130).
						if (err && err.code !== 130) {
							this.cachedProcess = undefined;
							reject(new Error(errorMessage));
						} else {
							resolve();
						}
					},
				);
			});
		};
		this.projectNavigation = this.projectNavigation.then(run, run);
		return this.projectNavigation;
	}

	/** Reads a question card's questions and options. */
	async getQuestions(threadId: string, requestId: string): Promise<Question[]> {
		const itemId = `turn-item:runtime-request:${encodeURIComponent(requestId)}`;
		const res = (await this.call("orchestration.getTurnItem", { threadId, itemId })) as { item?: { questions?: Question[] } | null };
		return res?.item?.questions ?? [];
	}

	/** Follows one thread's todo plans; pass undefined to stop. */
	follow(threadId: string | undefined): void {
		if (threadId === this.followedThreadId) return;
		if (this.threadStreamId) this.send({ _tag: "Interrupt", requestId: this.threadStreamId, interruptors: [] });
		this.threadStreamId = "";
		this.followedThreadId = threadId;
		this.followedPlans.clear();
		this.emitChange();
		if (threadId && this.state === "online") this.openThreadStream(threadId);
	}

	private call(tag: string, payload: unknown, timeoutMs = 10_000): Promise<unknown> {
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.state !== "online") return Promise.reject(new Error("T3 Code is not connected"));
		const id = String(this.nextId++);
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error("T3 Code did not answer in time"));
			}, timeoutMs);
			this.pending.set(id, { resolve, reject, timer });
			this.send({ _tag: "Request", id, tag, payload, headers: [] });
		});
	}

	private openStream(tag: string, payload: unknown): string {
		const id = String(this.nextId++);
		this.send({ _tag: "Request", id, tag, payload, headers: [] });
		return id;
	}

	private openThreadStream(threadId: string): void {
		this.threadStreamId = this.openStream("orchestration.subscribeThread", { threadId, acceptBoundedSnapshot: true });
	}

	private send(msg: unknown): void {
		if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
	}

	private setState(state: ConnectionState, error = ""): void {
		this.state = state;
		this.lastError = error;
		this.emitChange();
	}

	private emitChange(): void {
		clearTimeout(this.changeTimer);
		this.changeTimer = setTimeout(() => this.emit("change"), 80);
	}

	private async connect(): Promise<void> {
		clearTimeout(this.retryTimer);
		this.retryTimer = undefined;
		if (this.disposed) return;
		this.setState("connecting");
		try {
			const ticket = await this.getTicket();
			if (this.disposed) return;
			const url = new URL("/ws", this.baseUrl.replace(/^http/, "ws"));
			url.searchParams.set("wsTicket", ticket);
			url.searchParams.set("orchestrationProtocol", ORCHESTRATION_PROTOCOL);
			url.searchParams.set("clientSurface", "cli");
			this.open(url.toString());
		} catch (e) {
			if (!this.disposed) this.fail(e instanceof Error ? e.message : String(e));
		}
	}

	private async getTicket(): Promise<string> {
		let token = await this.tokens.load();
		if (!token) token = await this.issueToken();
		let res = await this.requestTicket(token);
		if (res.status === 401 || res.status === 403) {
			// One fresh token per connection cycle; after that stay offline rather than minting sessions in a loop.
			if (this.reissued) throw new Error(`T3 rejected the plugin's token again (${res.status}); restart the plugin to retry`);
			this.reissued = true;
			this.log("T3 token was rejected; issuing a new one");
			token = await this.issueToken();
			res = await this.requestTicket(token);
		}
		if (!res.ok) throw new Error(`ticket request failed (${res.status})`);
		const body = (await res.json()) as { ticket?: string };
		if (!body.ticket) throw new Error("ticket response had no ticket");
		return body.ticket;
	}

	private async requestTicket(token: string): Promise<Response> {
		const headers = { authorization: `Bearer ${token}` };
		const res = await fetch(new URL("/api/auth/websocket-ticket/rpc", this.baseUrl), { method: "POST", headers, signal: AbortSignal.timeout(10_000) });
		if (res.status !== 404) return res;
		return fetch(new URL("/api/auth/websocket-ticket", this.baseUrl), { method: "POST", headers, signal: AbortSignal.timeout(10_000) });
	}

	/** Asks the local T3 CLI for a bearer session limited to reading and operating threads. */
	private issueToken(): Promise<string> {
		const cliArgs = ["auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--ttl", "30d", "--label", "Stream Deck (T3 Deck)", "--token-only"];
		const cmd = process.platform === "win32" ? "cmd.exe" : T3_CLI;
		const args = process.platform === "win32" ? ["/d", "/c", T3_CLI, ...cliArgs] : cliArgs;
		return new Promise((resolve, reject) => {
			execFile(cmd, args, { windowsHide: true, timeout: 60_000 }, async (err, stdout) => {
				const token = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
				if (err || !token) return reject(new Error("could not issue a T3 token with the t3 CLI"));
				try {
					await this.tokens.save(token);
					resolve(token);
				} catch {
					reject(new Error("could not save the T3 token"));
				}
			});
		});
	}

	private open(url: string): void {
		const ws = new WebSocket(url);
		this.ws = ws;
		ws.onopen = () => {
			if (this.ws !== ws || this.disposed) return;
			this.lastActivityAt = Date.now();
			this.shellId = this.openStream("orchestration.subscribeShell", { omitIdleSubagents: true, omitOlderSettled: true });
			this.configId = this.openStream("subscribeServerConfig", {});
			clearInterval(this.pingTimer);
			this.pingTimer = setInterval(() => {
				if (this.ws !== ws) return;
				if (Date.now() - this.lastActivityAt > 60_000) {
					this.fail("connection timed out");
					return;
				}
				this.send({ _tag: "Ping" });
			}, 25_000);
		};
		ws.onmessage = (event) => {
			if (this.ws !== ws) return;
			this.lastActivityAt = Date.now();
			if (typeof event.data !== "string") return;
			try {
				this.handle(JSON.parse(event.data));
			} catch (e) {
				// Kind only: the error text can quote the message, and with it thread content.
				this.log(`bad message from T3 (${e instanceof Error ? e.name : typeof e})`);
			}
		};
		ws.onclose = () => {
			if (this.ws === ws) this.fail("connection closed");
		};
		ws.onerror = () => {
			/* onclose follows */
		};
	}

	private handle(msg: any): void {
		switch (msg._tag) {
			case "Pong":
				return;
			case "Chunk": {
				const items: any[] = msg.values ?? [];
				if (msg.requestId === this.shellId) items.forEach((i) => this.applyShell(i));
				else if (msg.requestId === this.configId) items.forEach((i) => this.applyConfig(i));
				else if (msg.requestId === this.threadStreamId) items.forEach((i) => this.applyThread(i));
				this.send({ _tag: "Ack", requestId: msg.requestId });
				return;
			}
			case "Exit": {
				if ((this.shellId && msg.requestId === this.shellId) || (this.configId && msg.requestId === this.configId)) return this.fail("a T3 stream ended");
				if (this.threadStreamId && msg.requestId === this.threadStreamId) {
					this.threadStreamId = "";
					return;
				}
				const p = this.pending.get(msg.requestId);
				if (!p) return;
				this.pending.delete(msg.requestId);
				clearTimeout(p.timer);
				if (msg.exit?._tag === "Success") p.resolve(msg.exit.value);
				else p.reject(new Error(describeFailure(msg.exit)));
				return;
			}
			case "Defect":
				this.log(`T3 defect (${JSON.stringify(msg).length} chars)`);
				return;
		}
	}

	private applyShell(item: any): void {
		switch (item.kind) {
			case "snapshot": {
				// Repository enrichment snapshots carry only changed projects, never authoritative threads.
				if (item.resolvedRepositoryIdentityRoots !== undefined) {
					for (const p of item.snapshot?.projects ?? []) this.projects.set(p.id, p);
					this.emitChange();
					return;
				}
				// Items that share a sequence number are pages of one snapshot: merge them.
				if (item.snapshot?.snapshotSequence !== this.snapshotSequence) {
					this.threads.clear();
					this.projects.clear();
				}
				this.snapshotSequence = item.snapshot?.snapshotSequence;
				for (const t of item.snapshot?.threads ?? []) this.threads.set(t.id, t);
				for (const p of item.snapshot?.projects ?? []) this.projects.set(p.id, p);
				this.retryDelay = 2000;
				if (this.state !== "online") {
					this.reissued = false;
					this.log(`T3 online: ${this.threads.size} threads in first snapshot page`);
					this.setState("online");
					if (this.followedThreadId) this.openThreadStream(this.followedThreadId);
				} else this.emitChange();
				return;
			}
			case "thread.updated":
				if (item.location === "active") this.threads.set(item.thread.id, item.thread);
				else this.threads.delete(item.thread.id);
				break;
			case "thread.removed":
				this.threads.delete(item.threadId);
				break;
			case "project.updated":
				this.projects.set(item.project.id, item.project);
				break;
			case "project.removed":
				this.projects.delete(item.projectId);
				break;
			case "snapshot-required":
				this.ws?.close();
				return;
			default:
				return;
		}
		this.emitChange();
	}

	private applyConfig(item: any): void {
		if (item.type === "snapshot") {
			this.environmentId = item.config?.environment?.environmentId;
			if (Array.isArray(item.config?.usageLimitSources)) this.replaceUsageSources(item.config.usageLimitSources);
			const list: Provider[] | undefined = item.config?.providers;
			if (!Array.isArray(list)) return;
			this.replaceProviders(list);
			this.emitChange();
			return;
		}
		if (item.type === "usageLimitSourcesUpdated") {
			const sources = item.payload?.usageLimitSources ?? item.payload?.sources;
			if (Array.isArray(sources)) {
				this.replaceUsageSources(sources);
				this.emitChange();
			}
			return;
		}
		if (item.type === "providerStatuses") {
			const list: Provider[] | undefined = item.payload?.providers;
			if (!Array.isArray(list)) return;
			this.replaceProviders(list);
			this.emitChange();
			return;
		}
		if (item.type === "providerStatusDeltas") {
			const list: Provider[] | undefined = item.payload?.providers;
			if (!Array.isArray(list) || list.length === 0) return;
			this.mergeProviders(list);
			this.emitChange();
		}
	}

	private replaceUsageSources(sources: any[]): void {
		this.usageSources.clear();
		for (const source of sources) {
			if (!source || typeof source.id !== "string") continue;
			const accounts: any[] = Array.isArray(source.accounts) ? source.accounts : [];
			for (const acc of accounts) {
				if (!acc || typeof acc.id !== "string") continue;
				const instanceId = `hub:${source.id}:${acc.id}`;
				const labelParts = [source.label, acc.label || acc.email || acc.id].filter((v) => typeof v === "string" && v.trim());
				this.usageSources.set(instanceId, {
					instanceId,
					driver: typeof acc.driver === "string" ? acc.driver : "hub",
					displayName: labelParts.join(" · ") || instanceId,
					enabled: true,
					auth: { status: "authenticated", type: acc.plan, label: source.label, email: acc.email },
					usageLimits: acc.usageLimits,
				});
			}
		}
	}

	private mergeProviders(list: Provider[]): void {
		const known = new Set(this.providerOrder);
		for (const p of list) {
			if (!known.has(p.instanceId)) {
				known.add(p.instanceId);
				this.providerOrder.push(p.instanceId);
			}
			this.providers.set(p.instanceId, { ...this.providers.get(p.instanceId), ...p });
		}
	}

	private replaceProviders(list: Provider[]): void {
		this.providerOrder = list.map((p) => p.instanceId);
		const next = new Map<string, Provider>();
		for (const p of list) next.set(p.instanceId, { ...this.providers.get(p.instanceId), ...p });
		this.providers.clear();
		for (const [id, p] of next) this.providers.set(id, p);
	}

	private applyThread(item: any): void {
		if (item.kind === "snapshot") {
			this.followedPlans.clear();
			for (const p of item.projection?.plans ?? []) this.followedPlans.set(p.id, p);
		} else if (item.kind === "event" && item.event?.type === "plan.updated") {
			this.followedPlans.set(item.event.payload.id, item.event.payload);
		} else return;
		this.emitChange();
	}

	private fail(reason: string): void {
		this.environmentId = undefined;
		clearInterval(this.pingTimer);
		this.pingTimer = undefined;
		clearTimeout(this.retryTimer);
		this.retryTimer = undefined;
		this.shellId = "";
		this.configId = "";
		this.threadStreamId = "";
		const ws = this.ws;
		this.ws = undefined;
		try {
			ws?.close();
		} catch {
			/* already closed */
		}
		for (const [, p] of this.pending) {
			clearTimeout(p.timer);
			p.reject(new Error("T3 Code connection dropped"));
		}
		this.pending.clear();
		this.threads.clear();
		this.projects.clear();
		this.followedPlans.clear();
		this.snapshotSequence = undefined;
		this.log(`T3 offline: ${reason}; retrying in ${this.retryDelay / 1000}s`);
		this.setState("offline", reason);
		if (!this.disposed) {
			this.retryTimer = setTimeout(() => void this.connect(), this.retryDelay);
			this.retryDelay = Math.min(this.retryDelay * 2, 30_000);
		}
	}
}

const CAUSE_TAGS = new Set(["Success", "Failure", "Fail", "Die", "Interrupt", "Sequential", "Parallel", "Empty"]);

/** Names only the kind of failure: T3 Code's message text can quote thread content, and callers log it. */
function describeFailure(exit: any): string {
	const tags = JSON.stringify(exit ?? {}).match(/"_tag":"[A-Za-z0-9]+"/g) ?? [];
	const kind = tags.map((t) => t.slice(8, -1)).find((t) => !CAUSE_TAGS.has(t));
	return `T3 Code refused the request (${kind ?? "no reason given"})`;
}
