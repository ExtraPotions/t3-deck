import type { JsonObject, JsonValue } from "@elgato/utils";
import streamDeck, {
	action,
	type DidReceiveSettingsEvent,
	type KeyAction as SdKeyAction,
	KeyDownEvent,
	type SendToPluginEvent,
	SingletonAction,
	WillAppearEvent,
	WillDisappearEvent,
} from "@elgato/streamdeck";

import type { Board } from "./board";
import { answerKey, askKey, focusKey, infobarImage, needsYouKey, offlineKey, planKey, progressKey, projectKey, stopKey, usageKey } from "./render";
import type { Provider, T3Client, UsageWindow } from "./t3client";
import type { Preferences } from "./preferences";

type KeyAction = SdKeyAction<JsonObject>;
export type Ctx = { client: T3Client; board: Board; refresh: () => void; preferences?: Preferences };

/** Skips setImage calls whose picture has not changed. */
class ImageCache {
	private last = new Map<string, string>();
	set(a: KeyAction, image: string): void {
		if (this.last.get(a.id) === image) return;
		this.last.set(a.id, image);
		void a.setImage(image);
	}
	forget(id: string): void {
		this.last.delete(id);
	}
}

/** Keys of one action type in reading order; the n-th key shows the n-th item (provider, option…). */
function keysInOrder(actions: Iterable<unknown>): KeyAction[] {
	const keys = [...(actions as Iterable<{ isKey(): boolean }>)].filter((a) => a.isKey()) as unknown as KeyAction[];
	return keys
		.filter((a) => a.coordinates)
		.sort((a, b) => a.device.id.localeCompare(b.device.id) || a.coordinates!.row - b.coordinates!.row || a.coordinates!.column - b.coordinates!.column);
}

abstract class SlotAction extends SingletonAction {
	protected images = new ImageCache();
	protected needsT3 = true;

	constructor(protected readonly ctx: Ctx) {
		super();
	}

	override onWillAppear(_ev: WillAppearEvent): void {
		this.ctx.refresh();
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.images.forget(ev.action.id);
		this.ctx.refresh();
	}

	render(): void {
		const keys = keysInOrder(this.actions);
		keys.forEach((a, i) => this.images.set(a, this.needsT3 && !this.ctx.board.online ? offlineKey() : this.draw(i, a, keys.length)));
	}

	protected abstract draw(i: number, a: KeyAction, count: number): string;
}

// ---------- page 1 ----------

@action({ UUID: "com.expdare.t3deck.project" })
export class ProjectAction extends SlotAction {
	protected draw(): string {
		const { board } = this.ctx;
		const list = board.projects();
		const cur = board.nextProject();
		if (!cur) return projectKey({ title: "No open threads", index: 0, count: 0, needsYou: false, others: 0 });
		return projectKey({ title: cur.project.title, index: list.findIndex((p) => p.project.id === cur.project.id), count: list.length, needsYou: cur.needsYou, others: 0, direction: "next" });
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const selection = this.ctx.board.cycleProject();
		const projectId = this.ctx.board.current()?.project.id;
		try {
			await selection;
		} catch {
			streamDeck.logger.warn("Could not save selected project");
		}
		this.ctx.refresh();
		await openSelectedProject(this.ctx, ev, projectId);
	}
}

@action({ UUID: "com.expdare.t3deck.projectcurrent" })
export class CurrentProjectAction extends SlotAction {
	protected draw(): string {
		const { board } = this.ctx;
		const list = board.projects();
		const cur = board.current();
		if (!cur) return projectKey({ title: "No open threads", index: 0, count: 0, needsYou: false, others: 0 });
		return projectKey({ title: cur.project.title, index: list.findIndex((p) => p.project.id === cur.project.id), count: list.length, needsYou: cur.needsYou, others: board.othersNeedingYou() });
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const projectId = this.ctx.board.current()?.project.id;
		if (projectId) {
			void this.ctx.preferences?.selectProject(projectId).catch(() => streamDeck.logger.warn("Could not save selected project"));
		}
		await openSelectedProject(this.ctx, ev, projectId);
	}
}

