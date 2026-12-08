/**
 * Sigma's footer layout, ported from sigma's src/core/status/line.ts.
 *
 * Two fixed rows - location left with the title right, then the usage
 * cluster, the elastic context bar and the model - plus one row per extra
 * status. Where sigma's StatusLine store had callers push patches, this
 * port is a pure function: the extension pulls fresh values every render.
 *
 * Width accounting is sigma's own (ambiguous-width glyphs like │ ↑ count as
 * two columns), which pi-tui's renderer counts as one: a row fitted here is
 * therefore never wider than `width` under either accounting, so the
 * differential renderer never sees a wrap.
 */

import {
	contextItems,
	locationItems,
	modelItems,
	type StatusContext,
	type StatusItem,
	titleItems,
	usageItems,
} from "./format.ts";

/** Paints one styled run. The extension supplies pi's Theme behind this seam; tests render plain. */
export interface Painter {
	appearance?: "dark" | "light";
	fg(color: string, text: string): string;
	fgLiteral(literal: string, text: string): string;
}

export function renderRows(
	context: StatusContext,
	width: number,
	painter?: Painter,
	extraRows: readonly string[] = [],
): string[] {
	const w = Math.max(1, width);
	const location = textOf(locationItems(context), painter);
	const title = textOf(titleItems(context), painter);
	const usage = clusterText(usageItems(context), painter);
	const bar = contextItems(context, painter);
	const model = textOf(modelItems(context), painter);
	const lines = [
		fitLeftRight(location, title, w),
		fitUsageRow(usage, bar, model, w, painter),
	];
	for (const row of extraRows) {
		if (row.trim()) lines.push(fit(row, w));
	}
	return lines;
}

function textOf(items: readonly StatusItem[], painter?: Painter): string {
	return items.map((item) => paint(item, painter)).filter(Boolean).join("  ");
}

/** The themed rendering when the item carries parts and a painter draws, else the plain text. */
function paint(item: StatusItem, painter?: Painter): string {
	if (!painter || !item.parts) return item.text;
	return item.parts
		.map((part) => {
			if (!part.color) return part.text;
			return part.literal ? painter.fgLiteral(part.color, part.text) : painter.fg(part.color, part.text);
		})
		.join("");
}

/** Below this many cells the elastic bar is not worth drawing; the row falls back to truncation. */
const MIN_BAR_CELLS = 6;

/** The bar stops growing here; an ultrawide footer keeps the leftover columns instead. */
const MAX_BAR_CELLS = 20;

/** The usage cluster's items join with a dim dot separator. */
function clusterText(items: readonly StatusItem[], painter?: Painter): string {
	const sep = painter ? painter.fg("dim", " · ") : " · ";
	return items.map((item) => paint(item, painter)).filter(Boolean).join(sep);
}

/** The pipe between the usage cluster and the context bar. */
function zoneBoundary(painter?: Painter): string {
	return painter ? painter.fg("dim", "│") : "│";
}

/** Usage row: money left, model right, and the context bar reflowed into the columns between. */
function fitUsageRow(
	usage: string,
	contextItems: readonly StatusItem[],
	model: string,
	width: number,
	painter?: Painter,
): string {
	const elastic = contextItems.find((item) => item.reflow);
	if (!elastic) {
		const middle = textOf(contextItems, painter);
		const left = [usage, middle].filter(Boolean).join(usage && middle ? ` ${zoneBoundary(painter)} ` : "  ");
		return fitLeftRight(left, model, width);
	}
	// Everything around the bar cells is fixed-width; the cells take what is left.
	const overhead = visibleWidth(paint(elastic.reflow!(0), painter));
	const usageWidth = visibleWidth(usage);
	const modelWidth = visibleWidth(model);
	// Measure, never assume: │ is ambiguous-width, two columns by this module's charWidth.
	const boundaryWidth = usage ? visibleWidth(` ${zoneBoundary(painter)} `) : 0;
	const gapWidth = model ? 1 : 0;
	const cells = width - usageWidth - modelWidth - boundaryWidth - gapWidth - overhead;
	if (cells < MIN_BAR_CELLS) {
		const left = [usage, textOf(contextItems, painter)].filter(Boolean).join(usage ? ` ${zoneBoundary(painter)} ` : "  ");
		return fitLeftRight(left, model, width);
	}
	// Wide terminals keep the slack: past the cap the bar stops growing.
	const middle = paint(elastic.reflow!(Math.min(cells, MAX_BAR_CELLS)), painter);
	if (!usage) return fitLeftRight(middle, model, width);
	const boundary = zoneBoundary(painter);
	if (!model) return fit(`${usage} ${boundary} ${middle}`, width);
	const rest = width - usageWidth - boundaryWidth - visibleWidth(middle) - modelWidth;
	return `${usage} ${boundary} ${middle}${" ".repeat(Math.max(1, rest))}${model}`;
}

function fitLeftRight(left: string, right: string, width: number): string {
	if (!right) return fit(left, width);
	if (!left) return `${" ".repeat(Math.max(0, width - visibleWidth(right)))}${fit(right, width)}`;
	const gap = width - visibleWidth(left) - visibleWidth(right);
	if (gap >= 1) return `${left}${" ".repeat(gap)}${right}`;
	return fit(`${left}  ${right}`, width);
}

function fit(text: string, width: number): string {
	if (visibleWidth(text) <= width) return text;
	if (width <= 1) return "…".slice(0, width);
	const cut = truncate(text, width - 1);
	// A cut through painted segments leaves the last color open; close it so the
	// ellipsis and whatever the terminal draws next keep the default foreground.
	return cut.includes("\x1b[") ? `${cut}\x1b[39m…` : `${cut}…`;
}

/** Cut at `width` cells, copying escape sequences through without splitting one. */
function truncate(text: string, width: number): string {
	let used = 0;
	let result = "";
	let index = 0;
	while (index < text.length) {
		const ansi = ansiLength(text, index);
		if (ansi > 0) {
			result += text.slice(index, index + ansi);
			index += ansi;
			continue;
		}
		const code = text.codePointAt(index) ?? 0;
		const size = charWidth(code);
		if (used + size > width) break;
		result += String.fromCodePoint(code);
		used += size;
		index += code > 0xffff ? 2 : 1;
	}
	return result;
}

export function visibleWidth(text: string): number {
	let width = 0;
	let index = 0;
	while (index < text.length) {
		const ansi = ansiLength(text, index);
		if (ansi > 0) {
			index += ansi;
			continue;
		}
		const code = text.codePointAt(index) ?? 0;
		width += charWidth(code);
		index += code > 0xffff ? 2 : 1;
	}
	return width;
}

/** Length of the CSI sequence starting at `index`, or 0 when none starts there. */
function ansiLength(text: string, index: number): number {
	if (text.charCodeAt(index) !== 0x1b || text.charCodeAt(index + 1) !== 0x5b) return 0;
	let end = index + 2;
	while (end < text.length) {
		const code = text.charCodeAt(end);
		if (code >= 0x40 && code <= 0x7e) return end - index + 1;
		end++;
	}
	return text.length - index;
}

function charWidth(code: number): number {
	if (code < 32 || (code >= 0x7f && code < 0xa0)) return 0;
	// Block Elements (the ctx bar) render single-width, unlike CJK.
	if (code >= 0x2580 && code <= 0x259f) return 1;
	// Nerd Font icons live in the private use area and render single-width.
	if (code >= 0xe000 && code <= 0xf8ff) return 1;
	return code > 0xff ? 2 : 1;
}
