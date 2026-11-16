import type { Phase } from "./board";
import { LOGOS } from "./logos";
import { FOCUS_ICON_PNG } from "./focus-icon";

// Key art, 144×144 SVG. Slate base with crimson accents to match the desktop theme.
const C = {
	bg: "#1A1E24",
	bgDeep: "#111418",
	track: "#2A3038",
	dim: "#3A414C",
	muted: "#8A94A3",
	text: "#FFFFFF",
	crimson: "#C8102E",
	green: "#2BB673",
	amber: "#F5A524",
	blue: "#3B82F6",
};

// ---------- keys ----------

// Every key follows the Usage key's layout: the border is a status ring (grey track when idle, full colour when the key
// needs you or is active), a mark sits at the top (y≈50), one large line below it (y≈104), and an optional small caption (y≈123).

export function offlineKey(): string {
	return svg(frame(C.bg) + ring() + glyph("plug", 72, 56, 44, C.dim) + label(72, 112, "T3 offline", 15, C.muted, 600));
}

export function projectKey(p: { title: string; index: number; count: number; needsYou: boolean; others: number; direction?: "prev" | "next" }): string {
	const lines = wrap(p.title, 11).slice(0, 2);
	const title = lines.map((l, i) => label(72, (lines.length === 1 ? 98 : 88) + i * 21, l, 19, C.text, 700)).join("");
	const mark = glyph(p.direction === "prev" ? "projectPrev" : p.direction === "next" ? "projectNext" : "folder", 72, 43, 50, C.text);
	return svg(frame(C.bg) + ring(p.needsYou ? C.amber : undefined) + mark + title + dotsRow(p.index, p.count, 126) + countBadge(p.others));
}

/** The todo plan fills the ring like a usage gauge; its colour is the thread's phase. */
export function progressKey(t: { done: number; total: number; current?: string } | undefined, phase: Phase | undefined): string {
	const look = phaseLook(phase);
	if (!t) {
		const active = phase !== undefined && phase !== "idle" && phase !== "stopped";
		return svg(frame(C.bg) + ring(active ? look.color : undefined) + glyph("checklist", 72, 52, 52, active ? look.color : C.muted) + label(72, 110, look.text, 15, active ? C.text : C.muted, 700));
	}
	const pct = t.total ? t.done / t.total : 0;
	const color = pct >= 1 ? C.green : phase === "approval" || phase === "input" ? C.amber : phase === "error" ? C.crimson : C.blue;
	const step = t.current ?? (pct >= 1 ? "All done" : "");
	return svg(
		frame(C.bg) +
			borderGauge(pct, color) +
			glyph("checklist", 72, 44, 44, color) +
			label(72, 96, `${t.done}/${t.total}`, 28, C.text, 800) +
			label(72, 120, ellipsis(step, 17), 12, C.muted, 500),
	);
}

/** Waiting: a tint and full ring in the decision's colour. Nothing waiting: a dim mark on a grey ring. */
export function answerKey(decision: "accept" | "decline", w: { kind: string; title: string } | undefined, online: boolean): string {
	const icon = decision === "accept" ? "approve" : "deny";
	const color = decision === "accept" ? C.green : C.crimson;
	if (!online || !w) return svg(frame(C.bg) + ring() + glyph(icon, 72, 72, 64, C.muted));
	return svg(
		frame(C.bg) +
			tint(color) +
			ring(color) +
			glyph(icon, 72, 48, 54, color) +
			label(72, 100, ellipsis(w.kind, 13), w.kind.length > 9 ? 15 : 19, C.text, 700) +
			label(72, 121, ellipsis(w.title, 18), 12, C.muted, 500),
	);
}

