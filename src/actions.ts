import type { JsonObject, JsonValue } from "@elgato/utils";
import streamDeck, {
	action,
	type DialDownEvent,
	type DialRotateEvent,
	type DidReceiveSettingsEvent,
	type KeyAction as SdKeyAction,
	KeyDownEvent,
	KeyUpEvent,
	type SendToPluginEvent,
	SingletonAction,
	type TouchTapEvent,
	WillAppearEvent,
	WillDisappearEvent,
} from "@elgato/streamdeck";

import type { Board } from "./board";
import { answerKey, askKey, dialStripImage, focusKey, infobarImage, modeKey, needsYouKey, offlineKey, planKey, progressKey, projectKey, stopKey, threadKey, triageKey, usageKey } from "./render";
import type { Provider, RuntimeMode, T3Client, ThreadShell, UsageWindow } from "./t3client";
import type { Preferences } from "./preferences";

type KeyAction = SdKeyAction<JsonObject>;
export type Ctx = { client: T3Client; board: Board; refresh: () => void; preferences?: Preferences; tick?: () => number; holdMs?: number; undoGraceMs?: number };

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
	private pinnedProject = new Map<string, string>();

	override onWillAppear(ev: WillAppearEvent): void {
		this.rememberPin(ev.action.id, ev.payload.settings);
		super.onWillAppear(ev);
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.pinnedProject.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent): void {
		this.rememberPin(ev.action.id, ev.payload.settings);
		this.ctx.refresh();
	}

	override onSendToPlugin(ev: SendToPluginEvent<JsonValue, JsonObject>): void {
		const msg = ev.payload as { event?: string } | null;
		if (msg?.event !== "getProjects") return;
		const projects = this.ctx.board.projects().map((p) => ({ value: p.project.id, label: p.project.title }));
		void streamDeck.ui.sendToPropertyInspector({ event: "projects", projects });
	}

	private rememberPin(id: string, settings: JsonObject | undefined): void {
		const pin = typeof settings?.project === "string" ? settings.project.trim() : "";
		if (pin) this.pinnedProject.set(id, pin);
		else this.pinnedProject.delete(id);
	}

	protected draw(_i?: number, a?: KeyAction): string {
		const { board } = this.ctx;
		const list = board.projects();
		const pin = a ? this.pinnedProject.get(a.id) : undefined;
		const cur = pin ? list.find((p) => p.project.id === pin) : board.current();
		if (!cur) return projectKey({ title: pin ? "Project idle" : "No open threads", index: 0, count: 0, needsYou: false, others: 0 });
		return projectKey({
			title: cur.project.title,
			index: list.findIndex((p) => p.project.id === cur.project.id),
			count: list.length,
			needsYou: cur.needsYou,
			others: pin ? 0 : board.othersNeedingYou(),
		});
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const pin = this.pinnedProject.get(ev.action.id);
		const projectId = pin || this.ctx.board.current()?.project.id;
		if (projectId) {
			// Opening a fallback makes it the live selection too, so the saved and shown project stay the same.
			void this.ctx.board.selectProject(projectId).catch(() => streamDeck.logger.warn("Could not save selected project"));
		}
		this.ctx.refresh();
		await openSelectedProject(this.ctx, ev, projectId);
	}
}

