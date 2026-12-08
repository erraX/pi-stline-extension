/**
 * Sigma's footer items, ported from sigma's src/core/status/format.ts.
 *
 * Pure formatting: builders return plain text plus themed `parts`; line.ts
 * paints and lays them out. Cursor-only fields from sigma (fast mode, max
 * mode, next-run model, child-usage note) are dropped - pi has no such data.
 */

import { homedir } from "node:os";
import { sep } from "node:path";

/** Facts the status line can show. Callers fill this in; builders only read it. */
export interface StatusContext {
	cwd?: string;
	/** Session title (`/name`), drawn right-aligned on the location row. */
	title?: string;
	gitBranch?: string;
	/** Inside a linked worktree (its git dir differs from the common dir); absent outside a repo. */
	gitWorktree?: boolean;
	/** Tracked lines added and removed vs HEAD; absent outside a repo or before the first commit. */
	gitInsertions?: number;
	gitDeletions?: number;
	modelId?: string;
	/** Current thinking level; shown when the model exposes thinking levels. */
	thinking?: string;
	/** The current model exposes thinking levels. */
	hasThinking?: boolean;
	/** Actual context occupancy; absent until reported. */
	promptTokens?: number;
	/** Non-cached input across the session, excluding cache reads and writes. */
	inputTokens?: number;
	/** Tokens produced across the session. */
	outputTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;
	/** Session cost in USD, from the provider-reported or catalog usage cost. */
	costUsd?: number;
	/** Context limit, from the usage report or the model's catalog window. */
	contextWindowTokens?: number;
}

/** One styled run inside a status item: a theme color key, or a hex/okhsl literal when `literal` is set. */
export interface StatusPart {
	text: string;
	color?: string;
	literal?: boolean;
}

export interface StatusItem {
	id: string;
	text: string;
	/** Themed rendering of `text`, painted when the footer draws with a theme. */
	parts?: readonly StatusPart[];
	/** Rebuild this item with a bar of `cells` cells; the footer uses it to give the middle cluster the leftover columns. */
	reflow?(cells: number): StatusItem;
}

/** The slice of the renderer's theme the builders read: only the appearance, for gradient stops. */
export interface ThemeAppearance {
	appearance?: "dark" | "light";
}

// Nerd Font glyphs for the footer, all BMP private-use code points: pi-tui's
// visibleWidth and the footer's own width pass count them as single cells.
const ICON_FOLDER = "\uf07b"; // nf-fa-folder
export const ICON_BRANCH = "\ue725"; // nf-pl-branch
const ICON_BOLT = "\uf0e7"; // nf-fa-bolt
const ICON_CHIP = "\uf2db"; // nf-fa-microchip

export function formatCost(usd: number): string {
	if (usd > 0 && usd < 0.01) return "<$0.01";
	return `$${usd.toFixed(2)}`;
}

export function formatTokens(tokens: number): string {
	if (tokens < 1000) return String(tokens);
	if (tokens < 1_000_000) return `${trimNumber(tokens / 1000)}k`;
	return `${trimNumber(tokens / 1_000_000)}M`;
}

export function formatCwd(cwd: string, home = homedir()): string {
	if (cwd === home) return "~";
	const prefix = home.endsWith(sep) ? home : `${home}${sep}`;
	if (cwd.startsWith(prefix)) return `~${sep}${cwd.slice(prefix.length)}`;
	return cwd;
}

export function locationItems(context: StatusContext): StatusItem[] {
	if (!context.cwd) return [];
	const path = formatCwd(context.cwd);
	const parts: StatusPart[] = [
		{ text: `${ICON_FOLDER}  `, color: "accent" },
		{ text: path, color: "text" },
	];
	let text = `${ICON_FOLDER}  ${path}`;
	if (context.gitBranch) {
		parts.push(
			{ text: "  " },
			{ text: `${ICON_BRANCH}  ${context.gitBranch}`, color: "syntaxKeyword" },
		);
		text += `  ${ICON_BRANCH}  ${context.gitBranch}`;
		if (context.gitWorktree) {
			parts.push({ text: " (worktree)", color: "dim" });
			text += " (worktree)";
		}
	}
	const insertions = context.gitInsertions ?? 0;
	const deletions = context.gitDeletions ?? 0;
	// A clean tree stays quiet; either side being zero still shows, like git's own +/-.
	if (insertions + deletions > 0) {
		parts.push(
			{ text: "  " },
			{ text: `+${insertions}`, color: "success" },
			{ text: " " },
			{ text: `-${deletions}`, color: "error" },
		);
		text += `  +${insertions} -${deletions}`;
	}
	return [{ id: "cwd", text, parts }];
}

