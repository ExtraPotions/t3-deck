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
import { execFile } from "node:child_process";

import type { Board } from "./board";
import { answerKey, askKey, focusKey, infobarImage, offlineKey, planKey, progressKey, projectKey, stopKey, updateKey, usageKey } from "./render";
import type { Provider, T3Client } from "./t3client";
import type { UpdateWatcher } from "./update";

type KeyAction = SdKeyAction<JsonObject>;
export type Ctx = { client: T3Client; board: Board; updates: UpdateWatcher; refresh: () => void };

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
		this.ctx.board.cycleProject();
		this.ctx.refresh();
		await openSelectedProject(this.ctx, ev);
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
		await openSelectedProject(this.ctx, ev);
	}
}

@action({ UUID: "com.expdare.t3deck.progress" })
export class ProgressAction extends SlotAction {
	protected draw(): string {
		const { board } = this.ctx;
		const active = board.activeThread();
		return progressKey(board.todo(), active ? board.phaseOf(active) : undefined);
	}

	override onKeyDown(): void {
		focusT3();
	}
}

const KIND_LABEL: Record<string, string> = { command: "Run command", "file-read": "Read file", "file-change": "Edit file", permission: "Permission" };

/** Shared by every key that answers T3, so one request is never answered twice. */
const guard = { answered: new Set<string>(), firstShown: new Map<string, number>(), busy: false, lockUntil: 0 };
const MIN_VISIBLE_MS = 1000;
const LOCKOUT_MS = 1500;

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

	override onWillAppear(ev: WillAppearEvent): void {
		this.remember(ev.action.id, ev.payload.settings);
		super.onWillAppear(ev);
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.pinned.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent): void {
		this.remember(ev.action.id, ev.payload.settings);
		this.ctx.refresh();
	}

	/** The settings panel (ui/usage.html) asks for the providers it can offer in its dropdown. */
	override onSendToPlugin(ev: SendToPluginEvent<JsonValue, JsonObject>): void {
		const msg = ev.payload as { event?: string } | null;
		if (msg?.event !== "getProviders") return;
		const providers = this.ctx.board.providers().map((p) => ({ value: p.instanceId, driver: p.driver, label: p.displayName ?? p.instanceId }));
		void streamDeck.ui.sendToPropertyInspector({ event: "providers", providers });
	}

	private remember(id: string, settings: JsonObject | undefined): void {
		const provider = typeof settings?.provider === "string" ? settings.provider : undefined;
		if (provider) this.pinned.set(id, provider);
		else this.pinned.delete(id);
	}

	/** A pinned key shows its provider. Other keys take the remaining providers in order, so unpinned layouts are unchanged. */
	protected draw(_i: number, a: KeyAction): string {
		const providers = this.ctx.board.providers();
		const pin = this.pinned.get(a.id);
		let p: Provider | undefined;
		if (pin) p = providers.find((x) => x.instanceId === pin || x.driver === pin);
		else {
			const claimed = new Set(this.pinned.values());
			const rest = providers.filter((x) => !claimed.has(x.instanceId) && !claimed.has(x.driver));
			const free = keysInOrder(this.actions).filter((k) => !this.pinned.has(k.id));
			p = rest[free.findIndex((k) => k.id === a.id)];
		}
		if (!p) return usageKey(undefined);
		const w = pickWindow(p);
		return usageKey({ name: p.displayName ?? p.instanceId, driver: p.driver, badge: badgeOf(p), remaining: w ? 100 - w.usedPercent : undefined, resetsAt: w?.resetsAt });
	}
}

// ---------- page 2 ----------

@action({ UUID: "com.expdare.t3deck.ask" })
export class AskAction extends SlotAction {
	private shown = new Map<string, { requestId: string; questionId: string; label: string }>();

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
			// "Answer in T3" / "More in T3" keys open the app instead.
			if (q) focusT3();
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
		return updateKey(this.ctx.updates.state);
	}

	override onKeyDown(ev: KeyDownEvent): void {
		const { updates, board } = this.ctx;
		const fail = (what: string) => (err: unknown) => {
			streamDeck.logger.error(`${what} failed: ${err instanceof Error ? err.message : String(err)}`);
			void ev.action.showAlert();
		};
		if (updates.state.status === "available") return void updates.stage().catch(fail("T3 update download"));
		if (updates.state.status === "ready") {
			// Quitting T3 would interrupt a running or waiting thread, so refuse while one is active.
			if (board.busy()) return void ev.action.showAlert();
			return void updates.restart().catch(fail("T3 restart"));
		}
		void updates.check();
		focusT3();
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
		this.ctx.board.cyclePrevious();
		this.ctx.refresh();
		await openSelectedProject(this.ctx, ev);
	}
}

