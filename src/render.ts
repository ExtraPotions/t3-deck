import type { Phase } from "./board";
import { LOGOS } from "./logos";
import { FOCUS_ICON_PNG } from "./focus-icon";

// Key art, 144×144 SVG. Slate base with crimson accents to match the desktop theme.
const C = {
	bg: "#1A1E24",
	bgDeep: "#111418",
	bgCard: "#0D1015",
	track: "#2A3038",
	dim: "#3A414C",
	muted: "#A2ACB9",
	text: "#FFFFFF",
	crimson: "#C8102E",
	green: "#2BB673",
	amber: "#F5A524",
	amberSoft: "#FCD34D",
	blue: "#3B82F6",
};

// ---------- keys ----------

// Every key follows the Usage key's layout: the border is a status ring (grey track when idle, full colour when the key
// needs you or is active), a mark sits at the top (y≈48), one large line below it (y≈101), and an optional caption (y≈123).

export function offlineKey(): string {
	return svg(frame(C.bg) + ring() + glyph("plug", 72, 54, 44, C.dim) + label(72, 112, "T3 offline", 16, C.muted, 700));
}

export function needsYouKey(count: number, tick = 0): string {
	const color = count ? C.amber : C.muted;
	const wash = count ? tint(C.amber, pulse(tick, 0.08, 0.2)) : "";
	return svg(frame(C.bg) + wash + ring(count ? color : undefined) + glyph("alert", 72, 48, 46, color) + label(72, 111, String(count), 32, color, 800));
}

export function projectKey(p: { title: string; index: number; count: number; needsYou: boolean; others: number; direction?: "prev" | "next" }): string {
	const lines = wrap(p.title, 11).slice(0, 2);
	const title = lines.map((l, i) => label(72, (lines.length === 1 ? 98 : 88) + i * 21, l, 19, C.text, 700)).join("");
	const mark = glyph(p.direction === "prev" ? "projectPrev" : p.direction === "next" ? "projectNext" : "folder", 72, 43, 50, C.text);
	return svg(frame(C.bg) + ring(p.needsYou ? C.amber : undefined) + mark + title + dotsRow(p.index, p.count, 126) + countBadge(p.others));
}

/** The todo plan fills the ring like a usage gauge; its colour is the thread's phase. */
export function progressKey(t: { done: number; total: number; current?: string } | undefined, phase: Phase | undefined, tick = 0): string {
	const look = phaseLook(phase);
	const working = phase === "working";
	if (!t) {
		const active = phase !== undefined && phase !== "idle" && phase !== "stopped";
		const border = working ? borderSweep(tick, look.color) : ring(active ? look.color : undefined);
		const wash = working ? tint(look.color, pulse(tick, 0.06, 0.14)) : "";
		return svg(frame(C.bg) + wash + border + glyph("checklist", 72, 50, 52, active ? look.color : C.muted) + label(72, 110, look.text, 17, active ? C.text : C.muted, 700));
	}
	const pct = t.total ? t.done / t.total : 0;
	const color = pct >= 1 ? C.green : phase === "approval" || phase === "input" ? C.amber : phase === "error" ? C.crimson : C.blue;
	const step = t.current ?? (pct >= 1 ? "All done" : "");
	const wash = working ? tint(color, pulse(tick, 0.05, 0.13)) : "";
	return svg(
		frame(C.bg) +
			wash +
			borderGauge(pct, color) +
			glyph("checklist", 72, 43, 44, color) +
			label(72, 95, `${t.done}/${t.total}`, 28, C.text, 800) +
			label(72, 122, ellipsis(step, 13), 13, C.muted, 600),
	);
}

/** Waiting: a breathing tint and full ring in the decision's colour. Nothing waiting: a dim mark on a grey ring. */
export function answerKey(decision: "accept" | "decline", w: { kind: string; title: string } | undefined, online: boolean, tick = 0): string {
	const icon = decision === "accept" ? "approve" : "deny";
	const color = decision === "accept" ? C.green : C.crimson;
	if (!online || !w) return svg(frame(C.bg) + ring() + glyph(icon, 72, 72, 64, C.muted));
	return svg(
		frame(C.bg) +
			tint(color, pulse(tick, 0.1, 0.22)) +
			ring(color) +
			glyph(icon, 72, 46, 52, color) +
			label(72, 98, ellipsis(w.kind, 13), w.kind.length > 9 ? 16 : 19, C.text, 700) +
			label(72, 122, ellipsis(w.title, 15), 14, C.muted, 600),
	);
}