export function titleItems(context: StatusContext): StatusItem[] {
	// One footer row: a pasted multi-line title must never reach the terminal
	// with a raw newline, and whitespace collapse keeps tabs out as well.
	const title = context.title?.split("\n")[0]?.replace(/\s+/g, " ").trim();
	if (!title) return [];
	return [{ id: "title", text: title, parts: [{ text: title, color: "dim" }] }];
}

export function usageItems(context: StatusContext): StatusItem[] {
	const items: StatusItem[] = [];
	if (context.costUsd !== undefined) {
		const cost = formatCost(context.costUsd);
		items.push({
			id: "cost",
			text: cost,
			parts: [
				// Spend stays neutral until it crosses the session threshold.
				{ text: cost, color: context.costUsd >= COST_WARN_USD ? "warning" : "muted" },
			],
		});
	}
	const cacheHit = cacheHitRate(context);
	if (cacheHit !== undefined) {
		// Bare number: the footer row squeezes the word out for the elastic bar.
		items.push({
			id: "cache",
			text: cacheHit,
			parts: [{ text: cacheHit, color: "dim" }],
		});
	}
	if (context.outputTokens !== undefined) {
		const out = `↑ ${formatTokens(context.outputTokens)}`;
		items.push({
			id: "output",
			text: out,
			parts: [{ text: out, color: "dim" }],
		});
	}
	return items;
}

export function contextItems(context: StatusContext, theme?: ThemeAppearance): StatusItem[] {
	return [contextItem(context, theme)];
}

/** Session spend at or above this draws the cost in the warning color. */
const COST_WARN_USD = 5;

/** Cache reads as a share of all input-side tokens, writes included; undefined until the first cache read. */
function cacheHitRate(context: StatusContext): string | undefined {
	const read = context.cacheReadTokens ?? 0;
	const write = context.cacheWriteTokens ?? 0;
	const fresh = context.inputTokens ?? 0;
	const total = fresh + read + write;
	if (read <= 0 || total <= 0) return undefined;
	const pct = (read / total) * 100;
	// Any fresh or written input keeps it under 100: show the decimal instead
	// of rounding a warm cache up to a full 100%.
	if (pct >= 99.5 && pct < 100) return `${pct.toFixed(1)}%`;
	return `${Math.round(pct)}%`;
}

export function modelItems(context: StatusContext): StatusItem[] {
	if (!context.modelId) return [];
	const parts: StatusPart[] = [
		{ text: `${ICON_CHIP}  `, color: "accent" },
		{ text: context.modelId, color: "accent" },
	];
	let text = `${ICON_CHIP}  ${context.modelId}`;
	if (context.hasThinking) {
		const level = context.thinking ?? "off";
		text += ` · ${level}`;
		parts.push({ text: " · ", color: "dim" }, { text: level, color: thinkingColor(level) });
	}
	return [{ id: "model", text, parts }];
}

const THINKING_COLORS = new Set([
	"thinkingOff",
	"thinkingMinimal",
	"thinkingLow",
	"thinkingMedium",
	"thinkingHigh",
	"thinkingXhigh",
	"thinkingMax",
]);

/** Thinking levels paint with the theme's per-level colors, like the thinking picker. */
function thinkingColor(level: string): string {
	const key = `thinking${level.slice(0, 1).toUpperCase()}${level.slice(1).toLowerCase()}`;
	return THINKING_COLORS.has(key) ? key : "thinkingOff";
}