@action({ UUID: "com.expdare.t3deck.progress" })
export class ProgressAction extends SlotAction {
	protected draw(): string {
		const { board } = this.ctx;
		const active = board.activeThread();
		return progressKey(board.todo(), active ? board.phaseOf(active) : undefined, this.ctx.tick?.() ?? 0);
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
			return answerKey(this.decision, { kind: KIND_LABEL[w.request.kind] ?? w.request.kind, title: w.thread.title }, true, this.ctx.tick?.() ?? 0);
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
		return needsYouKey(this.queue().length, this.ctx.tick?.() ?? 0);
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

const LONG_PRESS_MS = 600;
const STALE_QUOTA_MS = 15 * 60 * 1000;

@action({ UUID: "com.expdare.t3deck.usage" })
export class UsageAction extends SlotAction {
	/** Keys whose settings pin a provider ({ "provider": "cursor" }), by action id. */
	private pinned = new Map<string, string>();
	/** Pinned or cycled usage window/group id per key, persisted across page flips and restarts. */
	private pinnedWindow = new Map<string, string>();
	/** Last known Stream Deck settings per key, so key presses preserve provider when saving window. */
	private actionSettings = new Map<string, JsonObject>();
	private holdTimers = new Map<string, NodeJS.Timeout>();
	private holdFired = new Set<string>();
	private refreshing = new Set<string>();

	isAnimating(): boolean {
		return this.refreshing.size > 0;
	}

	override onWillAppear(ev: WillAppearEvent): void {
		const incoming: JsonObject = { ...(ev.payload.settings ?? {}) };
		this.actionSettings.set(ev.action.id, incoming);
		this.remember(ev.action.id, ev.payload.settings);
		const savedProvider = this.ctx.preferences?.provider?.(ev.action.id);
		const savedWindow = this.ctx.preferences?.window?.(ev.action.id);
		const restored: JsonObject = { ...incoming };
		let needsRestore = false;
		if (typeof incoming.provider !== "string" && savedProvider !== undefined) {
			restored.provider = savedProvider;
			needsRestore = true;
		}
		if (typeof incoming.window !== "string" && savedWindow !== undefined) {
			restored.window = savedWindow;
			needsRestore = true;
		}
		if (needsRestore) {
			this.actionSettings.set(ev.action.id, restored);
			void ev.action.setSettings(restored).catch(() => streamDeck.logger.warn("Could not restore provider key settings"));
		}
		super.onWillAppear(ev);
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		const timer = this.holdTimers.get(ev.action.id);
		if (timer) clearTimeout(timer);
		this.holdTimers.delete(ev.action.id);
		this.holdFired.delete(ev.action.id);
		this.refreshing.delete(ev.action.id);
		this.pinned.delete(ev.action.id);
		this.pinnedWindow.delete(ev.action.id);
		this.actionSettings.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent): void {
		const prev = this.pinned.get(ev.action.id);
		this.actionSettings.set(ev.action.id, { ...(ev.payload.settings ?? {}) });
		this.remember(ev.action.id, ev.payload.settings);
		if (this.pinned.get(ev.action.id) !== prev && typeof ev.payload.settings?.window !== "string") {
			this.pinnedWindow.delete(ev.action.id);
		}
		this.ctx.refresh();
	}

	/** The settings panel (ui/usage.html) asks for the providers and buckets it can offer in its dropdowns. */
	override onSendToPlugin(ev: SendToPluginEvent<JsonValue, JsonObject>): void {
		const msg = ev.payload as { event?: string } | null;
		if (msg?.event !== "getProviders") return;
		const providers = this.ctx.board.providers().map((p) => ({
			value: p.instanceId,
			driver: p.driver,
			label: p.displayName ?? p.instanceId,
			windows: windowOptionsFor(p),
		}));
		void streamDeck.ui.sendToPropertyInspector({ event: "providers", providers });
	}

	override onKeyDown(ev: KeyDownEvent): void {
		const id = ev.action.id;
		const existing = this.holdTimers.get(id);
		if (existing) clearTimeout(existing);
		this.holdFired.delete(id);
		const key = ev.action as unknown as KeyAction;
		const timer = setTimeout(() => {
			this.holdTimers.delete(id);
			this.holdFired.add(id);
			void this.refreshQuota(key);
		}, this.ctx.holdMs ?? LONG_PRESS_MS);
		timer.unref?.();
		this.holdTimers.set(id, timer);
	}

	override onKeyUp(ev: KeyUpEvent): void {
		const id = ev.action.id;
		const timer = this.holdTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			this.holdTimers.delete(id);
		}
		if (this.holdFired.delete(id)) return;
		this.cycleBucket(ev.action as unknown as KeyAction);
	}

	private cycleBucket(key: KeyAction): void {
		const p = this.resolveProvider(key);
		if (!p) return;
		const entries = this.cycleEntriesFor(key, p);
		if (entries.length <= 1) return;
		const cur = this.activeWindow(key.id, p);
		const idx = cur ? entries.findIndex((e) => e.provider.instanceId === p.instanceId && e.window.id === cur.id) : -1;
		const next = entries[(idx + 1) % entries.length];
		if (next.provider.instanceId !== p.instanceId) {
			this.pinned.set(key.id, next.provider.instanceId);
			void this.ctx.preferences?.selectProvider?.(key.id, next.provider.instanceId).catch(() => streamDeck.logger.warn("Could not save provider choice"));
		}
		this.pinnedWindow.set(key.id, next.window.id);
		void this.ctx.preferences?.selectWindow?.(key.id, next.window.id).catch(() => streamDeck.logger.warn("Could not save usage bucket choice"));
		const prevSettings = this.actionSettings.get(key.id) ?? {};
		const pin = this.pinned.get(key.id);
		const nextSettings: JsonObject = { ...prevSettings, ...(pin !== undefined ? { provider: pin } : {}), window: next.window.id };
		this.actionSettings.set(key.id, nextSettings);
		const keyAction = key as unknown as Partial<KeyAction>;
		if (typeof keyAction.setSettings === "function") {
			void keyAction.setSettings(nextSettings).catch(() => streamDeck.logger.warn("Could not sync usage bucket settings"));
		}
		this.ctx.refresh();
	}

	private async refreshQuota(key: KeyAction): Promise<void> {
		const p = this.resolveProvider(key);
		if (!p || this.refreshing.has(key.id)) return;
		const keyAction = key as unknown as Partial<KeyAction>;
		this.refreshing.add(key.id);
		this.ctx.refresh();
		try {
			await this.ctx.client.refreshProvider(p.instanceId);
			await keyAction.showOk?.();
		} catch (err) {
			streamDeck.logger.warn(`quota refresh failed: ${err instanceof Error ? err.message : String(err)}`);
			await keyAction.showAlert?.();
		} finally {
			this.refreshing.delete(key.id);
			this.ctx.refresh();
		}
	}

	/** Cycle stops for one key: its own windows, plus unclaimed distinct sibling accounts (e.g. Codex Pro ↔ Codex Plus). */
	private cycleEntriesFor(key: KeyAction, current: Provider): { provider: Provider; window: UsageWindow }[] {
		const otherShown = new Set<string>();
		for (const other of this.actions) {
			if (other.id === key.id) continue;
			const resolved = this.resolveProvider(other as KeyAction);
			if (resolved) otherShown.add(resolved.instanceId);
		}
		const group = this.ctx.board.providers().filter(
			(x) =>
				x.instanceId === current.instanceId ||
				(x.driver === current.driver &&
					(x.usageLimits?.windows?.length ?? 0) > 0 &&
					!otherShown.has(x.instanceId) &&
					!isSameAccount(current, x)),
		);
		const multiAccount = group.length > 1;
		const entries: { provider: Provider; window: UsageWindow }[] = [];
		for (const prov of group) {
			const ws = prov.usageLimits?.windows ?? [];
			if (ws.length === 0) continue;
			if (multiAccount) {
				const primary = pickWindow(prov);
				const ordered = primary ? [primary, ...ws.filter((w) => w.id !== primary.id)] : ws;
				for (const w of ordered) entries.push({ provider: prov, window: w });
			} else {
				for (const w of ws) entries.push({ provider: prov, window: w });
			}
		}
		return entries;
	}

	private remember(id: string, settings: JsonObject | undefined): void {
		const provider = typeof settings?.provider === "string" ? settings.provider : this.ctx.preferences?.provider?.(id);
		if (typeof settings?.provider === "string") {
			void this.ctx.preferences?.selectProvider?.(id, settings.provider).catch(() => streamDeck.logger.warn("Could not save provider choice"));
		}
		if (provider) this.pinned.set(id, provider);
		else this.pinned.delete(id);

		const win = typeof settings?.window === "string" ? settings.window : this.ctx.preferences?.window?.(id);
		if (typeof settings?.window === "string") {
			void this.ctx.preferences?.selectWindow?.(id, settings.window).catch(() => streamDeck.logger.warn("Could not save usage bucket choice"));
		}
		if (win) this.pinnedWindow.set(id, win);
		else this.pinnedWindow.delete(id);
	}

	private resolveProvider(a: KeyAction): Provider | undefined {
		const providers = this.ctx.board.providers();
		const pin = this.pinned.get(a.id);
		if (pin) return matchPin(providers, pin);
		const claimedIds = new Set<string>();
		for (const pinnedVal of this.pinned.values()) {
			const matched = matchPin(providers, pinnedVal);
			if (matched) claimedIds.add(matched.instanceId);
		}
		const rest = providers.filter((x) => !claimedIds.has(x.instanceId));
		const free = keysInOrder(this.actions).filter((k) => !this.pinned.has(k.id));
		return rest[free.findIndex((k) => k.id === a.id)];
	}

	private activeWindow(id: string, p: Provider): UsageWindow | undefined {
		const ws = p.usageLimits?.windows ?? [];
		if (ws.length === 0) return undefined;
		const picked = this.pinnedWindow.get(id);
		if (picked?.startsWith("group:")) {
			const target = picked.slice(6).toLowerCase();
			const matching = ws.filter((w) => windowFamilyOf(w)?.toLowerCase() === target);
			if (matching.length > 0) return [...matching].sort((a, b) => b.usedPercent - a.usedPercent)[0];
		} else if (picked) {
			const found = ws.find((w) => w.id === picked);
			if (found) return found;
		}
		return pickWindow(p);
	}

	/** A pinned key shows its provider. Other keys take the remaining providers in order, so unpinned layouts are unchanged. */
	protected draw(_i: number, a: KeyAction): string {
		const p = this.resolveProvider(a);
		if (!p) return usageKey(undefined);
		const w = this.activeWindow(a.id, p);
		const entries = this.cycleEntriesFor(a, p);
		const cycleIndex = w ? entries.findIndex((e) => e.provider.instanceId === p.instanceId && e.window.id === w.id) : -1;
		const checkedMs = p.usageLimits?.checkedAt ? Date.parse(p.usageLimits.checkedAt) : Number.NaN;
		const stale = Number.isFinite(checkedMs) && Date.now() - checkedMs > STALE_QUOTA_MS;
		return usageKey({
			name: p.displayName ?? p.instanceId,
			driver: p.driver,
			iconUrl: p.iconUrl,
			badge: badgeOf(p, w),
			remaining: w ? 100 - w.usedPercent : undefined,
			resetsAt: w?.resetsAt,
			windowTag: w ? windowTagOf(w) : undefined,
			cycleIndex: cycleIndex >= 0 ? cycleIndex : 0,
			cycleCount: entries.length,
			stale,
			refreshing: this.refreshing.has(a.id),
			tick: this.ctx.tick?.() ?? 0,
		});
	}
}

// ---------- page 2 ----------

@action({ UUID: "com.expdare.t3deck.ask" })
export class AskAction extends SlotAction {
	private shown = new Map<string, { requestId: string; questionId: string; label: string; questionIndex: number; totalQuestions: number }>();
	private progress = new Map<string, { index: number; answers: Record<string, string> }>();

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.shown.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	protected draw(i: number, a: KeyAction, count: number): string {
		this.shown.delete(a.id);
		const q = this.ctx.board.question();
		if (!q || guard.answered.has(q.request.id)) {
			if (q) this.progress.delete(q.request.id);
			return askKey(undefined, i + 1);
		}
		if (q.questions === "loading") return i === 0 ? askKey({ n: 1, note: "Loading question" }) : askKey(undefined, i + 1);
		const list = q.questions === "error" ? [] : q.questions;
		if (list.length === 0 || list.some((item) => item.multiSelect)) return i === 0 ? askKey({ n: 1, note: "Answer in T3" }) : askKey(undefined, i + 1);
		let step = this.progress.get(q.request.id);
		if (!step || step.index >= list.length) {
			step = { index: 0, answers: {} };
			this.progress.set(q.request.id, step);
		}
		const current = list[step.index];
		const header = list.length > 1 ? `${step.index + 1}/${list.length} ${current.header}` : current.header;
		const overflow = current.options.length > count;
		if (overflow && i === count - 1) return askKey({ n: i + 1, header, note: "More in T3" });
		const option = current.options[i];
		if (!option) return askKey(undefined, i + 1);
		markShown(q.request.id);
		this.shown.set(a.id, { requestId: q.request.id, questionId: current.id, label: option.label, questionIndex: step.index, totalQuestions: list.length });
		return askKey({ n: i + 1, header, text: option.label });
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
		const step = this.progress.get(q.request.id) ?? { index: 0, answers: {} };
		if (shown.questionIndex !== step.index) {
			this.ctx.refresh();
			return ev.action.showAlert();
		}
		step.answers[shown.questionId] = shown.label;
		if (step.index + 1 < shown.totalQuestions) {
			step.index += 1;
			this.progress.set(q.request.id, step);
			this.ctx.refresh();
			return;
		}
		const answers = { ...step.answers };
		this.progress.delete(q.request.id);
		await answer(this.ctx, ev, q.request.id, { type: "runtime-request.respond", threadId: q.thread.id, requestId: q.request.id, answers }, "question answer");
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

const FORCE_STOP_HOLD_MS = 1000;

@action({ UUID: "com.expdare.t3deck.stop" })
export class StopAction extends SlotAction {
	private shown = new Map<string, { threadId: string; runId: string }>();
	private holdTimers = new Map<string, NodeJS.Timeout>();

	override onWillDisappear(ev: WillDisappearEvent): void {
		const timer = this.holdTimers.get(ev.action.id);
		if (timer) clearTimeout(timer);
		this.holdTimers.delete(ev.action.id);
		this.shown.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	protected draw(_i: number, a: KeyAction): string {
		const t = this.ctx.board.chosenActiveThread();
		const phase = t ? this.ctx.board.phaseOf(t) : undefined;
		const active = !!t && !!t.activeRunId && (phase === "working" || phase === "approval" || phase === "input");
		if (active && t?.activeRunId) this.shown.set(a.id, { threadId: t.id, runId: t.activeRunId });
		else this.shown.delete(a.id);
		return stopKey(active);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const t = this.ctx.board.chosenActiveThread();
		const shown = this.shown.get(ev.action.id);
		if (!t?.activeRunId || shown?.threadId !== t.id || shown?.runId !== t.activeRunId) {
			this.ctx.refresh();
			return void ev.action.showAlert();
		}
		const prev = this.holdTimers.get(ev.action.id);
		if (prev) clearTimeout(prev);
		const target = { threadId: t.id, runId: t.activeRunId };
		const timer = setTimeout(() => {
			this.holdTimers.delete(ev.action.id);
			void this.forceStop(ev.action as unknown as KeyAction, target);
		}, this.ctx.holdMs ?? FORCE_STOP_HOLD_MS);
		timer.unref?.();
		this.holdTimers.set(ev.action.id, timer);
		try {
			await this.ctx.client.dispatch({ type: "run.interrupt", threadId: target.threadId, runId: target.runId, reason: "Stopped from Stream Deck" });
			streamDeck.logger.info("run.interrupt sent");
			await ev.action.showOk();
		} catch (e) {
			streamDeck.logger.warn(`run.interrupt failed: ${e instanceof Error ? e.message : e}`);
			await ev.action.showAlert();
		}
		this.ctx.refresh();
	}

	override onKeyUp(ev: KeyUpEvent): void {
		const timer = this.holdTimers.get(ev.action.id);
		if (timer) {
			clearTimeout(timer);
			this.holdTimers.delete(ev.action.id);
		}
	}

	private async forceStop(key: KeyAction, target: { threadId: string; runId: string }): Promise<void> {
		const live = this.ctx.client.threads.get(target.threadId);
		if (!live || live.activeRunId !== target.runId) return;
		const keyAction = key as unknown as Partial<KeyAction>;
		try {
			await this.ctx.client.forceStopThread(target.threadId, target.runId);
			streamDeck.logger.info("force stop thread sent");
			await keyAction.showOk?.();
		} catch (e) {
			streamDeck.logger.warn(`force stop failed: ${e instanceof Error ? e.message : e}`);
			await keyAction.showAlert?.();
		} finally {
			this.ctx.refresh();
		}
	}
}

/** Toggles the active thread between Default and Plan interaction modes. */
@action({ UUID: "com.expdare.t3deck.interactionmode" })
export class InteractionModeAction extends SlotAction {
	protected draw(): string {
		const t = this.ctx.board.chosenActiveThread();
		if (!t) return modeKey("interaction", undefined, this.ctx.board.chosenProjectTitle());
		return modeKey("interaction", t.interactionMode ?? "default", t.title);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const t = this.ctx.board.chosenActiveThread();
		if (!t) return ev.action.showAlert();
		const next = t.interactionMode === "plan" ? "default" : "plan";
		try {
			await this.ctx.client.setInteractionMode(t.id, next);
			streamDeck.logger.info(`interaction mode -> ${next}`);
			await ev.action.showOk();
		} catch (e) {
			streamDeck.logger.warn(`interaction mode change failed: ${e instanceof Error ? e.message : e}`);
			await ev.action.showAlert();
		} finally {
			this.ctx.refresh();
		}
	}
}

const RUNTIME_MODES: RuntimeMode[] = ["approval-required", "auto-accept-edits", "auto", "full-access"];

/** Cycles the active thread's runtime permission mode (Ask -> Edits -> Auto -> Full). */
@action({ UUID: "com.expdare.t3deck.runtimemode" })
export class RuntimeModeAction extends SlotAction {
	protected draw(): string {
		const t = this.ctx.board.chosenActiveThread();
		if (!t) return modeKey("runtime", undefined, this.ctx.board.chosenProjectTitle());
		return modeKey("runtime", t.runtimeMode ?? "approval-required", t.title);
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const t = this.ctx.board.chosenActiveThread();
		if (!t) return ev.action.showAlert();
		const curIdx = RUNTIME_MODES.indexOf(t.runtimeMode ?? "approval-required");
		const next = RUNTIME_MODES[(curIdx + 1) % RUNTIME_MODES.length];
		try {
			await this.ctx.client.setRuntimeMode(t.id, next);
			streamDeck.logger.info(`runtime mode -> ${next}`);
			await ev.action.showOk();
		} catch (e) {
			streamDeck.logger.warn(`runtime mode change failed: ${e instanceof Error ? e.message : e}`);
			await ev.action.showAlert();
		} finally {
			this.ctx.refresh();
		}
	}
}

/** How long a just-settled or just-snoozed thread stays on the key so a second press can undo it. */
const UNDO_GRACE_MS = 10_000;

/** Active thread triage: short tap settles/reopens; long press (~600 ms) snoozes 1 h / wakes. */
@action({ UUID: "com.expdare.t3deck.triage" })
export class TriageAction extends SlotAction {
	private holdTimers = new Map<string, NodeJS.Timeout>();
	private holdFired = new Set<string>();
	private pressedAt = new Map<string, number>();
	private shown = new Map<string, string>();

	override onWillDisappear(ev: WillDisappearEvent): void {
		const timer = this.holdTimers.get(ev.action.id);
		if (timer) clearTimeout(timer);
		this.holdTimers.delete(ev.action.id);
		this.holdFired.delete(ev.action.id);
		this.pressedAt.delete(ev.action.id);
		this.shown.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	protected draw(_i: number, a: KeyAction): string {
		const t = this.ctx.board.chosenActiveThread();
		if (!t) {
			this.shown.delete(a.id);
			return triageKey(undefined, this.ctx.board.chosenProjectTitle());
		}
		this.shown.set(a.id, t.id);
		const snoozed = !!t.snoozedUntil && Date.parse(t.snoozedUntil) > Date.now();
		return triageKey({ settled: t.settledOverride === "settled", snoozed, title: t.title });
	}

	override onKeyDown(ev: KeyDownEvent): void {
		const id = ev.action.id;
		const existing = this.holdTimers.get(id);
		if (existing) clearTimeout(existing);
		this.holdFired.delete(id);
		this.pressedAt.set(id, Date.now());
		const timer = setTimeout(() => {
			this.holdTimers.delete(id);
			this.holdFired.add(id);
			void this.toggleSnooze(ev.action as unknown as KeyAction);
		}, this.ctx.holdMs ?? LONG_PRESS_MS);
		timer.unref?.();
		this.holdTimers.set(id, timer);
	}

	override onKeyUp(ev: KeyUpEvent): void {
		const id = ev.action.id;
		const timer = this.holdTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			this.holdTimers.delete(id);
		}
		const down = this.pressedAt.get(id);
		this.pressedAt.delete(id);
		if (this.holdFired.delete(id)) return;
		streamDeck.logger.info(`triage tap (${down === undefined ? "no key down" : `${Date.now() - down} ms`})`);
		void this.toggleSettle(ev.action as unknown as KeyAction);
	}

	/** The thread this key is showing, if it is still the selected project's active thread. */
	private target(key: KeyAction): ThreadShell | undefined {
		const t = this.ctx.board.chosenActiveThread();
		return t && this.shown.get(key.id) === t.id ? t : undefined;
	}

	private async toggleSettle(key: KeyAction): Promise<void> {
		const t = this.target(key);
		const keyAction = key as unknown as Partial<KeyAction>;
		if (!t) {
			this.ctx.refresh();
			return void keyAction.showAlert?.();
		}
		const nextSettled = t.settledOverride !== "settled";
		try {
			await this.ctx.client.settleThread(t.id, nextSettled);
			if (nextSettled) this.ctx.board.keepVisibleFor(t.id, this.ctx.undoGraceMs ?? UNDO_GRACE_MS);
			streamDeck.logger.info(nextSettled ? "thread settled" : "thread reopened");
			await keyAction.showOk?.();
		} catch (e) {
			streamDeck.logger.warn(`thread settle failed: ${e instanceof Error ? e.message : e}`);
			await keyAction.showAlert?.();
		} finally {
			this.ctx.refresh();
		}
	}

	private async toggleSnooze(key: KeyAction): Promise<void> {
		const t = this.target(key);
		const keyAction = key as unknown as Partial<KeyAction>;
		if (!t) {
			this.ctx.refresh();
			return void keyAction.showAlert?.();
		}
		const isSnoozed = !!t.snoozedUntil && Date.parse(t.snoozedUntil) > Date.now();
		try {
			await this.ctx.client.snoozeThread(t.id, isSnoozed ? 0 : 60);
			if (!isSnoozed) this.ctx.board.keepVisibleFor(t.id, this.ctx.undoGraceMs ?? UNDO_GRACE_MS);
			streamDeck.logger.info(isSnoozed ? "thread unsnoozed" : "thread snoozed 60m");
			await keyAction.showOk?.();
		} catch (e) {
			streamDeck.logger.warn(`thread snooze failed: ${e instanceof Error ? e.message : e}`);
			await keyAction.showAlert?.();
		} finally {
			this.ctx.refresh();
		}
	}
}

/** Shows the top open threads across projects in reading order for multi-key decks (MK.2 / XL). */
@action({ UUID: "com.expdare.t3deck.thread" })
export class ThreadSlotAction extends SlotAction {
	private shown = new Map<string, { threadId: string; projectId: string }>();

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.shown.delete(ev.action.id);
		super.onWillDisappear(ev);
	}

	protected draw(i: number, a: KeyAction): string {
		const item = this.ctx.board.activeThreads()[i];
		if (!item) {
			this.shown.delete(a.id);
			return threadKey(undefined);
		}
		this.shown.set(a.id, { threadId: item.thread.id, projectId: item.thread.projectId });
		return threadKey({ title: item.thread.title, project: item.projectTitle, phase: item.phase, index: i, tick: this.ctx.tick?.() ?? 0 });
	}

	override async onKeyDown(ev: KeyDownEvent): Promise<void> {
		const target = this.shown.get(ev.action.id);
		if (!target) return ev.action.showAlert();
		try {
			await this.ctx.board.selectProject(target.projectId);
		} catch {
			streamDeck.logger.warn("Could not save selected project");
		}
		try {
			await this.ctx.client.openThread(target.threadId);
			streamDeck.logger.info("thread slot opened thread");
			await ev.action.showOk();
		} catch (err) {
			streamDeck.logger.warn(`thread slot open failed: ${err instanceof Error ? err.message : String(err)}`);
			await ev.action.showAlert();
		} finally {
			this.ctx.refresh();
		}
	}
}

type DialMode = "projects" | "usage" | "queue";
const DIAL_MODES: DialMode[] = ["projects", "usage", "queue"];

/** Stream Deck+ Encoder dial: rotate to scrub Projects / Usage / Needs You, press to act, touch strip to switch mode. */
@action({ UUID: "com.expdare.t3deck.dial" })
export class DeckDialAction extends SingletonAction {
	private last = new Map<string, string>();
	private modeById = new Map<string, DialMode>();
	private indexById = new Map<string, number>();

	constructor(private readonly ctx: Ctx) {
		super();
	}

	override async onWillAppear(ev: WillAppearEvent): Promise<void> {
		const a = ev.action as unknown as { id: string; setFeedbackLayout?: (l: string) => Promise<void> };
		await a.setFeedbackLayout?.("layouts/dial.json");
		const saved = typeof ev.payload.settings?.mode === "string" && DIAL_MODES.includes(ev.payload.settings.mode as DialMode) ? (ev.payload.settings.mode as DialMode) : "projects";
		this.modeById.set(a.id, saved);
		this.last.delete(a.id);
		this.ctx.refresh();
	}

	override onWillDisappear(ev: WillDisappearEvent): void {
		this.last.delete(ev.action.id);
		this.modeById.delete(ev.action.id);
		this.indexById.delete(ev.action.id);
	}

	override onTouchTap(ev: TouchTapEvent): void {
		const cur = this.modeById.get(ev.action.id) ?? "projects";
		const next = DIAL_MODES[(DIAL_MODES.indexOf(cur) + 1) % DIAL_MODES.length];
		this.modeById.set(ev.action.id, next);
		this.indexById.set(ev.action.id, 0);
		void (ev.action as unknown as { setSettings?: (s: JsonObject) => Promise<void> }).setSettings?.({ mode: next }).catch(() => {});
		this.ctx.refresh();
	}

	override async onDialRotate(ev: DialRotateEvent): Promise<void> {
		const ticks = ev.payload.ticks ?? 0;
		if (ticks === 0) return;
		const mode = this.modeById.get(ev.action.id) ?? "projects";
		if (mode === "projects") {
			try {
				if (ticks > 0) await this.ctx.board.cycleProject();
				else await this.ctx.board.cyclePrevious();
			} catch {
				streamDeck.logger.warn("Could not save selected project");
			}
			this.ctx.refresh();
			return;
		}
		const len = mode === "usage" ? this.usageEntries().length : this.ctx.board.needsYouQueue().length;
		if (len <= 0) return;
		const cur = this.indexById.get(ev.action.id) ?? 0;
		const next = (((cur + (ticks > 0 ? 1 : -1)) % len) + len) % len;
		this.indexById.set(ev.action.id, next);
		this.ctx.refresh();
	}

	override async onDialDown(ev: DialDownEvent): Promise<void> {
		const mode = this.modeById.get(ev.action.id) ?? "projects";
		const dialAction = ev.action as unknown as { showOk?: () => Promise<void>; showAlert?: () => Promise<void> };
		if (mode === "projects") {
			const active = this.ctx.board.activeThread();
			try {
				if (active) await this.ctx.client.openThread(active.id);
				else await this.ctx.client.focusApp();
			} catch {
				await dialAction.showAlert?.();
			}
			return;
		}
		if (mode === "usage") {
			const list = this.usageEntries();
			const entry = list[(this.indexById.get(ev.action.id) ?? 0) % Math.max(1, list.length)];
			if (!entry) return void dialAction.showAlert?.();
			try {
				await this.ctx.client.refreshProvider(entry.provider.instanceId);
				await dialAction.showOk?.();
			} catch {
				await dialAction.showAlert?.();
			} finally {
				this.ctx.refresh();
			}
			return;
		}
		const q = this.ctx.board.needsYouQueue();
		const item = q[(this.indexById.get(ev.action.id) ?? 0) % Math.max(1, q.length)];
		if (!item) return void dialAction.showAlert?.();
		try {
			await this.ctx.board.selectProject(item.thread.projectId);
			await this.ctx.client.openThread(item.thread.id);
		} catch {
			await dialAction.showAlert?.();
		} finally {
			this.ctx.refresh();
		}
	}

	render(): void {
		for (const a of this.actions as Iterable<{ id: string; setFeedback?: (f: JsonObject) => Promise<void> }>) {
			if (!a.setFeedback) continue;
			const image = dialStripImage(this.content(a.id));
			if (this.last.get(a.id) === image) continue;
			this.last.set(a.id, image);
			void a.setFeedback({ canvas: image });
		}
	}

	private usageEntries(): { provider: Provider; window: UsageWindow }[] {
		const out: { provider: Provider; window: UsageWindow }[] = [];
		for (const p of this.ctx.board.providers()) {
			const ws = p.usageLimits?.windows ?? [];
			const primary = pickWindow(p);
			const ordered = primary ? [primary, ...ws.filter((w) => w.id !== primary.id)] : ws;
			for (const w of ordered) out.push({ provider: p, window: w });
		}
		return out;
	}

	private content(id: string): Parameters<typeof dialStripImage>[0] {
		const { board } = this.ctx;
		const mode = this.modeById.get(id) ?? "projects";
		if (!board.online) return { online: false, mode, title: "T3 offline", value: "Waiting…" };
		if (mode === "projects") {
			const cur = board.current();
			if (!cur) return { online: true, mode: "Project", title: "No open threads", value: "Idle", accent: "#A2ACB9" };
			const active = board.activeThread();
			const phase = active ? board.phaseOf(active) : "idle";
			const accent = phase === "approval" || phase === "input" ? "#F5A524" : phase === "working" ? "#3B82F6" : phase === "done" ? "#2BB673" : "#A2ACB9";
			const todo = board.todo();
			return {
				online: true,
				mode: "Project",
				title: cur.project.title,
				value: todo && todo.total ? `${todo.done}/${todo.total} steps` : active?.title ?? "Idle",
				sub: cur.needsYou ? "Needs you" : phase,
				accent,
				pct: todo && todo.total ? Math.round((todo.done / todo.total) * 100) : undefined,
				badge: board.othersNeedingYou() > 0 ? `+${board.othersNeedingYou()}` : undefined,
			};
		}
		if (mode === "usage") {
			const list = this.usageEntries();
			if (list.length === 0) return { online: true, mode: "Usage", title: "No quotas", value: "n/a", accent: "#A2ACB9" };
			const entry = list[(this.indexById.get(id) ?? 0) % list.length];
			const rem = Math.round(100 - entry.window.usedPercent);
			const accent = rem > 50 ? "#2BB673" : rem > 20 ? "#F5A524" : "#C8102E";
			return {
				online: true,
				mode: "Usage",
				title: entry.provider.displayName ?? entry.provider.instanceId,
				value: `${rem}% · ${windowTagOf(entry.window)}`,
				accent,
				pct: rem,
				badge: badgeOf(entry.provider, entry.window),
			};
		}
		const q = board.needsYouQueue();
		if (q.length === 0) return { online: true, mode: "Queue", title: "All clear", value: "0 waiting", sub: "Touch to switch mode", accent: "#2BB673" };
		const idx = (this.indexById.get(id) ?? 0) % q.length;
		const item = q[idx];
		return {
			online: true,
			mode: "Queue",
			title: item.thread.title,
			value: KIND_LABEL[item.request.kind] ?? item.request.kind,
			sub: `${idx + 1} of ${q.length} waiting`,
			accent: "#F5A524",
			badge: String(q.length),
		};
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
		const tick = this.ctx.tick?.() ?? 0;
		if (!board.online) return { online: false, tone: "idle", line: "", tick };
		const curId = board.current()?.project.id;
		const others = board.needsYouQueue().filter((w) => w.thread.projectId !== curId && !guard.answered.has(w.request.id));
		const otherWaiting = others.length;
		const otherTitle = others.length ? board.projects().find((p) => p.project.id === others[0].thread.projectId)?.project.title : undefined;
		const otherSub = otherTitle ? `${otherTitle} needs you` : undefined;
		const approval = board.approval();
		if (approval && !guard.answered.has(approval.request.id)) {
			return { online: true, tone: "alert", line: `Approve? ${KIND_LABEL[approval.request.kind] ?? approval.request.kind}`, sub: approval.thread.title, tick };
		}
		const q = board.question();
		if (q && !guard.answered.has(q.request.id)) {
			return { online: true, tone: "alert", line: "Question waiting", sub: q.thread.title, tick };
		}
		const active = board.activeThread();
		if (!active) return { online: true, tone: "idle", line: board.current()?.project.title ?? "No open threads", sub: otherSub, otherWaiting, tick };
		const phase = board.phaseOf(active);
		const todo = board.todo();
		const tone = phase === "working" ? "working" : phase === "done" ? "done" : phase === "approval" || phase === "input" ? "alert" : "idle";
		if (todo && todo.total) return { online: true, tone, line: todo.current ?? (todo.done >= todo.total ? "All steps done" : active.title), done: todo.done, total: todo.total, otherWaiting, tick };
		const word = { working: "Working", done: "Done", error: "Error", stopped: "Stopped", idle: "Idle", approval: "Needs approval", input: "Has a question" }[phase];
		return { online: true, tone, line: active.title, sub: otherSub ?? `${word} · ${board.current()?.project.title ?? ""}`, otherWaiting, tick };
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

/** Matches an exact provider instanceId first, falling back to driver only for legacy pins. */
function matchPin(providers: Provider[], pin: string): Provider | undefined {
	return providers.find((x) => x.instanceId === pin) ?? providers.find((x) => x.driver === pin);
}

/** True when two sibling provider instances share the same authenticated account (e.g. Claude and ClaudeAPI). */
function isSameAccount(a: Provider, b: Provider): boolean {
	const ea = a.auth?.email?.trim().toLowerCase();
	const eb = b.auth?.email?.trim().toLowerCase();
	if (!ea || !eb || ea !== eb) return false;
	const wa = a.auth?.workspaceId?.trim();
	const wb = b.auth?.workspaceId?.trim();
	return !wa || !wb || wa === wb;
}

const PERIOD_PART_RE = /^(?:weekly|session|monthly|daily|rolling|overall|total|auto|\d+\s*-?\s*(?:h|hr|hrs|hour|hours|d|day|days|m|min|mins|minute|minutes|wk|mo))$/i;

function windowFamilyOf(w: UsageWindow): string | undefined {
	if (!w.label.includes("·")) return undefined;
	const parts = w.label
		.split("·")
		.map((s) => s.trim())
		.filter(Boolean);
	return parts.find((p) => !PERIOD_PART_RE.test(p));
}

function shortFamilyName(family: string): string {
	if (/^gemini(?:\s+models)?$/i.test(family)) return "Gemini";
	if (/^claude\s+and\s+gpt(?:\s+models)?$/i.test(family)) return "3P";
	return family.replace(/\s+models$/i, "").trim();
}

function windowOptionsFor(p: Provider): { value: string; label: string }[] {
	const ws = p.usageLimits?.windows ?? [];
	const counts = new Map<string, number>();
	for (const w of ws) {
		const fam = windowFamilyOf(w);
		if (fam) counts.set(fam, (counts.get(fam) ?? 0) + 1);
	}
	const groups: { value: string; label: string }[] = [];
	for (const [fam, n] of counts) {
		if (n >= 2) {
			const shortLabel = /^claude\s+and\s+gpt(?:\s+models)?$/i.test(fam) ? "Claude & GPT" : shortFamilyName(fam);
			groups.push({ value: `group:${fam}`, label: `${shortLabel} (Auto)` });
		}
	}
	return [...groups, ...ws.map((w) => ({ value: w.id, label: w.label }))];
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
	const family = windowFamilyOf(w);
	if (family) {
		const prefix = shortFamilyName(family);
		if (prefix && prefix.toLowerCase() !== dur.toLowerCase()) return `${prefix} ${dur}`;
	} else if (w.modelIds?.length) {
		const prefix = shortFamilyName(w.label.split("·")[0].trim());
		if (prefix && prefix.toLowerCase() !== dur.toLowerCase()) return `${prefix} ${dur}`;
	}
	return dur;
}

/** Distinguishes sibling accounts (Codex Pro/Plus, Codex #1/2, ClaudeAPI) and Antigravity buckets (GEM/3P). */
function badgeOf(p: Provider, w?: UsageWindow): string | undefined {
	if (p.driver === "antigravity" && w) {
		if (/gemini/i.test(w.id) || /gemini/i.test(w.label)) return "GEM";
		if (/^3p\b/i.test(w.id) || /claude\s+and\s+gpt/i.test(w.label)) return "3P";
	}
	const name = (p.displayName ?? "").replace(/[\uFE0F\u20E3]/g, "").trim();
	const digit = name.match(/(?:\s|#)(\d+)$/)?.[1];
	if (digit) return digit;
	if (/\bplus\b/i.test(name) || /(?:^|[_-])plus$/i.test(p.instanceId)) return "PLUS";
	if (/\bpro\b/i.test(name) || /(?:^|[_-])pro$/i.test(p.instanceId)) return "PRO";
	if (/api$/i.test(name) || /(?:^|[_-])api$/i.test(p.instanceId)) return "API";
	return undefined;
}