export function usageKey(
	p:
		| {
				name: string;
				driver: string;
				iconUrl?: string;
				badge?: string;
				remaining?: number;
				resetsAt?: string;
				windowTag?: string;
				cycleIndex?: number;
				cycleCount?: number;
				stale?: boolean;
				refreshing?: boolean;
				tick?: number;
		  }
		| undefined,
): string {
	if (!p) return svg(frame(C.bg) + borderGauge(0, C.track) + label(72, 80, "—", 22, C.muted));
	const r = p.remaining;
	const color = r === undefined ? C.dim : r > 50 ? C.green : r > 20 ? C.amber : C.crimson;
	const hasDots = (p.cycleCount ?? 0) > 1;
	const rawCaption = p.refreshing
		? "Refreshing…"
		: p.windowTag && p.resetsAt
			? ellipsis(`${p.windowTag} · ${shortReset(p.resetsAt)}`, 16)
			: p.windowTag
				? ellipsis(p.windowTag, 16)
				: p.resetsAt
					? resetLabel(p.resetsAt)
					: "";
	const captionFill = p.refreshing ? C.blue : p.stale ? C.amberSoft : C.muted;
	const dots = hasDots ? miniDotsRow(p.cycleIndex ?? 0, p.cycleCount!, 20) : "";
	const center =
		dots +
		logoMark(p.driver, 72, hasDots ? 51 : 46, hasDots ? 40 : 44, p.badge, p.iconUrl) +
		(r === undefined ? label(72, 99, "n/a", 24, C.muted, 700) : label(72, 101, `${Math.round(r)}%`, 28, C.text, 800)) +
		(rawCaption ? label(72, 124, rawCaption, 14, captionFill, 600) : "");
	if (p.refreshing) return svg(frame(C.bg) + tint(C.blue, 0.1) + borderSweep(p.tick ?? 0, C.blue) + center);
	// Out of quota: the whole key turns red, with a full red border.
	if (r !== undefined && Math.round(r) <= 0) return svg(frame("#5C0E1C") + borderGauge(1, C.crimson) + center);
	return svg(frame(C.bg) + borderGauge(r === undefined ? 0 : r / 100, color) + center);
}

/** The status ring: grey track when `color` is undefined, otherwise a full ring in that colour. */
function ring(color?: string): string {
	return borderGauge(color ? 1 : 0, color ?? C.track);
}

/** A faint wash of `color` inside the ring, for keys that are waiting on you or active. */
function tint(color: string, opacity = 0.14): string {
	return `<rect x="10" y="10" width="124" height="124" rx="14" fill="${color}" opacity="${opacity.toFixed(2)}"/>`;
}

/** Smooth 8-step breathing wave between min and max. */
function pulse(tick: number, min: number, max: number): number {
	const t = ((tick % 8) + 8) % 8;
	return min + (max - min) * (0.5 - 0.5 * Math.cos((t * Math.PI) / 4));
}

/** An orbiting comet arc along the rounded border for active work or live refresh. */
function borderSweep(tick: number, color: string, arcFrac = 0.24): string {
	const x = 6, y = 6, s = 132, rad = 17, sw = 8;
	const d = `M ${72} ${y} H ${x + s - rad} A ${rad} ${rad} 0 0 1 ${x + s} ${y + rad} V ${y + s - rad} A ${rad} ${rad} 0 0 1 ${x + s - rad} ${y + s} H ${x + rad} A ${rad} ${rad} 0 0 1 ${x} ${y + s - rad} V ${y + rad} A ${rad} ${rad} 0 0 1 ${x + rad} ${y} Z`;
	const perimeter = 4 * (s - 2 * rad) + 2 * Math.PI * rad;
	const arc = perimeter * arcFrac;
	const step = ((tick % 12) + 12) % 12;
	const offset = -(perimeter * (step / 12));
	const track = `<path d="${d}" fill="none" stroke="${C.track}" stroke-width="${sw}"/>`;
	return track + `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${arc.toFixed(1)} ${(perimeter - arc).toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>`;
}