export function usageKey(p: { name: string; driver: string; badge?: string; remaining?: number; resetsAt?: string } | undefined): string {
	if (!p) return svg(frame(C.bg) + borderGauge(0, C.track) + label(72, 80, "—", 22, C.muted));
	const r = p.remaining;
	const color = r === undefined ? C.dim : r > 50 ? C.green : r > 20 ? C.amber : C.crimson;
	const center =
		logoMark(p.driver, 72, 50, 44, p.badge) +
		(r === undefined ? label(72, 102, "n/a", 22, C.muted, 700) : label(72, 104, `${Math.round(r)}%`, 26, C.text, 800)) +
		(p.resetsAt ? label(72, 123, resetLabel(p.resetsAt), 12, C.muted, 500) : "");
	// Out of quota: the whole key turns red, with a full red border.
	if (r !== undefined && Math.round(r) <= 0) return svg(frame("#5C0E1C") + borderGauge(1, C.crimson) + center);
	return svg(frame(C.bg) + borderGauge(r === undefined ? 0 : r / 100, color) + center);
}

/** The status ring: grey track when `color` is undefined, otherwise a full ring in that colour. */
function ring(color?: string): string {
	return borderGauge(color ? 1 : 0, color ?? C.track);
}

/** A faint wash of `color` inside the ring, for keys that are waiting on you. */
function tint(color: string): string {
	return `<rect x="10" y="10" width="124" height="124" rx="14" fill="${color}" opacity="0.14"/>`;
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
	if (!p) return svg(frame(C.bg) + label(72, 80, "—", 22, C.muted));
	const lines = wrap(p.plan, 13).slice(0, 2);
	const text = lines.map((l, i) => label(72, 104 + i * 19, l, 16, C.text, 700)).join("");
	return svg(frame(C.bg, p.authed ? undefined : C.amber) + logoMark(p.driver, 72, 50, 52, p.badge) + text);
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
	const head = o.header ? label(72, 124, ellipsis(o.header, 16), 12, C.muted, 600) : "";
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

export function updateKey(u: { status: string; installed?: string; latest?: string }): string {
	const build = (v?: string) => v?.split(".").pop() ?? "";
	const key = (color: string | undefined, icon: string, iconColor: string, main: string, caption = "") =>
		svg(frame(C.bg) + ring(color) + glyph("package", 67, 47, 54, C.muted) + `<rect x="75" y="51" width="30" height="30" rx="6" fill="${C.bg}"/>` + glyph(icon, 90, 66, 27, iconColor) + label(72, 102, main, main.length > 8 ? 16 : 20, C.text, 700) + (caption ? label(72, 122, caption, 12, C.muted, 500) : ""));
	switch (u.status) {
		case "current":
			return key(undefined, "check", C.green, build(u.installed));
		case "available":
			return key(C.amber, "download", C.amber, "Update", `${build(u.installed)} → ${build(u.latest)}`);
		case "staging":
			return key(C.amber, "download", C.amber, "Downloading", build(u.latest));
		case "ready":
			return key(C.blue, "refresh", C.blue, "Restart", `→ ${build(u.latest)}`);
		case "checking":
			return key(undefined, "refresh", C.muted, "Checking");
		default:
			return key(undefined, "question", C.muted, "Unknown");
	}
}

// ---------- pieces ----------

function frame(fill: string, outline?: string): string {
	const base = `<rect x="2" y="2" width="140" height="140" rx="20" fill="${fill}"/>`;
	return outline ? base + `<rect x="5" y="5" width="134" height="134" rx="17" fill="none" stroke="${outline}" stroke-width="6"/>` : base;
}

function label(x: number, y: number, s: string, size: number, fill: string, weight = 600, opacity = 1): string {
	const op = opacity < 1 ? ` opacity="${opacity}"` : "";
	return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="middle" fill="${fill}"${op}>${esc(s)}</text>`;
}

function dotsRow(index: number, count: number, y: number): string {
	if (count <= 1) return "";
	const n = Math.min(count, 8);
	const gap = 12;
	const start = 72 - ((n - 1) * gap) / 2;
	return Array.from({ length: n }, (_, i) => `<circle cx="${start + i * gap}" cy="${y}" r="${i === Math.min(index, n - 1) ? 4.5 : 3}" fill="${i === Math.min(index, n - 1) ? C.text : C.dim}"/>`).join("");
}

/** Provider mark centred at (cx, cy) inside a square of `size`. Codex accounts beyond the first get a number badge. */
function logoMark(driver: string, cx: number, cy: number, size: number, badge?: string): string {
	const key = ({ claudeAgent: "claude", cursor: "cursor", codex: "openai", antigravity: "antigravity" } as Record<string, string>)[driver];
	let mark: string;
	if (!key) mark = label(cx, cy + size * 0.3, driver.slice(0, 2).toUpperCase(), size * 0.8, C.text, 800);
	else {
		const logo = LOGOS[key];
		const [vx, vy, vw, vh] = logo.vb;
		const s = size / Math.max(vw, vh);
		const ox = cx - (vw * s) / 2;
		const oy = cy - (vh * s) / 2;
		mark = `<g transform="translate(${ox.toFixed(2)} ${oy.toFixed(2)}) scale(${s.toFixed(5)}) translate(${-vx} ${-vy})" fill="${logo.fill}">${logo.inner}</g>`;
	}
	if (!badge) return mark;
	const bs = Math.max(16, size * 0.42);
	const bx = cx + size / 2 - bs * 0.55;
	const by = cy + size / 2 - bs * 0.75;
	return mark + `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bs.toFixed(1)}" height="${bs.toFixed(1)}" rx="${(bs / 4).toFixed(1)}" fill="${C.crimson}"/>` + label(bx + bs / 2, by + bs * 0.74, badge, bs * 0.7, C.text, 800);
}