@action({ UUID: "com.expdare.t3deck.focus" })
export class FocusAction extends SlotAction {
	protected override needsT3 = false;

	protected draw(): string {
		return focusKey();
	}

	override onKeyDown(): void {
		focusT3();
	}
}

@action({ UUID: "com.expdare.t3deck.stop" })
export class StopAction extends SlotAction {
	protected draw(): string {
		const t = this.ctx.board.activeThread();
		return stopKey(!!t && !!t.activeRunId && this.ctx.board.phaseOf(t) === "working");
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const t = this.ctx.board.activeThread();
		if (!t?.activeRunId) return void ev.action.showAlert();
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
		const approval = board.approval();
		if (approval) return { online: true, tone: "alert", line: `Approve? ${KIND_LABEL[approval.request.kind] ?? approval.request.kind}`, sub: approval.thread.title };
		const q = board.question();
		if (q) return { online: true, tone: "alert", line: "Question waiting", sub: q.thread.title };
		const active = board.activeThread();
		if (!active) return { online: true, tone: "idle", line: board.current()?.project.title ?? "No open threads" };
		const phase = board.phaseOf(active);
		const todo = board.todo();
		const tone = phase === "working" ? "working" : phase === "done" ? "done" : phase === "approval" || phase === "input" ? "alert" : "idle";
		if (todo && todo.total) return { online: true, tone, line: todo.current ?? (todo.done >= todo.total ? "All steps done" : active.title), done: todo.done, total: todo.total };
		const word = { working: "Working", done: "Done", error: "Error", stopped: "Stopped", idle: "Idle", approval: "Needs approval", input: "Has a question" }[phase];
		return { online: true, tone, line: active.title, sub: `${word} · ${board.current()?.project.title ?? ""}` };
	}
}

// ---------- helpers ----------

async function openSelectedProject(ctx: Ctx, ev: KeyDownEvent): Promise<void> {
	const project = ctx.board.current()?.project;
	if (!project) return void ev.action.showAlert();
	try {
		await ctx.client.openProject(project.id);
	} catch (err) {
		streamDeck.logger.warn(`project navigation failed: ${err instanceof Error ? err.message : String(err)}`);
		await ev.action.showAlert();
	}
}

/** The most-used general window (model-specific windows only when there is nothing else). */
function pickWindow(p: Provider) {
	const ws = p.usageLimits?.windows ?? [];
	const general = ws.filter((w) => !w.label.includes("·"));
	return [...(general.length ? general : ws)].sort((a, b) => b.usedPercent - a.usedPercent)[0];
}

/** "Codex 2" gets a "2" badge on the OpenAI mark. */
function badgeOf(p: Provider): string | undefined {
	return p.displayName?.match(/\s(\d+)$/)?.[1];
}

/**
 * Brings T3 to the front. Windows refuses SetForegroundWindow from a background process, so the script first taps Alt
 * (which lets this process take focus), then restores the window if it is minimised.
 */
function focusT3(): void {
	const csharp =
		'using System; using System.Runtime.InteropServices; public static class FG { ' +
		'[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); ' +
		'[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n); ' +
		'[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); ' +
		'[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }';
	const script = [
		`Add-Type -TypeDefinition '${csharp}'`,
		"$p = Get-Process | Where-Object { $_.ProcessName -like 'T3 Code*' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
		"if (-not $p) { 'no T3 window'; exit 1 }",
		"$h = $p.MainWindowHandle",
		"[FG]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [FG]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)",
		"if ([FG]::IsIconic($h)) { [FG]::ShowWindowAsync($h, 9) | Out-Null }",
		"'foreground: ' + [FG]::SetForegroundWindow($h)",
	].join("; ");
	execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script], { windowsHide: true }, (err, stdout, stderr) => {
		const out = `${stdout}${stderr}`.trim();
		streamDeck.logger.info(`focus T3: ${err ? `error ${err.message}` : ""} ${out}`);
	});
}