/** Amber count in the top-right corner, e.g. other projects waiting. Nothing when zero. */
function countBadge(n: number): string {
	if (n <= 0) return "";
	return `<rect x="98" y="18" width="28" height="28" rx="8" fill="${C.amber}"/>` + label(112, 38, String(n), 17, C.bg, 800);
}

/** Option number in the top-left corner. */
function numberBadge(n: number, fill: string): string {
	return glyph("reply", 34, 34, 36, fill) + label(34, 37, String(n), 17, C.text, 800);
}

/** A gauge drawn along the key's own rounded border, filling clockwise from the top centre. */
function borderGauge(frac: number, color: string): string {
	const x = 6, y = 6, s = 132, rad = 17, sw = 8;
	const d = `M ${72} ${y} H ${x + s - rad} A ${rad} ${rad} 0 0 1 ${x + s} ${y + rad} V ${y + s - rad} A ${rad} ${rad} 0 0 1 ${x + s - rad} ${y + s} H ${x + rad} A ${rad} ${rad} 0 0 1 ${x} ${y + s - rad} V ${y + rad} A ${rad} ${rad} 0 0 1 ${x + rad} ${y} Z`;
	const perimeter = 4 * (s - 2 * rad) + 2 * Math.PI * rad;
	const track = `<path d="${d}" fill="none" stroke="${C.track}" stroke-width="${sw}"/>`;
	if (frac <= 0) return track;
	if (frac >= 0.999) return track + `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
	const len = Math.max(4, perimeter * frac);
	return track + `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${len.toFixed(1)} ${(perimeter + 10).toFixed(1)}"/>`;
}

export function planKey(p: { driver: string; badge?: string; plan: string; authed: boolean } | undefined): string {
	if (!p) return svg(frame(C.bg) + ring() + label(72, 80, "—", 22, C.muted));
	const lines = wrap(p.plan, 13).slice(0, 2);
	const text = lines.map((l, i) => label(72, 104 + i * 19, l, 16, C.text, 700)).join("");
	return svg(frame(C.bg) + ring(p.authed ? undefined : C.amber) + logoMark(p.driver, 72, 50, 52, p.badge) + text);
}

/** An answerable option: amber ring, number badge, the option centred and the question's header as the caption. */
export function askKey(o: { n: number; header?: string; text?: string; note?: string } | undefined, n = 1): string {
	if (!o || (!o.text && !o.note)) return svg(frame(C.bg) + ring() + glyph("reply", 72, 72, 66, C.muted) + label(72, 79, String(o?.n ?? n), 29, C.text, 800));
	const live = !!o.text;
	const lines = wrap(o.text ?? o.note!, 11).slice(0, 3);
	// Three lines start lower and run smaller, so they clear the number badge and the caption.
	const three = lines.length === 3;
	const top = three ? 64 : 74 - (lines.length - 1) * 10;
	const size = live ? (three ? 16 : 18) : 14;
	const text = lines.map((l, i) => label(72, top + i * (three ? 19 : 21), l, size, live ? C.text : C.muted, live ? 700 : 500)).join("");
	const head = o.header ? label(72, 124, ellipsis(o.header, 14), 14, C.muted, 600) : "";
	return svg(frame(C.bg) + ring(live ? C.amber : undefined) + numberBadge(o.n, live ? C.amber : C.dim) + text + head);
}

export function focusKey(): string {
	return svg(frame(C.bg) + ring() +
		`<rect x="33" y="29" width="67" height="65" rx="7" fill="none" stroke="${C.muted}" stroke-width="4"/>` +
		`<rect x="47" y="43" width="67" height="65" rx="9" fill="${C.bgDeep}" stroke="${C.text}" stroke-width="4"/>` +
		`<image href="${FOCUS_ICON_PNG}" x="53" y="49" width="55" height="55"/>`);
}

export function stopKey(working: boolean): string {
	if (!working) return svg(frame(C.bg) + ring() + glyph("stopSign", 72, 72, 62, C.muted));
	return svg(frame(C.bg) + tint(C.crimson) + ring(C.crimson) + glyph("stopSign", 72, 52, 56, C.crimson) + label(72, 110, "Stop", 19, C.text, 700));
}

