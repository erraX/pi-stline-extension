/**
 * Context occupancy, scanned from the branch's assistant usage reports.
 *
 * pi's own ctx.getContextUsage() anchors on the last assistant message that
 * reported any tokens at all. Some providers (cursor's kimi-k3, notably)
 * emit degenerate output-only reports - input, cacheRead and cacheWrite all
 * zero - and those still qualify as anchors, so the reading collapses to a
 * few dozen tokens and the bar swings between near-empty and the real value
 * every other turn.
 *
 * Two rules keep the bar steady:
 *
 * - A report only counts when its input side (input + cacheRead + cacheWrite)
 *   is non-zero: a real prompt always has input-side tokens.
 * - Within one compaction-free segment the context only grows, so the anchor
 *   is the maximum of the sane reports; a compaction or context_edit entry
 *   resets the window.
 */

export interface AssistantUsageLike {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	totalTokens?: number;
}

/** The slice of a session branch entry the scan reads. */
export interface ContextBranchEntry {
	type: string;
	message?: {
		role: string;
		stopReason?: string;
		usage?: AssistantUsageLike;
	};
}

/** Entries after which the prompt is rebuilt: everything before them left the window. */
const WINDOW_RESET_ENTRIES = new Set(["compaction", "context_edit"]);

/** Best context occupancy estimate for the branch tail, or undefined before the first sane report. */
export function contextTokensFromBranch(branch: readonly ContextBranchEntry[]): number | undefined {
	let tokens: number | undefined;
	for (const entry of branch) {
		if (WINDOW_RESET_ENTRIES.has(entry.type)) {
			tokens = undefined;
			continue;
		}
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (!message || message.role !== "assistant") continue;
		if (message.stopReason === "aborted" || message.stopReason === "error") continue;
		const usage = message.usage;
		if (!usage) continue;
		const inputSide = (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
		// Output-only reports are provider glitches, not real anchors.
		if (inputSide <= 0) continue;
		const reported =
			usage.totalTokens && usage.totalTokens > 0 ? usage.totalTokens : inputSide + (usage.output ?? 0);
		if (reported > 0 && (tokens === undefined || reported > tokens)) tokens = reported;
	}
	return tokens;
}
