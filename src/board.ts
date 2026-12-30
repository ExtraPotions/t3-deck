import type { PendingRequest, Plan, PlanStep, ProjectShell, Provider, Question, T3Client, ThreadShell } from "./t3client";
import type { Preferences } from "./preferences";

export type Phase = "approval" | "input" | "working" | "done" | "error" | "stopped" | "idle";

/** Request kinds the Approve and Deny keys may answer. Questions and sign-ins stay elsewhere. */
const APPROVAL_KINDS = new Set(["command", "file-read", "file-change", "permission"]);
const INPUT_KINDS = new Set(["user_input", "mcp-elicitation"]);
const QUESTION_RETRY_MS = 5_000;

export type ProjectInfo = { project: ProjectShell; threads: ThreadShell[]; needsYou: boolean; lastActive: number };
export type Waiting = { thread: ThreadShell; request: PendingRequest };
export type Todo = { done: number; total: number; current?: string } | undefined;

type QuestionEntry = { state: "loading" } | { state: "ready"; list: Question[] } | { state: "error"; failedAt: number };
type FrameCache = {
	projects?: ProjectInfo[];
	current?: ProjectInfo;
	hasCurrent?: boolean;
	othersNeedingYou?: number;
	childWaiting?: Map<string, Phase>;
};

export class Board {
	private currentProjectId: string | undefined;
	private unlistedLogged: string | undefined;
	debug?: (m: string) => void;
	private questions = new Map<string, QuestionEntry>();
	private frame: FrameCache | undefined;
	private keepVisible = new Map<string, number>();

	constructor(
		private readonly client: T3Client,
		private readonly changed: () => void,
		private readonly preferences?: Preferences,
	) {
		this.currentProjectId = preferences?.currentProjectId;
	}

	get online(): boolean {
		return this.client.state === "online";
	}

	/** Keeps a just-settled or just-snoozed thread on the deck for `ms`, so the same key can undo it. */
	keepVisibleFor(threadId: string, ms: number): void {
		this.keepVisible.set(threadId, Date.now() + ms);
		const timer = setTimeout(() => {
			if ((this.keepVisible.get(threadId) ?? 0) <= Date.now()) this.keepVisible.delete(threadId);
			this.changed();
		}, ms + 50);
		timer.unref?.();
	}

	/** Caches repeated reads within a single render pass so every key sees one snapshot. */
	beginFrame(): void {
		this.pruneQuestions();
		this.frame = {};
	}

	endFrame(): void {
		this.frame = undefined;
	}

	/** Drops cached questions whose requests are no longer pending on any thread. */
	pruneQuestions(): void {
		if (this.questions.size === 0) return;
		const live = new Set<string>();
		for (const t of this.client.threads.values()) {
			if (t.pendingRuntimeRequest?.id) live.add(t.pendingRuntimeRequest.id);
		}
		for (const id of this.questions.keys()) {
			if (!live.has(id)) this.questions.delete(id);
		}
	}

	/** Projects with at least one open top-level thread, in a stable (alphabetical) order. */
	projects(): ProjectInfo[] {
		if (this.frame?.projects) return this.frame.projects;
		const now = Date.now();
		const all = [...this.client.threads.values()].filter((t) => !t.archivedAt && !t.deletedAt);
		const byProject = new Map<string, ProjectInfo>();
		for (const t of all) {
			if (!isListed(t) || (isHidden(t, now) && !((this.keepVisible.get(t.id) ?? 0) > now))) continue;
			const project = this.client.projects.get(t.projectId);
			if (!project || project.archivedAt) continue;
			const info = byProject.get(t.projectId) ?? { project, threads: [], needsYou: false, lastActive: 0 };
			info.threads.push(t);
			info.lastActive = Math.max(info.lastActive, Date.parse(t.updatedAt) || 0);
			byProject.set(t.projectId, info);
		}
		for (const t of all) {
			const info = byProject.get(t.projectId);
			if (info && waitingKind(t.pendingRuntimeRequest)) info.needsYou = true;
		}
		const result = [...byProject.values()].sort((a, b) => a.project.title.localeCompare(b.project.title));
		if (this.frame) this.frame.projects = result;
		return result;
	}