/** Toggles for the active thread's interaction mode (Plan / Default) or runtime permission mode. */
export function modeKey(kind: "interaction" | "runtime", value: string | undefined, subtitle?: string): string {
	if (!value) return idleThreadKey(kind === "interaction" ? "plan" : "shield", kind === "interaction" ? "Mode" : "Access", subtitle);
	if (kind === "interaction") {
		const isPlan = value === "plan";
		const color = isPlan ? "#8B5CF6" : C.muted;
		return svg(
			frame(C.bg) +
				(isPlan ? tint("#8B5CF6", 0.16) : "") +
				ring(isPlan ? "#8B5CF6" : undefined) +
				glyph("plan", 72, 46, 48, isPlan ? "#A78BFA" : C.text) +
				label(72, 99, isPlan ? "Plan" : "Default", 22, C.text, 800) +
				(subtitle ? label(72, 123, ellipsis(subtitle, 15), 13.5, C.muted, 600) : ""),
		);
	}
	const looks: Record<string, { label: string; color: string; tintOp: number }> = {
		"approval-required": { label: "Ask", color: C.amber, tintOp: 0.14 },
		"auto-accept-edits": { label: "Edits", color: C.blue, tintOp: 0.14 },
		auto: { label: "Auto", color: C.green, tintOp: 0.14 },
		"full-access": { label: "Full", color: C.crimson, tintOp: 0.18 },
	};
	const look = looks[value] ?? { label: ellipsis(value, 8), color: C.muted, tintOp: 0 };
	return svg(
		frame(C.bg) +
			(look.tintOp ? tint(look.color, look.tintOp) : "") +
			ring(look.color) +
			glyph("shield", 72, 46, 48, look.color) +
			label(72, 99, look.label, 22, C.text, 800) +
			(subtitle ? label(72, 123, ellipsis(subtitle, 15), 13.5, C.muted, 600) : ""),
	);
}

/** A thread key with no thread to act on: grey mark and word, with the chosen project it waits on as the caption. */
function idleThreadKey(icon: string, word: string, project?: string): string {
	return svg(frame(C.bg) + ring() + glyph(icon, 72, 46, 48, C.dim) + label(72, 99, word, 20, C.muted, 800) + (project ? label(72, 123, ellipsis(project, 15), 13.5, C.muted, 600) : ""));
}

/** Thread triage key: short tap settles/reopens, long press snoozes/wakes. */
export function triageKey(t: { settled: boolean; snoozed: boolean; title?: string } | undefined, project?: string): string {
	if (!t) return idleThreadKey("triage", "Settle", project);
	const color = t.snoozed ? C.amber : t.settled ? C.green : C.muted;
	const word = t.snoozed ? "Snoozed" : t.settled ? "Settled" : "Settle";
	return svg(
		frame(C.bg) +
			(t.snoozed || t.settled ? tint(color, 0.14) : "") +
			ring(t.snoozed || t.settled ? color : undefined) +
			glyph("triage", 72, 46, 48, t.snoozed || t.settled ? color : C.text) +
			label(72, 99, word, 20, C.text, 800) +
			(t.title ? label(72, 123, ellipsis(t.title, 15), 13.5, C.muted, 600) : ""),
	);
}

/** Direct thread tile for multi-key decks (MK.2 / XL): shows live phase, title, and project. */
export function threadKey(t: { title: string; project: string; phase: Phase; index: number; tick?: number } | undefined): string {
	if (!t) return svg(frame(C.bg) + ring() + glyph("thread", 72, 54, 46, C.dim) + label(72, 110, "Empty", 15, C.muted, 600));
	const look = phaseLook(t.phase);
	const tick = t.tick ?? 0;
	const waiting = t.phase === "approval" || t.phase === "input";
	const working = t.phase === "working";
	const active = waiting || working || t.phase === "error" || t.phase === "done";
	const border = working ? borderSweep(tick, look.color) : ring(active ? look.color : undefined);
	const wash = waiting ? tint(look.color, pulse(tick, 0.1, 0.22)) : working ? tint(look.color, pulse(tick, 0.05, 0.13)) : "";
	const lines = wrap(t.title, 11).slice(0, 2);
	const titleSvg = lines.map((l, i) => label(72, (lines.length === 1 ? 82 : 73) + i * 20, l, 17, C.text, 700)).join("");
	const badge = `<rect x="18" y="18" width="24" height="22" rx="5" fill="${active ? look.color : C.track}"/>` + label(30, 34, String(t.index + 1), 13, active ? C.bgDeep : C.muted, 800);
	return svg(frame(C.bg) + wash + border + badge + titleSvg + label(72, 123, ellipsis(t.project, 15), 13.5, C.muted, 600));
}