@action({ UUID: "com.expdare.t3deck.progress" })
export class ProgressAction extends SlotAction {
	protected draw(): string {
		const { board } = this.ctx;
		const active = board.activeThread();
		return progressKey(board.todo(), active ? board.phaseOf(active) : undefined);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const active = this.ctx.board.activeThread();
		try {
			if (active) await this.ctx.client.openThread(active.id);
			else await this.ctx.client.focusApp();
		} catch (err) {
			streamDeck.logger.warn(`progress navigation failed: ${err instanceof Error ? err.message : String(err)}`);
			await ev.action.showAlert();
		}
	}
}

const KIND_LABEL: Record<string, string> = { command: "Run command", "file-read": "Read file", "file-change": "Edit file", permission: "Permission" };

/** Shared by every key that answers T3, so one request is never answered twice. */
const guard = { answered: new Set<string>(), firstShown: new Map<string, number>(), busy: false, lockUntil: 0 };
const MIN_VISIBLE_MS = 1000;
const LOCKOUT_MS = 1500;

/** Drops answered/shown timestamps for requests no longer pending while T3 is online. */
export function pruneGuards(client: T3Client): void {
	if (client.state !== "online") return;
	const live = new Set<string>();
	for (const t of client.threads.values()) {
		if (t.pendingRuntimeRequest?.id) live.add(t.pendingRuntimeRequest.id);
	}
	for (const id of guard.answered) {
		if (!live.has(id)) guard.answered.delete(id);
	}
	for (const id of guard.firstShown.keys()) {
		if (!live.has(id)) guard.firstShown.delete(id);
	}
}

function canAnswer(requestId: string | undefined, shownId: string | undefined): boolean {
	const now = Date.now();
	return !!requestId && requestId === shownId && !guard.answered.has(requestId) && !guard.busy && now >= guard.lockUntil && now - (guard.firstShown.get(requestId) ?? now) >= MIN_VISIBLE_MS;
}

function markShown(requestId: string): void {
	if (!guard.firstShown.has(requestId)) guard.firstShown.set(requestId, Date.now());
}

async function answer(ctx: Ctx, ev: KeyDownEvent, requestId: string, command: Record<string, unknown>, what: string): Promise<void> {
	guard.busy = true;
	try {
		await ctx.client.dispatch(command);
		guard.answered.add(requestId);
		streamDeck.logger.info(`${what} sent`);
		await ev.action.showOk();
	} catch (e) {
		streamDeck.logger.warn(`${what} failed: ${e instanceof Error ? e.message : e}`);
		await ev.action.showAlert();
	} finally {
		guard.busy = false;
		guard.lockUntil = Date.now() + LOCKOUT_MS;
		ctx.refresh();
	}
}

abstract class RespondAction extends SlotAction {
	protected abstract readonly decision: "accept" | "decline";
	private shown = new Map<string, string>();

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.shown.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	protected draw(_i: number, a: KeyAction): string {
		const w = this.ctx.board.approval();
		if (w && !guard.answered.has(w.request.id)) {
			markShown(w.request.id);
			this.shown.set(a.id, w.request.id);
			return answerKey(this.decision, { kind: KIND_LABEL[w.request.kind] ?? w.request.kind, title: w.thread.title }, true);
		}
		this.shown.delete(a.id);
		return answerKey(this.decision, undefined, true);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const w = this.ctx.board.approval();
		// Only answer the request this key was showing, once it has been visible for a moment.
		if (!w || !canAnswer(w.request.id, this.shown.get(ev.action.id))) {
			this.ctx.refresh();
			return ev.action.showAlert();
		}
		await answer(this.ctx, ev, w.request.id, { type: "runtime-request.respond", threadId: w.thread.id, requestId: w.request.id, decision: this.decision }, `${this.decision} for a ${w.request.kind} request`);
	}
}

@action({ UUID: "com.expdare.t3deck.needsyou" })
export class NeedsYouAction extends SlotAction {
	private lastOpenedRequestId: string | undefined;

