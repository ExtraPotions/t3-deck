import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";

// Everything that depends on T3 Code's server protocol lives in this file.
// T3 Code Nightly changes often: if the handshake or a schema breaks, keys show "offline".

export type PendingRequest = { id: string; kind: string; createdAt: string; blocking?: boolean; userOnly?: boolean };

export type ThreadShell = {
	id: string;
	projectId: string;
	title: string;
	status: string;
	activityRunStatus: string | null;
	/** The run currently executing on this thread, if any. The Stop key interrupts it. */
	activeRunId?: string | null;
	pendingRuntimeRequest: PendingRequest | null;
	lineage: { relationshipToParent: string | null; parentThreadId?: string | null; rootThreadId?: string | null; sideChat?: boolean };
	archivedAt: string | null;
	deletedAt?: string | null;
	settledOverride: string | null;
	snoozedUntil: string | null;
	updatedAt: string;
};

export type ProjectShell = { id: string; title: string; workspaceRoot: string; archivedAt?: string | null };

export type UsageWindow = { id: string; kind: string; label: string; usedPercent: number; resetsAt?: string };

export type Provider = {
	instanceId: string;
	driver: string;
	displayName?: string;
	enabled: boolean;
	auth: { status: string; type?: string; label?: string };
	usageLimits?: { windows: UsageWindow[]; unavailable?: { reason: string } };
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
const T3_CLI = path.join(os.homedir(), ".t3", "bin", "t3.cmd");

export class T3Client extends EventEmitter {
	state: ConnectionState = "connecting";
	lastError = "";
	readonly threads = new Map<string, ThreadShell>();
	readonly projects = new Map<string, ProjectShell>();
	readonly providers = new Map<string, Provider>();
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
	private retryDelay = 2000;
	private changeTimer: NodeJS.Timeout | undefined;
	private reissued = false;
	private projectNavigation: Promise<void> = Promise.resolve();

	constructor(
		private readonly baseUrl: string,
		private readonly tokens: TokenStore,
		private readonly log: (msg: string) => void,
	) {
		super();
	}

	start(): void {
		void this.connect();
	}

	/** Sends one orchestration command and resolves when the server accepts it. */
	dispatch(command: Record<string, unknown>): Promise<unknown> {
		return this.call("orchestration.dispatchCommand", { commandId: randomUUID(), ...command });
	}

	/** Uses the installed CLI's desktop activation channel, in key-press order. */
	openProject(projectId: string): Promise<void> {
		const workspaceRoot = this.projects.get(projectId)?.workspaceRoot;
		if (!workspaceRoot || !/^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(workspaceRoot)) return Promise.reject(new Error("Project has no local Windows workspace"));
		const install = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "Programs", "t3code");
		// Run the packaged CLI directly so cmd.exe cannot interpret characters in workspace paths.
		const open = () => new Promise<void>((resolve, reject) => {
			execFile(path.join(install, "T3 Code (Nightly).exe"), [path.join(install, "resources", "server.asar", "apps", "server", "dist", "bin.mjs"), "app", workspaceRoot], {
				windowsHide: true,
				timeout: 20_000,
				env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", T3CODE_DESKTOP_CLI_LAUNCHER: "1" },
			}, (err) => {
				if (err) reject(new Error("T3 Code could not open the selected project"));
				else resolve();
			});
		});
		this.projectNavigation = this.projectNavigation.then(open, open);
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
		this.setState("connecting");
		try {
			const ticket = await this.getTicket();
			const url = new URL("/ws", this.baseUrl.replace(/^http/, "ws"));
			url.searchParams.set("wsTicket", ticket);
			url.searchParams.set("orchestrationProtocol", ORCHESTRATION_PROTOCOL);
			url.searchParams.set("clientSurface", "cli");
			this.open(url.toString());
		} catch (e) {
			this.fail(e instanceof Error ? e.message : String(e));
		}
	}

	private async getTicket(): Promise<string> {
		let token = await this.tokens.load();
		if (!token) token = await this.issueToken();
		let res = await this.requestTicket(token);
		if (res.status === 401 || res.status === 403) {
			// One fresh token per plugin run; after that stay offline rather than minting sessions in a loop.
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
		const res = await fetch(new URL("/api/auth/websocket-ticket/rpc", this.baseUrl), { method: "POST", headers });
		if (res.status !== 404) return res;
		return fetch(new URL("/api/auth/websocket-ticket", this.baseUrl), { method: "POST", headers });
	}

	/** Asks the local T3 CLI for a bearer session limited to reading and operating threads. */
	private issueToken(): Promise<string> {
		const args = ["/d", "/c", T3_CLI, "auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate", "--ttl", "90d", "--label", "Stream Deck (T3 Deck)", "--token-only"];
		return new Promise((resolve, reject) => {
			execFile("cmd.exe", args, { windowsHide: true, timeout: 60_000 }, async (err, stdout) => {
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
			this.shellId = this.openStream("orchestration.subscribeShell", { omitIdleSubagents: true, omitOlderSettled: true });
			this.configId = this.openStream("subscribeServerConfig", {});
			clearInterval(this.pingTimer);
			this.pingTimer = setInterval(() => this.send({ _tag: "Ping" }), 25_000);
		};
		ws.onmessage = (event) => {
			if (typeof event.data !== "string") return;
			try {
				this.handle(JSON.parse(event.data));
			} catch (e) {
				this.log(`bad message from T3: ${e instanceof Error ? e.message : e}`);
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
			case "Chunk": {
				const items: any[] = msg.values ?? [];
				if (msg.requestId === this.shellId) items.forEach((i) => this.applyShell(i));
				else if (msg.requestId === this.configId) items.forEach((i) => this.applyConfig(i));
				else if (msg.requestId === this.threadStreamId) items.forEach((i) => this.applyThread(i));
				this.send({ _tag: "Ack", requestId: msg.requestId });
				return;
			}
			case "Exit": {
				if (msg.requestId === this.shellId || msg.requestId === this.configId) return this.fail("a T3 stream ended");
				if (msg.requestId === this.threadStreamId) {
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
				this.log(`T3 defect: ${JSON.stringify(msg).slice(0, 300)}`);
				return;
		}
	}

	private applyShell(item: any): void {
		switch (item.kind) {
			case "snapshot": {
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
		const list: Provider[] | undefined = item.type === "snapshot" ? item.config?.providers : item.type === "providerStatuses" || item.type === "providerStatusDeltas" ? item.payload?.providers : undefined;
		if (!list) return;
		this.providerOrder = list.map((p) => p.instanceId);
		for (const p of list) this.providers.set(p.instanceId, { ...this.providers.get(p.instanceId), ...p });
		this.emitChange();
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
		clearInterval(this.pingTimer);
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
		this.threadStreamId = "";
		this.snapshotSequence = undefined;
		this.log(`T3 offline: ${reason}; retrying in ${this.retryDelay / 1000}s`);
		this.setState("offline", reason);
		setTimeout(() => void this.connect(), this.retryDelay);
		this.retryDelay = Math.min(this.retryDelay * 2, 30_000);
	}
}

function describeFailure(exit: any): string {
	const text = JSON.stringify(exit?.cause ?? exit ?? {});
	const m = text.match(/"message":"([^"]{1,200})"/);
	return m ? m[1] : text.slice(0, 200);
}