// ---------- pieces ----------

function frame(fill: string): string {
	return `<rect x="2" y="2" width="140" height="140" rx="20" fill="${fill}"/>`;
}

function label(x: number, y: number, s: string, size: number, fill: string, weight = 600, opacity = 1): string {
	const op = opacity < 1 ? ` opacity="${opacity}"` : "";
	return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="middle" fill="${fill}"${op}>${esc(s)}</text>`;
}

function dotsRow(index: number, count: number, y: number): string {
	if (count <= 1) return "";
	if (count > 8) return label(72, y + 4, `${index + 1}/${count}`, 14, C.muted, 700);
	const gap = 12;
	const start = 72 - ((count - 1) * gap) / 2;
	return Array.from({ length: count }, (_, i) => `<circle cx="${start + i * gap}" cy="${y}" r="${i === index ? 4.5 : 3}" fill="${i === index ? C.text : C.dim}"/>`).join("");
}

/** Compact cycle-position dots for multi-bucket Usage keys. */
function miniDotsRow(index: number, count: number, y: number): string {
	if (count <= 1) return "";
	if (count > 7) return label(72, y + 4, `${index + 1}/${count}`, 11, C.muted, 700);
	const gap = 10;
	const start = 72 - ((count - 1) * gap) / 2;
	return Array.from({ length: count }, (_, i) => `<circle cx="${start + i * gap}" cy="${y}" r="${i === index ? 3.2 : 2.1}" fill="${i === index ? C.text : "#4A5362"}"/>`).join("");
}

/** Provider mark centred at (cx, cy). When a badge is given (PRO, PLUS, GEM, 3P, API), sets logo and readable word tag side by side. */
function logoMark(driver: string, cx: number, cy: number, size: number, badge?: string, iconUrl?: string): string {
	const drawIcon = (icx: number, icy: number, isize: number): string => {
		// Embedded pictures only: a remote address would be fetched on every redraw and tell that server about this PC.
		const safeUrl = iconUrl && /^data:image\//i.test(iconUrl) ? iconUrl : undefined;
		const key = ({
			claudeAgent: "claude",
			cursor: "cursor",
			codex: "openai",
			antigravity: "antigravity",
			opencode: "opencode",
			acpRegistry: "copilot",
			kiro: "kiro",
			grok: "grok",
			muse: "muse",
			pi: "pi",
			fx: "fx",
		} as Record<string, string>)[driver];
		if (!key && safeUrl) {
			const ox = icx - isize / 2;
			const oy = icy - isize / 2;
			return `<image href="${esc(safeUrl)}" x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${isize}" height="${isize}"/>`;
		}
		if (!key) return label(icx, icy + isize * 0.3, driver.slice(0, 2).toUpperCase(), isize * 0.8, C.text, 800);
		const logo = LOGOS[key];
		const [vx, vy, vw, vh] = logo.vb;
		const s = isize / Math.max(vw, vh);
		const ox = icx - (vw * s) / 2;
		const oy = icy - (vh * s) / 2;
		return `<g transform="translate(${ox.toFixed(2)} ${oy.toFixed(2)}) scale(${s.toFixed(5)}) translate(${-vx} ${-vy})" fill="${logo.fill}">${logo.inner}</g>`;
	};
	if (!badge) return drawIcon(cx, cy, size);
	const iconSize = Math.min(38, Math.round(size * 0.82));
	const bh = 28;
	const fontSize = badge.length > 4 ? 14 : 16;
	const bw = Math.min(68, Math.max(30, badge.length * (fontSize * 0.68) + 16));
	const gap = 7;
	const totalW = iconSize + gap + bw;
	const startX = Math.max(15, cx - totalW / 2);
	const iconCx = startX + iconSize / 2;
	const bx = startX + iconSize + gap;
	const by = cy - bh / 2;
	return (
		drawIcon(iconCx, cy, iconSize) +
		`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh}" rx="6" fill="${C.crimson}"/>` +
		label(bx + bw / 2, by + bh * 0.71, badge, fontSize, C.text, 800)
	);
}