	protected draw(): string {
		return needsYouKey(this.queue().length);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const q = this.queue();
		if (q.length === 0) return;
		const idx = this.lastOpenedRequestId ? q.findIndex((w) => w.request.id === this.lastOpenedRequestId) : -1;
		const next = idx !== -1 && q.length > 1 ? q[(idx + 1) % q.length] : q[0];
		try {
			await this.ctx.board.selectProject(next.thread.projectId);
		} catch {
			streamDeck.logger.warn("Could not save selected project");
		}
		try {
			await this.ctx.client.openThread(next.thread.id);
			this.lastOpenedRequestId = next.request.id;
		} catch {
			await ev.action.showAlert();
		} finally {
			this.ctx.refresh();
		}
	}

	private queue() {
		return this.ctx.board.online ? this.ctx.board.needsYouQueue().filter((w) => !guard.answered.has(w.request.id)) : [];
	}
}

@action({ UUID: "com.expdare.t3deck.approve" })
export class ApproveAction extends RespondAction {
	protected readonly decision = "accept" as const;
}

@action({ UUID: "com.expdare.t3deck.deny" })
export class DenyAction extends RespondAction {
	protected readonly decision = "decline" as const;
}

@action({ UUID: "com.expdare.t3deck.usage" })
export class UsageAction extends SlotAction {
	/** Keys whose settings pin a provider ({ "provider": "cursor" }), by action id. */
	private pinned = new Map<string, string>();
	/** Cycled usage window id per key, allowing presses to inspect each window. */
	private selectedWindow = new Map<string, string>();

	override onWillAppear(ev: WillAppearEvent): void {
		this.remember(ev.action.id, ev.payload.settings);
		const saved = this.ctx.preferences?.provider(ev.action.id);
		if (typeof ev.payload.settings?.provider !== "string" && saved !== undefined) {
			void ev.action.setSettings({ ...ev.payload.settings, provider: saved }).catch(() => streamDeck.logger.warn("Could not restore provider key settings"));
		}
		super.onWillAppear(ev);
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.pinned.delete(ev.action.id);
		this.selectedWindow.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent): void {
		const prev = this.pinned.get(ev.action.id);
		this.remember(ev.action.id, ev.payload.settings);
		if (this.pinned.get(ev.action.id) !== prev) this.selectedWindow.delete(ev.action.id);
		this.ctx.refresh();
	}

	/** The settings panel (ui/usage.html) asks for the providers it can offer in its dropdown. */
	override onSendToPlugin(ev: SendToPluginEvent<JsonValue, JsonObject>): void {
		const msg = ev.payload as { event?: string } | null;
		if (msg?.event !== "getProviders") return;
		const providers = this.ctx.board.providers().map((p) => ({ value: p.instanceId, driver: p.driver, label: p.displayName ?? p.instanceId }));
		void streamDeck.ui.sendToPropertyInspector({ event: "providers", providers });
	}

	override onKeyDown(ev: KeyDownEvent): void {
		const p = this.resolveProvider(ev.action as unknown as KeyAction);
		const ws = p?.usageLimits?.windows ?? [];
		if (ws.length <= 1) return;
		const cur = this.activeWindow(ev.action.id, p!);
		const idx = cur ? ws.findIndex((w) => w.id === cur.id) : -1;
		const next = ws[(idx + 1) % ws.length];
		this.selectedWindow.set(ev.action.id, next.id);
		this.ctx.refresh();
	}

	private remember(id: string, settings: JsonObject | undefined): void {
		const provider = typeof settings?.provider === "string" ? settings.provider : this.ctx.preferences?.provider(id);
		if (typeof settings?.provider === "string") {
			void this.ctx.preferences?.selectProvider(id, settings.provider).catch(() => streamDeck.logger.warn("Could not save provider choice"));
		}
		if (provider) this.pinned.set(id, provider);
		else this.pinned.delete(id);
	}