	current(): ProjectInfo | undefined {
		if (this.frame?.hasCurrent) return this.frame.current;
		const list = this.projects();
		const cur = list.find((p) => p.project.id === this.currentProjectId);
		if (cur) {
			this.unlistedLogged = undefined;
			if (this.frame) {
				this.frame.current = cur;
				this.frame.hasCurrent = true;
			}
			return cur;
		}
		// The chosen project can drop out for a moment (a re-snapshot clears threads page by page) or stay hidden.
		// Show a fallback, but keep the chosen id so the project comes back when its threads do.
		const fallback = list.find((p) => p.needsYou) ?? [...list].sort((a, b) => b.lastActive - a.lastActive)[0];
		if (!this.currentProjectId && fallback) {
			this.currentProjectId = fallback.project.id;
			void this.preferences?.selectProject(fallback.project.id).catch(() => this.debug?.("Could not save initial project selection"));
		} else if (this.currentProjectId && this.unlistedLogged !== this.currentProjectId) {
			this.unlistedLogged = this.currentProjectId;
			this.debug?.(`current project not listed: ${this.currentProjectId.slice(0, 10)} among ${list.map((p) => p.project.id.slice(0, 10)).join(",")} (threads ${this.client.threads.size})`);
		}
		if (this.frame) {
			this.frame.current = fallback;
			this.frame.hasCurrent = true;
		}
		return fallback;
	}

	/** The project one step back in the cycle, i.e. where cyclePrevious() would go. */
	previousProject(): ProjectInfo | undefined {
		const list = this.projects();
		if (list.length === 0) return undefined;
		const shown = this.current()?.project.id;
		const i = list.findIndex((p) => p.project.id === shown);
		return list[(i - 1 + list.length) % list.length];
	}

	async cyclePrevious(): Promise<void> {
		const prev = this.previousProject();
		if (prev) await this.selectProject(prev.project.id);
	}

	async cycleProject(): Promise<void> {
		const next = this.nextProject();
		if (next) await this.selectProject(next.project.id);
	}

	nextProject(): ProjectInfo | undefined {
		const list = this.projects();
		if (list.length === 0) return undefined;
		// Step from the project on screen, not the stored id, which may be missing from the list.
		const shown = this.current()?.project.id;
		const i = list.findIndex((p) => p.project.id === shown);
		return list[(i + 1) % list.length];
	}

	/** How many other projects have something waiting on you. */
	othersNeedingYou(): number {
		if (this.frame?.othersNeedingYou !== undefined) return this.frame.othersNeedingYou;
		const cur = this.current();
		const count = this.projects().filter((p) => p.needsYou && p.project.id !== cur?.project.id).length;
		if (this.frame) this.frame.othersNeedingYou = count;
		return count;
	}

	/** The thread the progress bar follows: one that needs you, else one that is working, else the latest. */
	activeThread(projectId?: string): ThreadShell | undefined {
		const cur = projectId ? this.projects().find((p) => p.project.id === projectId) : this.current();
		if (!cur) return undefined;
		const rank = (t: ThreadShell) => {
			const p = this.phaseOf(t);
			return p === "approval" || p === "input" ? 0 : p === "working" ? 1 : 2;
		};
		return cur.threads
			.map((t) => ({ t, r: rank(t), u: Date.parse(t.updatedAt) || 0 }))
			.sort((a, b) => a.r - b.r || b.u - a.u)[0]?.t;
	}

	/** The chosen project's active thread; undefined while the deck shows a fallback project. Keys that change a thread use this. */
	chosenActiveThread(): ThreadShell | undefined {
		const cur = this.current();
		if (!cur || cur.project.id !== this.currentProjectId) return undefined;
		return this.activeThread();
	}