function glyph(name: string, cx: number, cy: number, size: number, color: string): string {
	const s = size / 24;
	const t = `transform="translate(${(cx - size / 2).toFixed(2)} ${(cy - size / 2).toFixed(2)}) scale(${s.toFixed(4)})"`;
	const line = (w: number) => `fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
	const stroke = line(2.4);
	switch (name) {
		case "reply":
			return `<g ${t}><path d="M5 3h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" fill="${color}" opacity="0.16"/><path d="M5 3h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" ${line(1.8)}/></g>`;
		case "approve":
		case "deny": {
			const symbol = name === "approve" ? "M6.5 12l3.5 3.5 7.5-7.5" : "M8 8l8 8M16 8l-8 8";
			return `<g ${t}><rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="${color}" opacity="0.16"/><rect x="2.5" y="2.5" width="19" height="19" rx="5" ${line(1.8)}/><path d="${symbol}" ${line(2.8)}/></g>`;
		}
		case "checklist":
			return `<g ${t}><path d="M10 5h10M10 12h10M10 19h10" ${line(2.2)}/><path d="M2.5 5l1.5 1.5 3-3" ${line(2)}/><rect x="2.5" y="10" width="4" height="4" rx="1" ${line(1.6)}/><rect x="2.5" y="17" width="4" height="4" rx="1" ${line(1.6)}/></g>`;
		case "stopSign":
			return `<g ${t}><path d="M7.5 2.5h9l5 5v9l-5 5h-9l-5-5v-9Z" fill="${color}" opacity="0.16"/><path d="M7.5 2.5h9l5 5v9l-5 5h-9l-5-5v-9Z" ${line(1.8)}/><rect x="8" y="8" width="8" height="8" rx="1" fill="${color}"/></g>`;
		case "projectNext":
		case "projectPrev": {
			const arrow = name === "projectPrev" ? "M15 11l-4 4 4 4M11 15h9" : "M16 11l4 4-4 4M11 15h9";
			return `<g ${t}><path d="M3 18V5.5A1.5 1.5 0 0 1 4.5 4H9l2 3h8.5A1.5 1.5 0 0 1 21 8.5V9H9v11H5a2 2 0 0 1-2-2Z" fill="${C.muted}"/><path d="${arrow}" ${line(2.6)}/></g>`;
		}
		case "folder":
			return `<g ${t}><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2 2.5h7.5A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" fill="${color}"/></g>`;
		case "alert":
			return `<g ${t}><circle cx="12" cy="12" r="10" ${stroke}/><path d="M12 7v6" ${stroke}/><circle cx="12" cy="16.8" r="1.1" fill="${color}"/></g>`;
		case "plug":
			return `<g ${t}><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" ${stroke}/></g>`;
		case "plan":
			return `<g ${t}><rect x="4" y="3" width="16" height="18" rx="3" fill="${color}" opacity="0.16"/><rect x="4" y="3" width="16" height="18" rx="3" ${line(1.9)}/><path d="M8 8h8M8 12h8M8 16h5" ${line(2)}/></g>`;
		case "shield":
			return `<g ${t}><path d="M12 3 5 6v5.5c0 4.6 3 8.1 7 9.5 4-1.4 7-4.9 7-9.5V6l-7-3Z" fill="${color}" opacity="0.18"/><path d="M12 3 5 6v5.5c0 4.6 3 8.1 7 9.5 4-1.4 7-4.9 7-9.5V6l-7-3Z" ${line(2)}/><path d="M9.2 12.2 11 14l4-4" ${line(2.2)}/></g>`;
		case "triage":
			return `<g ${t}><rect x="3" y="4" width="18" height="16" rx="3" fill="${color}" opacity="0.16"/><rect x="3" y="4" width="18" height="16" rx="3" ${line(1.9)}/><path d="M3 13h5l2 3h4l2-3h5" ${line(2)}/></g>`;
		case "thread":
			return `<g ${t}><rect x="3" y="4" width="18" height="15" rx="3" fill="${color}" opacity="0.16"/><rect x="3" y="4" width="18" height="15" rx="3" ${line(1.9)}/><path d="M7 9h10M7 13h6" ${line(2)}/></g>`;
		default:
			return "";
	}
}