export function contextItem(context: StatusContext, theme?: ThemeAppearance, cells = BAR_CELLS): StatusItem {
	const used = context.promptTokens;
	const window = context.contextWindowTokens;
	if (used !== undefined && window) {
		const ratio = Math.min(1, used / window);
		const build = (n: number): StatusItem => {
			const bar = contextBar(ratio, n);
			const level = gradientColor(ratio, theme?.appearance);
			const size = `${formatTokens(used)}/${formatTokens(window)} · ${Math.round(ratio * 100)}%`;
			return {
				id: "context",
				text: `${ICON_BOLT}  ${bar} ${size}`,
				parts: [
					{ text: `${ICON_BOLT}  `, color: level, literal: true },
					...barParts(bar, theme),
					{ text: ` ${size}`, color: "text" },
				],
				// The footer reflows the bar to the columns the other clusters leave.
				reflow: (m: number) => build(m),
			};
		};
		return build(cells);
	}
	if (window) return mutedContext(`${ICON_BOLT}  ?/${formatTokens(window)}`);
	if (used !== undefined) return mutedContext(`${ICON_BOLT}  ${formatTokens(used)}`);
	return mutedContext(`${ICON_BOLT}  ?`);
}

/** Occupancy not reported yet: the bolt and the placeholder stay quiet. */
function mutedContext(text: string): StatusItem {
	return {
		id: "context",
		text,
		parts: [
			{ text: `${ICON_BOLT}  `, color: "dim" },
			{ text: text.slice(ICON_BOLT.length + 2), color: "muted" },
		],
	};
}

/** One part per bar cell: filled cells get the fill gradient, free cells sit a step above dim. */
function barParts(bar: string, theme?: ThemeAppearance): StatusPart[] {
	const chars = [...bar];
	const steps = Math.max(1, chars.length - 1);
	return chars.map((glyph, index) =>
		glyph === "░"
			? theme?.appearance === "light"
				? { text: glyph, color: BAR_FREE_LIGHT, literal: true }
				: { text: glyph, color: "dim" }
			: { text: glyph, color: gradientColor(index / steps, theme?.appearance), literal: true });
}

/** Free bar cells on a light theme: dim is too faint against a bright background. */
const BAR_FREE_LIGHT = "okhsl(229 7% 45%)";

type Rgb = readonly [number, number, number];
// Tailwind 400 stops on dark themes, 600 on light, so the bar reads on both.
const GRADIENT_DARK: readonly [Rgb, Rgb, Rgb] = [[74, 222, 128], [250, 204, 21], [248, 113, 113]];
const GRADIENT_LIGHT: readonly [Rgb, Rgb, Rgb] = [[22, 163, 74], [202, 138, 4], [220, 38, 38]];

/** Green when empty through yellow to red when full. */
function gradientColor(ratio: number, appearance: ThemeAppearance["appearance"]): string {
	const [from, mid, to] = appearance === "light" ? GRADIENT_LIGHT : GRADIENT_DARK;
	const clamped = Math.max(0, Math.min(1, ratio));
	const [a, b, t]: [Rgb, Rgb, number] = clamped < 0.5 ? [from, mid, clamped * 2] : [mid, to, (clamped - 0.5) * 2];
	const mix = (x: number, y: number) => Math.round(x + (y - x) * t);
	return `#${((1 << 24) | (mix(a[0], b[0]) << 16) | (mix(a[1], b[1]) << 8) | mix(a[2], b[2])).toString(16).slice(1)}`;
}

const BAR_CELLS = 20;

/** Whole cells only. The fill rounds to the nearest cell. */
function contextBar(ratio: number, cells = BAR_CELLS): string {
	const clamped = Math.max(0, Math.min(1, ratio));
	const filled = Math.round(clamped * cells);
	return "█".repeat(filled) + "░".repeat(cells - filled);
}

function trimNumber(value: number): string {
	const fixed = value >= 10 ? value.toFixed(0) : value.toFixed(1);
	return fixed.replace(/\.0$/, "");
}
