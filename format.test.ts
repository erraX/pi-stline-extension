import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	contextItems,
	formatCost,
	locationItems,
	modelItems,
	titleItems,
	usageItems,
} from "./format.ts";
import { type Painter, renderRows, visibleWidth } from "./line.ts";

/** Wraps every painted run in one escape pair, enough to exercise the ANSI-aware layout. */
const fakePainter = (appearance: "dark" | "light" = "dark"): Painter => ({
	appearance,
	fg: (_color, text) => `\x1b[36m${text}\x1b[39m`,
	fgLiteral: (_literal, text) => `\x1b[38;2;1;2;3m${text}\x1b[39m`,
});

describe("usageItems", () => {
	it("shows the session cost", () => {
		const items = usageItems({ costUsd: 0.7455 });
		assert.deepEqual(items.map((item) => item.id), ["cost"]);
		assert.equal(items[0].text, "$0.75");
	});

	it("hides the cost until the first priced turn", () => {
		assert.deepEqual(usageItems({}).map((item) => item.id), []);
	});

	it("shows the session output tokens", () => {
		const items = usageItems({ outputTokens: 12_400 });
		assert.deepEqual(items.map((item) => item.id), ["output"]);
		assert.equal(items[0].text, "↑ 12k");
	});

	it("keeps the cost neutral until it crosses the warning threshold", () => {
		const [low] = usageItems({ costUsd: 3.5 });
		assert.equal(low.parts![0]!.color, "muted");
		const [high] = usageItems({ costUsd: 5 });
		assert.equal(high.parts![0]!.color, "warning");
	});

	it("shows the cache hit share once cache reads exist", () => {
		const items = usageItems({ inputTokens: 10_000, cacheReadTokens: 90_000 });
		assert.deepEqual(items.map((item) => item.id), ["cache"]);
		assert.equal(items[0].text, "90%");
		assert.deepEqual(
			usageItems({ costUsd: 1.2, inputTokens: 10_000, cacheReadTokens: 90_000 }).map((item) => item.id),
			["cost", "cache"],
		);
		assert.deepEqual(usageItems({ inputTokens: 10_000 }).map((item) => item.id), []);
		// Cache writes count as input-side tokens, and a warm cache shows the
		// decimal rather than rounding up to a fake 100%.
		assert.equal(usageItems({ inputTokens: 500, cacheReadTokens: 249_000, cacheWriteTokens: 500 })[0]!.text, "99.6%");
		assert.equal(usageItems({ cacheReadTokens: 250_000 })[0]!.text, "100%");
	});
});

describe("contextItems", () => {
	it("renders the context window as a bar with used tokens", () => {
		const [item] = contextItems({ promptTokens: 130000, contextWindowTokens: 260000 });
		assert.equal(item.text, "\uf0e7  ██████████░░░░░░░░░░ 130k/260k · 50%");
	});

	it("rounds the context bar to whole cells and clamps overage to a full bar", () => {
		const [third] = contextItems({ promptTokens: 100000, contextWindowTokens: 300000 });
		assert.equal(third.text, "\uf0e7  ███████░░░░░░░░░░░░░ 100k/300k · 33%");
		const [full] = contextItems({ promptTokens: 600_000, contextWindowTokens: 500_000 });
		assert.equal(full.text, "\uf0e7  ████████████████████ 600k/500k · 100%");
	});

	it("marks missing occupancy as unknown even when the catalog has a window", () => {
		const [item] = contextItems({ inputTokens: 500000, contextWindowTokens: 200000 });
		assert.equal(item.text, "\uf0e7  ?/200k");
	});

	it("shows a measured empty context rather than treating zero as unavailable", () => {
		const [item] = contextItems({ promptTokens: 0, contextWindowTokens: 200000 });
		assert.equal(item.text, "\uf0e7  ░░░░░░░░░░░░░░░░░░░░ 0/200k · 0%");
	});

	it("keeps the plain context size when the window is unknown", () => {
		const [item] = contextItems({ promptTokens: 218519 });
		assert.equal(item.text, "\uf0e7  219k");
	});

	it("paints the context bar with a green-to-red gradient keyed to the theme appearance", () => {
		const [item] = contextItems({ promptTokens: 130000, contextWindowTokens: 260000 }, { appearance: "dark" });
		const filled = item.parts!.filter((part) => part.literal && part.text !== "\uf0e7  ");
		assert.ok(filled.length > 1);
		assert.ok(filled.every((part) => part.color!.startsWith("#")));
		assert.notEqual(filled[0].color, filled.at(-1)!.color);
		const [light] = contextItems({ promptTokens: 130000, contextWindowTokens: 260000 }, { appearance: "light" });
		assert.notEqual(light.parts!.find((part) => part.literal)!.color, filled[0].color);
		// Free cells lift above dim on a light theme so the track stays visible.
		const free = light.parts!.find((part) => part.text === "░")!;
		assert.equal(free.literal, true);
		assert.equal(free.color, "okhsl(229 7% 45%)");
	});
});