function phaseLook(phase: Phase | undefined): { color: string; text: string } {
	switch (phase) {
		case "approval":
			return { color: C.amber, text: "Needs approval" };
		case "input":
			return { color: C.amber, text: "Has a question" };
		case "working":
			return { color: C.blue, text: "Working" };
		case "done":
			return { color: C.green, text: "Done" };
		case "error":
			return { color: C.crimson, text: "Error" };
		case "stopped":
			return { color: C.muted, text: "Stopped" };
		default:
			return { color: C.dim, text: "Idle" };
	}
}

function shortReset(iso: string): string {
	const d = new Date(iso);
	const hours = (d.getTime() - Date.now()) / 3_600_000;
	if (hours < 0) return "resetting";
	if (hours < 24) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
	return d.toLocaleDateString("en-US", { weekday: "short" });
}

function resetLabel(iso: string): string {
	const s = shortReset(iso);
	return s === "resetting" ? s : `resets ${s}`;
}

function svg(inner: string): string {
	const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144" font-family="Segoe UI, Arial, sans-serif">${inner}</svg>`;
	return `data:image/svg+xml;charset=utf8,${encodeURIComponent(doc)}`;
}

function wrap(text: string, width: number): string[] {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const out: string[] = [];
	let line = "";
	for (const w of words) {
		const piece = w.length > width ? w.slice(0, width - 1) + "…" : w;
		if (!line) line = piece;
		else if ((line + " " + piece).length <= width) line += " " + piece;
		else {
			out.push(line);
			line = piece;
		}
	}
	if (line) out.push(line);
	return out;
}