function glyph(name: string, cx: number, cy: number, size: number, color: string): string {
	const s = size / 24;
	const t = `transform="translate(${(cx - size / 2).toFixed(2)} ${(cy - size / 2).toFixed(2)}) scale(${s.toFixed(4)})"`;
	const line = (w: number) => `fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
	const stroke = line(2.4);
	switch (name) {
		case "reply":
			return `<g ${t}><path d="M5 3h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" fill="${color}" opacity="0.16"/><path d="M5 3h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" ${line(1.8)}/></g>`;
		case "package":
			return `<g ${t}><path d="M3 7l9-4 9 4v11l-9 4-9-4Z" fill="${color}" opacity="0.16"/><path d="M3 7l9-4 9 4v11l-9 4-9-4ZM3 7l9 4 9-4M12 11v11M7.5 5l9 4v5" ${line(1.7)}/></g>`;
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
		case "check":
			return `<g ${t}><path d="M4 12.5l5 5L20 6.5" ${line(3)}/></g>`;
		case "cross":
			return `<g ${t}><path d="M6 6l12 12M18 6L6 18" ${line(3)}/></g>`;
		case "checkCircle":
			return `<g ${t}><circle cx="12" cy="12" r="10" ${stroke}/><path d="M7.5 12.5l3 3 6-6.5" ${stroke}/></g>`;
		case "download":
			return `<g ${t}><path d="M12 3v12M7 10.5l5 5 5-5M4 20h16" ${stroke}/></g>`;
		case "refresh":
			return `<g ${t}><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" ${stroke}/></g>`;
		case "question":
			return `<g ${t}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H11l-5 4v-4h0.5A2.5 2.5 0 0 1 4 14.5z" ${stroke}/><path d="M9.8 8.2a2.3 2.3 0 1 1 3.1 2.2c-.6.3-.9.8-.9 1.4" ${stroke}/><circle cx="12" cy="14.3" r="0.9" fill="${color}"/></g>`;
		case "folder":
			return `<g ${t}><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2 2.5h7.5A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" fill="${color}"/></g>`;
		case "dots":
			return `<g ${t}><circle cx="5" cy="12" r="2.2" fill="${color}"/><circle cx="12" cy="12" r="2.2" fill="${color}"/><circle cx="19" cy="12" r="2.2" fill="${color}"/></g>`;
		case "alert":
			return `<g ${t}><circle cx="12" cy="12" r="10" ${stroke}/><path d="M12 7v6" ${stroke}/><circle cx="12" cy="16.8" r="1.1" fill="${color}"/></g>`;
		case "pause":
			return `<g ${t}><circle cx="12" cy="12" r="10" ${stroke}/><path d="M10 9v6M14 9v6" ${stroke}/></g>`;
		case "stop":
			return `<g ${t}><rect x="5" y="5" width="14" height="14" rx="3" fill="${color}"/></g>`;
		case "chevronLeft":
			return `<g ${t}><path d="M15 4l-8 8 8 8" ${line(3)}/></g>`;
		case "plug":
			return `<g ${t}><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" ${stroke}/></g>`;
		default:
			return "";
	}
}

