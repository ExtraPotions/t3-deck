import type { PendingRequest, Plan, PlanStep, ProjectShell, Provider, Question, T3Client, ThreadShell } from "./t3client";

export type Phase = "approval" | "input" | "working" | "done" | "error" | "stopped" | "idle";

/** Request kinds the Approve and Deny keys may answer. Questions and sign-ins stay elsewhere. */
const APPROVAL_KINDS = new Set(["command", "file-read", "file-change", "permission"]);

export type ProjectInfo = { project: ProjectShell; threads: ThreadShell[]; needsYou: boolean; lastActive: number };
export type Waiting = { thread: ThreadShell; request: PendingRequest };
export type Todo = { done: number; total: number; current?: string } | undefined;

export class Board {
	private currentProjectId: string | undefined;
	debug?: (m: string) => void;
	private questions = new Map<string, Question[] | "loading" | "error">();

	constructor(
		private readonly client: T3Client,
		private readonly changed: () => void,
	) {}

	get online(): boolean {
		return this.client.state === "online";
	}

	/** Projects with at least one open top-level thread, in a stable (alphabetical) order. */
	projects(): ProjectInfo[] {
		const now = Date.now();
		const all = [...this.client.threads.values()].filter((t) => !t.archivedAt && !t.deletedAt);
		const byProject = new Map<string, ProjectInfo>();
		for (const t of all) {
			if (!isListed(t) || isHidden(t, now)) continue;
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
		return [...byProject.values()].sort((a, b) => a.project.title.localeCompare(b.project.title));
	}

	current(): ProjectInfo | undefined {
		const list = this.projects();
		const cur = list.find((p) => p.project.id === this.currentProjectId);
		if (cur) return cur;
		// The chosen project can drop out for a moment (a re-snapshot clears threads page by page) or stay hidden.
		// Show a fallback, but keep the chosen id so the project comes back when its threads do.
		const fallback = list.find((p) => p.needsYou) ?? [...list].sort((a, b) => b.lastActive - a.lastActive)[0];
		if (!this.currentProjectId) this.currentProjectId = fallback?.project.id;
		else this.debug?.(`current project not listed: ${this.currentProjectId.slice(0, 10)} among ${list.map((p) => p.project.id.slice(0, 10)).join(",")} (threads ${this.client.threads.size})`);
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

	cyclePrevious(): void {
		const prev = this.previousProject();
		if (prev) this.currentProjectId = prev.project.id;
	}

	cycleProject(): void {
		const next = this.nextProject();
		if (next) this.currentProjectId = next.project.id;
	}

	nextProject(): ProjectInfo | undefined {
		const list = this.projects();
		if (list.length === 0) return undefined;
		// Step from the project on screen, not the stored id, which may be missing from the list.
		const shown = this.current()?.project.id;
		const i = list.findIndex((p) => p.project.id === shown);
		return list[(i + 1) % list.length];
	}

	/** True while any open thread is working or waiting on you. Restarting T3 would interrupt it. */
	busy(): boolean {
		return [...this.client.threads.values()].some((t) => {
			if (t.archivedAt || t.deletedAt) return false;
			const p = this.phaseOf(t);
			return p === "working" || p === "approval" || p === "input";
		});
	}

	/** How many other projects have something waiting on you. */
	othersNeedingYou(): number {
		const cur = this.current();
		return this.projects().filter((p) => p.needsYou && p.project.id !== cur?.project.id).length;
	}

	/** The thread the progress bar follows: one that needs you, else one that is working, else the latest. */
	activeThread(): ThreadShell | undefined {
		const cur = this.current();
		if (!cur) return undefined;
		const rank = (t: ThreadShell) => (this.phaseOf(t) === "approval" || this.phaseOf(t) === "input" ? 0 : this.phaseOf(t) === "working" ? 1 : 2);
		return [...cur.threads].sort((a, b) => rank(a) - rank(b) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
	}

	phaseOf(t: ThreadShell): Phase {
		const all = [...this.client.threads.values()];
		const own = waitingKind(t.pendingRuntimeRequest);
		if (own) return own;
		const child = all.find((c) => c.id !== t.id && (c.lineage.rootThreadId === t.id || c.lineage.parentThreadId === t.id) && waitingKind(c.pendingRuntimeRequest));
		if (child) return waitingKind(child.pendingRuntimeRequest)!;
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
		const w = this.oldestWaiting((r) => r.kind === "user_input");
		if (!w) return undefined;
		let q = this.questions.get(w.request.id);
		if (!q) {
			q = "loading";
			this.questions.set(w.request.id, q);
			this.client
				.getQuestions(w.thread.id, w.request.id)
				.then((list) => this.questions.set(w.request.id, list))
				.catch(() => this.questions.set(w.request.id, "error"))
				.finally(this.changed);
		}
		return { ...w, questions: q };
	}

	/** Providers for the usage and plan keys: Claude, then Codex accounts, then Cursor, then the rest. */
	providers(): Provider[] {
		const order = this.client.providerOrder;
		const list = order.map((id) => this.client.providers.get(id)!).filter((p) => p && p.enabled && p.auth?.status === "authenticated");
		const rank = (p: Provider) => (p.driver === "claudeAgent" ? 0 : p.driver === "codex" ? 1 : p.driver === "cursor" ? 2 : 3);
		return list.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
	}

	private oldestWaiting(match: (r: PendingRequest) => boolean): Waiting | undefined {
		const cur = this.current();
		if (!cur) return undefined;
		return [...this.client.threads.values()]
			.filter((t) => t.projectId === cur.project.id && !t.archivedAt && t.pendingRuntimeRequest && match(t.pendingRuntimeRequest))
			.map((t) => ({ thread: t, request: t.pendingRuntimeRequest! }))
			.sort((a, b) => Date.parse(a.request.createdAt) - Date.parse(b.request.createdAt))[0];
	}
}

function waitingKind(r: PendingRequest | null): Phase | undefined {
	if (!r || r.kind === "auth_refresh") return undefined;
	return r.kind === "user_input" ? "input" : "approval";
}

function isListed(t: ThreadShell): boolean {
	return t.lineage.relationshipToParent !== "subagent" && t.lineage.sideChat !== true;
}

function isHidden(t: ThreadShell, now: number): boolean {
	if (t.settledOverride === "settled") return true;
	return !!t.snoozedUntil && Date.parse(t.snoozedUntil) > now;
}