function ellipsis(s: string, n: number): string {
	return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function esc(s: string): string {
	return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

// ---------- Neo info bar (232×50) ----------

export function infobarImage(i: { online: boolean; tone: "alert" | "working" | "done" | "idle"; line: string; sub?: string; done?: number; total?: number; otherWaiting?: number; tick?: number }): string {
	const now = new Date();
	const time = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
	const day = now.toLocaleDateString("en-US", { weekday: "short", day: "numeric" });
	const tick = i.tick ?? 0;
	const isAlert = i.online && i.tone === "alert";
	const isWorking = i.online && i.tone === "working";
	const accent = !i.online ? C.dim : isAlert ? C.amber : isWorking ? C.blue : i.tone === "done" ? C.green : C.muted;
	const bg = isAlert ? "#35230A" : i.online ? "#14181E" : "#10141A";
	const cardBg = isAlert ? "#241706" : C.bgCard;
	const cardStroke = isAlert ? "#5C3D12" : "#252C36";
	const hasBadge = i.online && (i.otherWaiting ?? 0) > 0 && !isAlert;
	const left = (s: string, x: number, y: number, size: number, fill: string, weight = 600) => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(s)}</text>`;
	const railOp = isAlert || isWorking ? pulse(tick, 0.55, 1) : 0.85;
	const dotR = isAlert || isWorking ? pulse(tick, 3.8, 4.9) : 4;
	const halo = isAlert || isWorking ? `<circle cx="17" cy="16" r="${(dotR + 3.2).toFixed(1)}" fill="${accent}" opacity="${pulse(tick, 0.14, 0.34).toFixed(2)}"/>` : "";
	const titleClipW = hasBadge ? 131 : 154;
	let body =
		`<defs><clipPath id="ibTitle"><rect x="11" y="0" width="${titleClipW}" height="28"/></clipPath><clipPath id="ibSub"><rect x="11" y="26" width="154" height="24"/></clipPath></defs>` +
		`<rect x="3" y="5" width="4" height="40" rx="2" fill="${accent}" opacity="${railOp.toFixed(2)}"/>` +
		halo +
		`<circle cx="17" cy="16" r="${dotR.toFixed(1)}" fill="${accent}"/>` +
		`<g clip-path="url(#ibTitle)">${left(ellipsis(i.online ? i.line : "T3 offline", hasBadge ? 13 : 16), 27, 21, 14, C.text, 700)}</g>`;
	if (hasBadge) {
		body += `<rect x="144" y="6" width="20" height="19" rx="4" fill="${C.amber}"/>` + label(154, 20, String(i.otherWaiting), 13, C.bgDeep, 800);
	}
	if (i.online && i.total) {
		const pct = Math.min(1, (i.done ?? 0) / i.total);
		const barW = 110;
		const fillW = pct > 0 ? Math.max(8, barW * pct) : 0;
		const fillCol = pct >= 1 ? C.green : isAlert ? C.amber : isWorking ? C.blue : C.crimson;
		let sheen = "";
		if (isWorking && fillW > 14) {
			const sx = 13 + (((tick % 8) / 8) * Math.max(1, fillW - 14));
			sheen = `<rect x="${sx.toFixed(1)}" y="31" width="14" height="10" rx="3" fill="${C.text}" opacity="0.28"/>`;
		}
		body +=
			`<rect x="13" y="31" width="${barW}" height="10" rx="4" fill="${C.track}"/>` +
			(fillW > 0 ? `<rect x="13" y="31" width="${fillW.toFixed(1)}" height="10" rx="4" fill="${fillCol}"/>` : "") +
			sheen +
			left(`${i.done}/${i.total}`, 129, 41, 13, C.text, 700);
	} else if (i.online && i.sub) {
		body += `<g clip-path="url(#ibSub)">${left(ellipsis(i.sub, 20), 13, 39, 13, isAlert ? C.amberSoft : C.muted, 600)}</g>`;
		if (isWorking) {
			const sx = 13 + ((tick % 10) / 10) * 116;
			body += `<rect x="13" y="44" width="150" height="3" rx="1" fill="${C.track}"/><rect x="${sx.toFixed(1)}" y="44" width="34" height="3" rx="1" fill="${C.blue}"/>`;
		}
	} else if (!i.online) {
		body += left("Waiting for T3…", 13, 40, 13, C.muted, 600);
	}
	const clock =
		`<rect x="169" y="4" width="60" height="42" rx="6" fill="${cardBg}" stroke="${cardStroke}" stroke-width="1"/>` +
		label(199, 23, time, 14, C.text, 800) +
		label(199, 39, day, 11.5, C.muted, 600);
	const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="232" height="50" viewBox="0 0 232 50" font-family="Segoe UI, Arial, sans-serif"><rect width="232" height="50" fill="${bg}"/>${body}${clock}</svg>`;
	return `data:image/svg+xml;charset=utf8,${encodeURIComponent(doc)}`;
}

// ---------- Stream Deck+ Encoder strip (200×100) ----------

export function dialStripImage(d: {
	online: boolean;
	mode: string;
	title: string;
	value: string;
	sub?: string;
	accent?: string;
	pct?: number;
	badge?: string;
}): string {
	const accent = !d.online ? C.dim : d.accent ?? C.blue;
	const bg = d.online ? "#14181E" : "#10141A";
	const left = (s: string, x: number, y: number, size: number, fill: string, weight = 600) => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(s)}</text>`;
	let body =
		`<rect x="0" y="0" width="200" height="100" fill="${bg}"/>` +
		`<rect x="4" y="6" width="4" height="88" rx="2" fill="${accent}"/>` +
		`<rect x="14" y="8" width="66" height="19" rx="4" fill="${C.bgCard}" stroke="#2A313D" stroke-width="1"/>` +
		label(47, 21, d.mode.toUpperCase(), 10.5, C.muted, 800);
	if (d.badge) {
		body += `<rect x="146" y="8" width="46" height="19" rx="4" fill="${C.crimson}"/>` + label(169, 21, ellipsis(d.badge, 5), 11, C.text, 800);
	}
	body +=
		left(ellipsis(d.online ? d.title : "T3 offline", 16), 14, 48, 16, C.text, 700) +
		left(ellipsis(d.online ? d.value : "Waiting…", 18), 14, 70, 18, d.online ? accent : C.muted, 800);
	if (d.online && d.pct !== undefined) {
		const frac = Math.max(0, Math.min(1, d.pct / 100));
		const barW = 176;
		body +=
			`<rect x="14" y="81" width="${barW}" height="9" rx="3" fill="${C.track}"/>` +
			(frac > 0 ? `<rect x="14" y="81" width="${Math.max(6, barW * frac).toFixed(1)}" height="9" rx="3" fill="${accent}"/>` : "");
	} else if (d.online && d.sub) {
		body += left(ellipsis(d.sub, 24), 14, 90, 12, C.muted, 600);
	}
	const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100" font-family="Segoe UI, Arial, sans-serif">${body}</svg>`;
	return `data:image/svg+xml;charset=utf8,${encodeURIComponent(doc)}`;
}