	private resolveProvider(a: KeyAction): Provider | undefined {
		const providers = this.ctx.board.providers();
		const pin = this.pinned.get(a.id);
		if (pin) return providers.find((x) => x.instanceId === pin || x.driver === pin);
		const claimed = new Set(this.pinned.values());
		const rest = providers.filter((x) => !claimed.has(x.instanceId) && !claimed.has(x.driver));
		const free = keysInOrder(this.actions).filter((k) => !this.pinned.has(k.id));
		return rest[free.findIndex((k) => k.id === a.id)];
	}

	private activeWindow(id: string, p: Provider): UsageWindow | undefined {
		const ws = p.usageLimits?.windows ?? [];
		if (ws.length === 0) return undefined;
		const pickedId = this.selectedWindow.get(id);
		if (pickedId) {
			const found = ws.find((w) => w.id === pickedId);
			if (found) return found;
			this.selectedWindow.delete(id);
		}
		return pickWindow(p);
	}

	/** A pinned key shows its provider. Other keys take the remaining providers in order, so unpinned layouts are unchanged. */
	protected draw(_i: number, a: KeyAction): string {
		const p = this.resolveProvider(a);
		if (!p) return usageKey(undefined);
		const w = this.activeWindow(a.id, p);
		return usageKey({
			name: p.displayName ?? p.instanceId,
			driver: p.driver,
			badge: badgeOf(p),
			remaining: w ? 100 - w.usedPercent : undefined,
			resetsAt: w?.resetsAt,
			windowTag: w ? windowTagOf(w) : undefined,
		});
	}
}

// ---------- page 2 ----------

@action({ UUID: "com.expdare.t3deck.ask" })
export class AskAction extends SlotAction {
	private shown = new Map<string, { requestId: string; questionId: string; label: string }>();

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.shown.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	protected draw(i: number, a: KeyAction, count: number): string {
		this.shown.delete(a.id);
		const q = this.ctx.board.question();
		if (!q || guard.answered.has(q.request.id)) return askKey(undefined, i + 1);
		if (q.questions === "loading") return i === 0 ? askKey({ n: 1, note: "Loading question" }) : askKey(undefined, i + 1);
		const list = q.questions === "error" ? [] : q.questions;
		const first = list[0];
		if (!first || list.length > 1 || first.multiSelect) return i === 0 ? askKey({ n: 1, note: "Answer in T3" }) : askKey(undefined, i + 1);
		const overflow = first.options.length > count;
		if (overflow && i === count - 1) return askKey({ n: i + 1, header: first.header, note: "More in T3" });
		const option = first.options[i];
		if (!option) return askKey(undefined, i + 1);
		markShown(q.request.id);
		this.shown.set(a.id, { requestId: q.request.id, questionId: first.id, label: option.label });
		return askKey({ n: i + 1, header: first.header, text: option.label });
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const q = this.ctx.board.question();
		const shown = this.shown.get(ev.action.id);
		if (!shown) {
			// "Answer in T3" / "More in T3" keys open the waiting thread instead.
			if (q) {
				try {
					await this.ctx.client.openThread(q.thread.id);
				} catch {
					try {
						await this.ctx.client.focusApp();
					} catch (err) {
						streamDeck.logger.warn(`question navigation failed: ${err instanceof Error ? err.message : String(err)}`);
						await ev.action.showAlert();
					}
				}
			}
			return;
		}
		if (!q || !canAnswer(q.request.id, shown.requestId)) {
			this.ctx.refresh();
			return ev.action.showAlert();
		}
		await answer(this.ctx, ev, q.request.id, { type: "runtime-request.respond", threadId: q.thread.id, requestId: q.request.id, answers: { [shown.questionId]: shown.label } }, "question answer");
	}
}

@action({ UUID: "com.expdare.t3deck.update" })
export class UpdateAction extends SlotAction {
	protected override needsT3 = false;

	protected draw(): string {
		return focusKey();
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await focusAppWithAlert(this.ctx, ev);
	}
}