	/** Title of the chosen project, also while it is hidden, so grey thread keys can name the project they wait on. */
	chosenProjectTitle(): string | undefined {
		return this.currentProjectId ? this.client.projects.get(this.currentProjectId)?.title : undefined;
	}

	phaseOf(t: ThreadShell): Phase {
		const own = waitingKind(t.pendingRuntimeRequest);
		if (own) return own;
		const childKind = this.childWaitingPhase(t.id);
		if (childKind) return childKind;
		switch (t.activityRunStatus ?? t.status) {
			case "running":
			case "starting":
			case "preparing":
			case "queued":
			case "waiting":
				return "working";
			case "failed":
				return "error";
			case "interrupted":
			case "cancelled":
			case "rolled_back":
				return "stopped";
			case "completed":
				return "done";
			default:
				return "idle";
		}
	}

	private childWaitingPhase(threadId: string): Phase | undefined {
		if (this.frame) {
			if (!this.frame.childWaiting) {
				const map = new Map<string, Phase>();
				for (const c of this.client.threads.values()) {
					const k = waitingKind(c.pendingRuntimeRequest);
					if (!k) continue;
					if (c.lineage.rootThreadId && c.lineage.rootThreadId !== c.id && !map.has(c.lineage.rootThreadId)) {
						map.set(c.lineage.rootThreadId, k);
					}
					if (c.lineage.parentThreadId && c.lineage.parentThreadId !== c.id && !map.has(c.lineage.parentThreadId)) {
						map.set(c.lineage.parentThreadId, k);
					}
				}
				this.frame.childWaiting = map;
			}
			return this.frame.childWaiting.get(threadId);
		}
		for (const c of this.client.threads.values()) {
			if (c.id !== threadId && (c.lineage.rootThreadId === threadId || c.lineage.parentThreadId === threadId)) {
				const k = waitingKind(c.pendingRuntimeRequest);
				if (k) return k;
			}
		}
		return undefined;
	}

	/** Progress of the active thread's latest todo list. */
	todo(): Todo {
		const active = this.activeThread();
		if (!active || this.client.followedThreadId !== active.id) return undefined;
		const lists = [...this.client.followedPlans.values()].filter((p: Plan) => p.kind === "todo_list" && p.status !== "superseded" && p.steps?.length);
		const plan = lists[lists.length - 1];
		if (!plan?.steps) return undefined;
		const steps: PlanStep[] = plan.steps;
		const running = steps.find((s) => s.status === "running") ?? steps.find((s) => s.status === "pending");
		return { done: steps.filter((s) => s.status === "completed").length, total: steps.length, current: running?.text };
	}

	/** The oldest approval waiting in the current project. */
	approval(): Waiting | undefined {
		return this.oldestWaiting((r) => APPROVAL_KINDS.has(r.kind));
	}

	/** The oldest question waiting in the current project, with its questions once loaded. */
	question(): (Waiting & { questions: Question[] | "loading" | "error" }) | undefined {
		const w = this.oldestWaiting((r) => INPUT_KINDS.has(r.kind));
		if (!w) return undefined;
		if (w.request.kind === "mcp-elicitation") return { ...w, questions: [] };
		const entry = this.questions.get(w.request.id);
		if (entry?.state === "ready") return { ...w, questions: entry.list };
		if (entry?.state === "loading") return { ...w, questions: "loading" };
		if (entry?.state === "error" && (!this.online || Date.now() - entry.failedAt < QUESTION_RETRY_MS)) {
			return { ...w, questions: "error" };
		}
		this.questions.set(w.request.id, { state: "loading" });
		this.client
			.getQuestions(w.thread.id, w.request.id)
			.then((list) => this.questions.set(w.request.id, { state: "ready", list }))
			.catch(() => this.questions.set(w.request.id, { state: "error", failedAt: Date.now() }))
			.finally(this.changed);
		return { ...w, questions: "loading" };
	}