describe("locationItems", () => {
	it("marks a linked worktree after the branch", () => {
		const [item] = locationItems({ cwd: "/tmp/proj", gitBranch: "main", gitWorktree: true });
		assert.equal(item.text, "\uf07b  /tmp/proj  \ue725  main (worktree)");
		const [main] = locationItems({ cwd: "/tmp/proj", gitBranch: "main", gitWorktree: false });
		assert.equal(main.text, "\uf07b  /tmp/proj  \ue725  main");
	});

	it("shows tracked diff totals in green and red, and stays quiet on a clean tree", () => {
		const [dirty] = locationItems({ cwd: "/tmp/proj", gitBranch: "main", gitInsertions: 2131, gitDeletions: 347 });
		assert.equal(dirty.text, "\uf07b  /tmp/proj  \ue725  main  +2131 -347");
		assert.equal(dirty.parts!.at(-3)!.color, "success");
		assert.equal(dirty.parts!.at(-1)!.color, "error");
		const [clean] = locationItems({ cwd: "/tmp/proj", gitBranch: "main", gitInsertions: 0, gitDeletions: 0 });
		assert.equal(clean.text, "\uf07b  /tmp/proj  \ue725  main");
	});

	it("shows one-sided diff totals with a zero on the other side", () => {
		const [item] = locationItems({ cwd: "/tmp/proj", gitInsertions: 0, gitDeletions: 12 });
		assert.equal(item.text, "\uf07b  /tmp/proj  +0 -12");
	});
});

describe("modelItems", () => {
	it("shows the model id with its thinking level", () => {
		const [item] = modelItems({ modelId: "kimi-k3", thinking: "max", hasThinking: true });
		assert.equal(item.text, "\uf2db  kimi-k3 · max");
		assert.equal(item.parts!.at(-1)!.color, "thinkingMax");
		const [plain] = modelItems({ modelId: "kimi-k3" });
		assert.equal(plain.text, "\uf2db  kimi-k3");
		assert.deepEqual(modelItems({}), []);
	});
});

describe("titleItems", () => {
	it("collapses whitespace so no tab or newline reaches the terminal", () => {
		assert.equal(titleItems({ title: "a\tb\r\nc" })[0]?.text, "a b");
		assert.equal(titleItems({ title: "\n" }).length, 0);
	});
});