/** Steps back through the projects. The key shows the project it will switch to. */
@action({ UUID: "com.expdare.t3deck.projectprev" })
export class PreviousProjectAction extends SlotAction {
	protected draw(): string {
		const { board } = this.ctx;
		const list = board.projects();
		const prev = board.previousProject();
		if (!prev) return projectKey({ title: "No open threads", index: 0, count: 0, needsYou: false, others: 0 });
		return projectKey({ title: prev.project.title, index: list.findIndex((p) => p.project.id === prev.project.id), count: list.length, needsYou: prev.needsYou, others: 0, direction: "prev" });
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const selection = this.ctx.board.cyclePrevious();
		const projectId = this.ctx.board.current()?.project.id;
		try {
			await selection;
		} catch {
			streamDeck.logger.warn("Could not save selected project");
		}
		this.ctx.refresh();
		await openSelectedProject(this.ctx, ev, projectId);
	}
}

@action({ UUID: "com.expdare.t3deck.focus" })
export class FocusAction extends SlotAction {
	protected override needsT3 = false;

	protected draw(): string {
		return focusKey();
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		await focusAppWithAlert(this.ctx, ev);
	}
}

@action({ UUID: "com.expdare.t3deck.stop" })
export class StopAction extends SlotAction {
	private shown = new Map<string, { threadId: string; runId: string }>();

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.shown.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	protected draw(_i: number, a: KeyAction): string {
		const t = this.ctx.board.activeThread();
		const phase = t ? this.ctx.board.phaseOf(t) : undefined;
		const active = !!t && !!t.activeRunId && (phase === "working" || phase === "approval" || phase === "input");
		if (active && t?.activeRunId) this.shown.set(a.id, { threadId: t.id, runId: t.activeRunId });
		else this.shown.delete(a.id);
		return stopKey(active);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const t = this.ctx.board.activeThread();
		const shown = this.shown.get(ev.action.id);
		if (!t?.activeRunId || shown?.threadId !== t.id || shown?.runId !== t.activeRunId) {
			this.ctx.refresh();
			return void ev.action.showAlert();
		}
		try {
			await this.ctx.client.dispatch({ type: "run.interrupt", threadId: t.id, runId: t.activeRunId, reason: "Stopped from Stream Deck" });
			streamDeck.logger.info("run.interrupt sent");
			await ev.action.showOk();
		} catch (e) {
			streamDeck.logger.warn(`run.interrupt failed: ${e instanceof Error ? e.message : e}`);
			await ev.action.showAlert();
		}
		this.ctx.refresh();
	}
}

@action({ UUID: "com.expdare.t3deck.plan" })
export class PlanAction extends SlotAction {
	protected draw(i: number): string {
		const p = this.ctx.board.providers()[i];
		if (!p) return planKey(undefined);
		const plan = (p.auth.label ?? p.auth.type ?? p.displayName ?? "").replace(/\s*subscription$/i, "").replace(/\s*account$/i, "") || (p.displayName ?? p.instanceId);
		return planKey({ driver: p.driver, badge: badgeOf(p), plan, authed: p.auth.status === "authenticated" });
	}
}

// ---------- Neo info bar ----------

/** The strip under the Neo's keys: what the active thread's agent is doing, plus the time. */
@action({ UUID: "com.expdare.t3deck.infobar" })
export class InfobarAction extends SingletonAction {
	private last = new Map<string, string>();

	constructor(private readonly ctx: Ctx) {
		super();
	}

	override async onWillAppear(ev: WillAppearEvent): Promise<void> {
		const a = ev.action as unknown as { id: string; setFeedbackLayout?: (l: string) => Promise<void> };
		await a.setFeedbackLayout?.("layouts/infobar.json");
		this.last.delete(a.id);
		this.ctx.refresh();
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.last.delete(ev.action.id);
	}

	render(): void {
		const image = infobarImage(this.content());
		for (const a of this.actions as Iterable<{ id: string; setFeedback?: (f: JsonObject) => Promise<void> }>) {
			if (!a.setFeedback || this.last.get(a.id) === image) continue;
			this.last.set(a.id, image);
			void a.setFeedback({ canvas: image });
		}
	}