function phaseLook(phase: Phase | undefined): { icon: string; color: string; text: string } {
	switch (phase) {
		case "approval":
			return { icon: "alert", color: C.amber, text: "Needs approval" };
		case "input":
			return { icon: "question", color: C.amber, text: "Has a question" };
		case "working":
			return { icon: "dots", color: C.blue, text: "Working" };
		case "done":
			return { icon: "checkCircle", color: C.green, text: "Done" };
		case "error":
			return { icon: "alert", color: C.crimson, text: "Error" };
		case "stopped":
			return { icon: "pause", color: C.muted, text: "Stopped" };
		default:
			return { icon: "pause", color: C.dim, text: "Idle" };
	}
}

function resetLabel(iso: string): string {
	const d = new Date(iso);
	const hours = (d.getTime() - Date.now()) / 3_600_000;
	if (hours < 0) return "resetting";
	if (hours < 24) return `resets ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase()}`;
	return `resets ${d.toLocaleDateString("en-US", { weekday: "short" })}`;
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

export function infobarImage(i: { online: boolean; tone: "alert" | "working" | "done" | "idle"; line: string; sub?: string; done?: number; total?: number }): string {
	const now = new Date();
	const time = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
	const day = now.toLocaleDateString("en-US", { weekday: "short", day: "numeric" });
	const accent = !i.online ? C.dim : i.tone === "alert" ? C.amber : i.tone === "working" ? C.blue : i.tone === "done" ? C.green : C.muted;
	const bg = i.tone === "alert" && i.online ? "#3A2A0E" : C.bg;
	const left = (s: string, x: number, y: number, size: number, fill: string, weight = 600) => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(s)}</text>`;
	let body = `<circle cx="10" cy="16" r="4.5" fill="${accent}"/>` + left(ellipsis(i.online ? i.line : "T3 offline", 22), 20, 21, 15, C.text, 700);
	if (i.online && i.total) {
		const pct = Math.min(1, (i.done ?? 0) / i.total);
		body += `<rect x="8" y="31" width="120" height="9" rx="3" fill="${C.track}"/>` + (pct > 0 ? `<rect x="8" y="31" width="${Math.max(6, 120 * pct).toFixed(1)}" height="9" rx="3" fill="${pct >= 1 ? C.green : C.crimson}"/>` : "") + left(`${i.done}/${i.total}`, 134, 40, 12, C.muted, 700);
	} else if (i.online && i.sub) body += left(ellipsis(i.sub, 24), 20, 41, 12, C.muted, 500);
	const clock = `<text x="226" y="24" font-size="19" font-weight="800" text-anchor="end" fill="${C.text}">${esc(time)}</text><text x="226" y="41" font-size="11" font-weight="600" text-anchor="end" fill="${C.muted}">${esc(day)}</text>`;
	const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="232" height="50" viewBox="0 0 232 50" font-family="Segoe UI, Arial, sans-serif"><rect width="232" height="50" fill="${bg}"/>${body}<line x1="170" y1="9" x2="170" y2="41" stroke="${C.track}" stroke-width="1.5"/>${clock}</svg>`;
	return `data:image/svg+xml;charset=utf8,${encodeURIComponent(doc)}`;
}