describe("renderRows", () => {
	it("renders two rows with a full context", () => {
		const rows = renderRows(
			{ cwd: "/tmp/proj", modelId: "kimi-k3", promptTokens: 1300, contextWindowTokens: 200000, costUsd: 0.42 },
			80,
		);
		assert.equal(rows.length, 2);
	});

	it("right-aligns the session title on the location row", () => {
		const row = renderRows({ cwd: "/tmp/proj", title: "footer polish" }, 60)[0];
		assert.equal(visibleWidth(row), 60);
		assert.ok(row.endsWith("footer polish"));
	});

	it("keeps the location row a single terminal row for a multi-line title", () => {
		// A raw newline in a painted row consumes extra terminal rows and desyncs
		// the differential renderer; the title keeps its first line only.
		const rows = renderRows({ cwd: "/tmp/proj", title: "first line\n\n/Users/mni/x.png\nsecond line" }, 120);
		assert.equal(rows.length, 2);
		for (const row of rows) assert.ok(!row.includes("\n"));
		assert.ok(rows[0].includes("first line"));
		assert.ok(!rows[0].includes("second line"));
	});

	it("paints segments with the painter while plain rendering keeps the bare text", () => {
		const context = { cwd: "/tmp/proj", gitBranch: "main", modelId: "kimi-k3" };
		const plain = renderRows(context, 80);
		assert.equal(plain[0], "\uf07b  /tmp/proj  \ue725  main");
		const themed = renderRows(context, 80, fakePainter());
		assert.ok(themed[0].includes("\x1b["));
		assert.ok(themed[1].includes("\x1b["));
		assert.equal(visibleWidth(themed[0]), visibleWidth(plain[0]));
		assert.equal(visibleWidth(themed[1]), visibleWidth(plain[1]));
	});

	it("truncates a painted row by cell width and closes the color before the ellipsis", () => {
		const row = renderRows({ promptTokens: 130000, contextWindowTokens: 260000 }, 14, fakePainter())[1];
		// fit() cuts the body to width - 1 cells and closes the color; the … itself
		// is one terminal cell (two by this module's ambiguous-width accounting).
		assert.match(row, /\x1b\[39m…$/);
		assert.equal(visibleWidth(row.slice(0, -1)), 13);
	});

	it("keeps a right-aligned painted model row within the width", () => {
		const row = renderRows({ modelId: "kimi-k3", thinking: "high", hasThinking: true }, 40, fakePainter())[1];
		assert.equal(visibleWidth(row), 40);
		assert.ok(row.includes("kimi-k3"));
	});

	it("the full usage row fits the width at every terminal size", () => {
		// The usage row mixes ambiguous-width glyphs (│ ↑) that this module counts
		// as two columns and pi-tui as one; fitted by the wider accounting it can
		// never wrap in the differential renderer.
		const context = {
			costUsd: 36.06,
			inputTokens: 1000,
			outputTokens: 132_000,
			cacheReadTokens: 92_000,
			promptTokens: 267_000,
			contextWindowTokens: 500_000,
			modelId: "kimi-k3",
			thinking: "high",
			hasThinking: true,
		};
		for (const width of [80, 100, 120, 160, 213]) {
			const rows = renderRows(context, width);
			for (const row of rows) assert.ok(visibleWidth(row) <= width);
			// The elastic row is exact: the bar reflows into every leftover column.
			assert.equal(visibleWidth(rows[1]), width);
		}
	});

	it("caps the context bar on ultrawide terminals and keeps the model right-aligned", () => {
		const row = renderRows({ promptTokens: 130000, contextWindowTokens: 260000, modelId: "kimi-k3" }, 300)[1];
		assert.equal(visibleWidth(row), 300);
		assert.equal((row.match(/[█░]/g) ?? []).length, 20);
		assert.ok(row.endsWith("kimi-k3"));
	});

	it("reflows the context bar into the columns the other clusters leave, up to the cap", () => {
		const context = { promptTokens: 130000, contextWindowTokens: 260000, modelId: "kimi-k3" };
		const wide = renderRows(context, 60)[1];
		const narrow = renderRows(context, 48)[1];
		assert.equal(visibleWidth(wide), 60);
		assert.equal(visibleWidth(narrow), 48);
		const cells = (row: string) => (row.match(/[█░]/g) ?? []).length;
		assert.ok(cells(wide) > cells(narrow));
	});

	it("separates the usage cluster with dots and the bar zone with a pipe", () => {
		const row = renderRows(
			{
				costUsd: 1.2,
				inputTokens: 10_000,
				cacheReadTokens: 90_000,
				outputTokens: 1200,
				promptTokens: 130000,
				contextWindowTokens: 260000,
			},
			100,
		)[1];
		assert.ok(row.includes("$1.20 · 90% · ↑ 1.2k │ "));
	});

	it("draws each extra status on its own row", () => {
		const rows = renderRows({ cwd: "/tmp/proj" }, 80, undefined, ["\uf4a1 plan mode", "relay: connected"]);
		assert.equal(rows.length, 4);
		assert.equal(rows[2], "\uf4a1 plan mode");
		assert.equal(rows[3], "relay: connected");
		assert.deepEqual(
			renderRows({ cwd: "/tmp/proj" }, 80, undefined, ["  "]),
			renderRows({ cwd: "/tmp/proj" }, 80),
		);
	});
});

describe("formatCost", () => {
	it("rounds to cents and marks sub-cent amounts", () => {
		assert.equal(formatCost(0), "$0.00");
		assert.equal(formatCost(0.004), "<$0.01");
		assert.equal(formatCost(1.2352), "$1.24");
	});
});