	private content(): Parameters<typeof infobarImage>[0] {
		const { board } = this.ctx;
		if (!board.online) return { online: false, tone: "idle", line: "" };
		const curId = board.current()?.project.id;
		const otherWaiting = board.needsYouQueue().filter((w) => w.thread.projectId !== curId && !guard.answered.has(w.request.id)).length;
		const approval = board.approval();
		if (approval && !guard.answered.has(approval.request.id)) {
			return { online: true, tone: "alert", line: `Approve? ${KIND_LABEL[approval.request.kind] ?? approval.request.kind}`, sub: approval.thread.title };
		}
		const q = board.question();
		if (q && !guard.answered.has(q.request.id)) {
			return { online: true, tone: "alert", line: "Question waiting", sub: q.thread.title };
		}
		const active = board.activeThread();
		if (!active) return { online: true, tone: "idle", line: board.current()?.project.title ?? "No open threads", otherWaiting };
		const phase = board.phaseOf(active);
		const todo = board.todo();
		const tone = phase === "working" ? "working" : phase === "done" ? "done" : phase === "approval" || phase === "input" ? "alert" : "idle";
		if (todo && todo.total) return { online: true, tone, line: todo.current ?? (todo.done >= todo.total ? "All steps done" : active.title), done: todo.done, total: todo.total, otherWaiting };
		const word = { working: "Working", done: "Done", error: "Error", stopped: "Stopped", idle: "Idle", approval: "Needs approval", input: "Has a question" }[phase];
		return { online: true, tone, line: active.title, sub: `${word} · ${board.current()?.project.title ?? ""}`, otherWaiting };
	}
}

// ---------- helpers ----------

async function openSelectedProject(ctx: Ctx, ev: KeyDownEvent, projectId = ctx.board.current()?.project.id): Promise<void> {
	if (!projectId) return void ev.action.showAlert();
	const thread = ctx.board.activeThread(projectId);
	if (!thread) return void ev.action.showAlert();
	try {
		await ctx.client.openThread(thread.id);
	} catch (err) {
		streamDeck.logger.warn(`project navigation failed: ${err instanceof Error ? err.message : String(err)}`);
		await ev.action.showAlert();
	}
}

async function focusAppWithAlert(ctx: Ctx, ev: KeyDownEvent): Promise<void> {
	try {
		await ctx.client.focusApp();
	} catch (err) {
		streamDeck.logger.warn(`focus T3 failed: ${err instanceof Error ? err.message : String(err)}`);
		await ev.action.showAlert();
	}
}

/** The most-used general window (model-specific windows only when there is nothing else). */
function pickWindow(p: Provider): UsageWindow | undefined {
	const ws = p.usageLimits?.windows ?? [];
	const general = ws.filter((w) => !w.modelIds?.length && !w.label.includes("·"));
	return [...(general.length ? general : ws)].sort((a, b) => b.usedPercent - a.usedPercent)[0];
}

function windowTagOf(w: UsageWindow): string {
	const mins = w.windowDurationMins;
	let dur: string;
	if (mins && mins > 0) {
		if (mins % 1440 === 0) dur = `${mins / 1440}d`;
		else if (mins % 60 === 0) dur = `${mins / 60}h`;
		else dur = `${mins}m`;
	} else {
		dur = w.kind === "weekly" ? "7d" : w.kind === "monthly" ? "mo" : w.kind === "session" ? "5h" : w.label.split("·")[0].trim() || "win";
	}
	const modelSpecific = !!(w.modelIds?.length || w.label.includes("·"));
	if (modelSpecific) {
		const prefix = w.label.split("·")[0].trim();
		if (prefix && prefix.toLowerCase() !== dur.toLowerCase()) return `${prefix} ${dur}`;
	}
	return dur;
}

/** "Codex 2" gets a "2" badge on the OpenAI mark. */
function badgeOf(p: Provider): string | undefined {
	return p.displayName?.match(/\s(\d+)$/)?.[1];
}
