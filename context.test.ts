import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ContextBranchEntry, contextTokensFromBranch } from "./context.ts";

/** One assistant message entry with the given usage and stop reason. */
function assistant(
	usage: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; totalTokens?: number },
	stopReason = "toolUse",
): ContextBranchEntry {
	return { type: "message", message: { role: "assistant", stopReason, usage } };
}

/** A provider-glitch report: output tokens only, the whole input side zero. */
const GLITCH = { input: 0, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: 40 };

/** A real report: cache-read dominates, like a warm-cache turn. */
const REAL = { input: 0, output: 745, cacheRead: 35603, cacheWrite: 1638, totalTokens: 37986 };

describe("contextTokensFromBranch", () => {
	it("is undefined before any assistant report", () => {
		assert.equal(contextTokensFromBranch([]), undefined);
		assert.equal(
			contextTokensFromBranch([{ type: "message", message: { role: "user" } }]),
			undefined,
		);
	});

	it("is undefined when every report is output-only", () => {
		assert.equal(contextTokensFromBranch([assistant(GLITCH), assistant(GLITCH)]), undefined);
	});

	it("takes the max of sane reports, so later glitches cannot collapse the reading", () => {
		const branch = [
			assistant({ ...REAL, totalTokens: 8315, cacheRead: 8005, cacheWrite: 0, output: 310 }),
			assistant(GLITCH), // the kimi-k3 first-turn glitch
			assistant(REAL),
			assistant(GLITCH),
		];
		assert.equal(contextTokensFromBranch(branch), 37986);
	});

	it("keeps the earlier high-water mark when a later real report reads lower", () => {
		const branch = [assistant(REAL), assistant({ ...REAL, totalTokens: 13391 })];
		assert.equal(contextTokensFromBranch(branch), 37986);
	});

	it("resets on compaction and context_edit entries", () => {
		for (const resetType of ["compaction", "context_edit"]) {
			const branch = [
				assistant(REAL),
				{ type: resetType } as ContextBranchEntry,
				assistant({ ...REAL, totalTokens: 5200 }),
			];
			assert.equal(contextTokensFromBranch(branch), 5200, resetType);
		}
	});

	it("is undefined again when only glitches follow a compaction", () => {
		const branch: ContextBranchEntry[] = [assistant(REAL), { type: "compaction" }, assistant(GLITCH)];
		assert.equal(contextTokensFromBranch(branch), undefined);
	});

	it("skips aborted and errored messages", () => {
		const branch = [
			assistant(REAL),
			assistant({ ...REAL, totalTokens: 99999 }, "aborted"),
			assistant({ ...REAL, totalTokens: 99999 }, "error"),
		];
		assert.equal(contextTokensFromBranch(branch), 37986);
	});

	it("sums the parts when totalTokens is missing or zero", () => {
		const usage = { input: 100, output: 50, cacheRead: 900, cacheWrite: 30 };
		assert.equal(contextTokensFromBranch([assistant(usage)]), 1080);
		assert.equal(contextTokensFromBranch([assistant({ ...usage, totalTokens: 0 })]), 1080);
	});

	it("ignores non-assistant messages and entries without usage", () => {
		const branch: ContextBranchEntry[] = [
			{ type: "message", message: { role: "toolResult", usage: REAL } },
			{ type: "message", message: { role: "assistant" } },
			{ type: "model_change" },
			assistant(REAL),
		];
		assert.equal(contextTokensFromBranch(branch), 37986);
	});
});