	/** Providers for the usage and plan keys: Claude, Codex, Cursor, Antigravity, then other agents and hub sources. */
	providers(): Provider[] {
		const order = this.client.providerOrder;
		const base = order.map((id) => this.client.providers.get(id)!).filter((p) => p && p.enabled && p.auth?.status === "authenticated");
		const hubs = this.client.usageSources ? [...this.client.usageSources.values()].filter((p) => p && p.enabled) : [];
		const list = [...base, ...hubs];
		const rank = (p: Provider) =>
			p.driver === "claudeAgent" ? 0 : p.driver === "codex" ? 1 : p.driver === "cursor" ? 2 : p.driver === "antigravity" ? 3 : 4;
		const primary = (p: Provider) => (p.instanceId === p.driver ? 0 : p.instanceId.startsWith("hub:") ? 2 : 1);
		return list
			.map((p, i) => ({ p, i }))
			.sort((a, b) => rank(a.p) - rank(b.p) || primary(a.p) - primary(b.p) || a.i - b.i)
			.map((x) => x.p);
	}

	/** Open listed threads across all projects, ordered by urgency (waiting -> working -> most recently updated). */
	activeThreads(): { thread: ThreadShell; projectTitle: string; phase: Phase }[] {
		const out: { thread: ThreadShell; projectTitle: string; phase: Phase; rank: number; updated: number }[] = [];
		for (const info of this.projects()) {
			for (const t of info.threads) {
				const phase = this.phaseOf(t);
				const rank = phase === "approval" || phase === "input" ? 0 : phase === "working" ? 1 : 2;
				out.push({ thread: t, projectTitle: info.project.title, phase, rank, updated: Date.parse(t.updatedAt) || 0 });
			}
		}
		return out
			.sort((a, b) => a.rank - b.rank || b.updated - a.updated)
			.map(({ thread, projectTitle, phase }) => ({ thread, projectTitle, phase }));
	}

	private oldestWaiting(match: (r: PendingRequest) => boolean): Waiting | undefined {
		const cur = this.current();
		if (!cur) return undefined;
		return this.waitingRequests(new Set([cur.project.id]), match)[0];
	}

	needsYouQueue(): Waiting[] {
		return this.waitingRequests(new Set(this.projects().map((p) => p.project.id)), (r) => waitingKind(r) !== undefined);
	}

	async selectProject(id: string): Promise<void> {
		this.currentProjectId = id;
		if (this.frame) {
			this.frame.current = undefined;
			this.frame.hasCurrent = false;
			this.frame.othersNeedingYou = undefined;
		}
		await this.preferences?.selectProject(id);
	}

	private waitingRequests(projectIds: Set<string>, match: (r: PendingRequest) => boolean): Waiting[] {
		return [...this.client.threads.values()]
			.filter((t) => projectIds.has(t.projectId) && !t.archivedAt && !t.deletedAt && t.pendingRuntimeRequest && match(t.pendingRuntimeRequest))
			.map((t) => ({ thread: t, request: t.pendingRuntimeRequest! }))
			.sort((a, b) => Date.parse(a.request.createdAt) - Date.parse(b.request.createdAt));
	}
}

function waitingKind(r: PendingRequest | null): Phase | undefined {
	if (!r) return undefined;
	if (APPROVAL_KINDS.has(r.kind)) return "approval";
	if (INPUT_KINDS.has(r.kind)) return "input";
	return undefined;
}

function isListed(t: ThreadShell): boolean {
	return t.lineage.relationshipToParent !== "subagent" && t.lineage.sideChat !== true;
}

function isHidden(t: ThreadShell, now: number): boolean {
	if (t.settledOverride === "settled") return true;
	return !!t.snoozedUntil && Date.parse(t.snoozedUntil) > now;
}
