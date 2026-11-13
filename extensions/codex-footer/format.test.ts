import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	contextGauge,
	describeLocation,
	detectAction,
	type GitStatus,
	gitPieces,
	isWip,
	parseGitStatus,
	shortModelName,
	shortPath,
	truncateMiddle,
} from "./format.ts";

const porcelain = (...l: string[]) => l.join("\n");
/** The segment as text, branch icon shown as `<b>`. */
const render = (s: GitStatus) =>
	gitPieces(s)
		.map((p) => p.text)
		.join("")
		.replace("\uF126 ", "<b>");
const base: GitStatus = { ahead: 0, behind: 0, stashes: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0 };

describe("parseGitStatus", () => {
	it("reads branch, upstream, ahead/behind, stashes and entry counts", () => {
		const s = parseGitStatus(
			porcelain(
				"# branch.oid 8545f9180d4211448bb1e03c8944363141344d08",
				"# branch.head feat/x",
				"# branch.upstream origin/feat/x",
				"# branch.ab +2 -1",
				"1 M. N... 100644 100644 100644 a b src/staged.ts",
				"1 .M N... 100644 100644 100644 a b src/modified.ts",
				"1 MM N... 100644 100644 100644 a b src/both.ts",
				"2 R. N... 100644 100644 100644 a b R100 new.ts\told.ts",
				"u UU N... 100644 100644 100644 100644 a b c conflict.ts",
				"? notes.md",
				"? scratch/",
				"# stash 2",
			),
		);
		assert.deepEqual(s, {
			...base,
			commit: "8545f9180d4211448bb1e03c8944363141344d08",
			branch: "feat/x",
			remoteBranch: "feat/x",
			ahead: 2,
			behind: 1,
			stashes: 2,
			staged: 3,
			unstaged: 2,
			untracked: 2,
			conflicts: 1,
		});
	});
	it("has no branch when detached and no commit before the first one", () => {
		const detached = parseGitStatus(porcelain("# branch.oid 8545f9180d42", "# branch.head (detached)"));
		assert.equal(detached.branch, undefined);
		assert.equal(detached.commit, "8545f9180d42");
		assert.equal(parseGitStatus(porcelain("# branch.oid (initial)", "# branch.head main")).commit, undefined);
	});
});

describe("gitPieces (p10k my_git_formatter)", () => {
	it("shows only the branch when clean and in sync", () => {
		assert.equal(render({ ...base, branch: "main", remoteBranch: "main" }), "<b>main");
	});
	it("orders everything like the prompt", () => {
		const s: GitStatus = {
			...base,
			branch: "feat/x",
			remoteBranch: "other",
			wip: true,
			behind: 1,
			ahead: 2,
			stashes: 1,
			action: "merge",
			conflicts: 1,
			staged: 2,
			unstaged: 3,
			untracked: 4,
		};
		assert.equal(render(s), "<b>feat/x:other wip ⇣1⇡2 *1 merge ~1 +2 !3 ?4");
	});
	it("puts a space before ahead only when not behind", () => {
		assert.equal(render({ ...base, branch: "b", ahead: 2 }), "<b>b ⇡2");
	});
	it("uses the p10k colour roles", () => {
		const colors = gitPieces({ ...base, branch: "b", staged: 1, untracked: 1, conflicts: 1 }).map((p) => p.color);
		assert.deepEqual(colors, ["clean", "conflicted", "modified", "untracked"]);
	});
	it("shows a tag, else @commit, when detached", () => {
		assert.equal(render({ ...base, commit: "8545f9180d42", tag: "v1.2.0" }), "#v1.2.0");
		assert.equal(render({ ...base, commit: "8545f9180d42" }), "@8545f918");
	});
	it("truncates long names in the middle", () => {
		assert.equal(truncateMiddle("feat/order-history-export-to-csv-v2"), "feat/order-h…rt-to-csv-v2");
		assert.equal(truncateMiddle("feat/short"), "feat/short");
	});
});

describe("detectAction and isWip", () => {
	const has = (...names: string[]) => (n: string) => names.includes(n);
	it("names the in-progress operation from git dir markers", () => {
		assert.equal(detectAction(has("rebase-merge", "rebase-merge/interactive")), "rebase-i");
		assert.equal(detectAction(has("MERGE_HEAD")), "merge");
		assert.equal(detectAction(has("CHERRY_PICK_HEAD")), "cherry-pick");
		assert.equal(detectAction(has()), undefined);
	});
	it("spots wip as a whole word", () => {
		assert.equal(isWip("wip: footer"), true);
		assert.equal(isWip("feat: WIP footer"), true);
		assert.equal(isWip("feat: wipe cache"), false);
	});
});

describe("describeLocation", () => {
	const home = "/Users/me";
	it("shows the path outside git", () => {
		assert.deepEqual(describeLocation("/Users/me/.pi/agent", undefined, home), { icon: "📁", label: "~/.pi/agent" });
	});
	it("shows the repository name and subdirectory in a main checkout", () => {
		const git = { gitDir: "/w/my-app/.git", commonDir: "/w/my-app/.git", toplevel: "/w/my-app" };
		assert.deepEqual(describeLocation("/w/my-app", git, home), { icon: "📁", label: "my-app" });
		assert.deepEqual(describeLocation("/w/my-app/packages/web", git, home), {
			icon: "📁",
			label: "my-app/packages/web",
		});
	});
	it("shows main repository and worktree in a linked worktree", () => {
		const git = {
			gitDir: "/w/my-app/.git/worktrees/feature-x",
			commonDir: "/w/my-app/.git",
			toplevel: "/h/worktrees/my-app/feature-x",
		};
		assert.deepEqual(describeLocation("/h/worktrees/my-app/feature-x", git, home), {
			icon: "🌳",
			label: "my-app › feature-x",
		});
	});
});

describe("shortModelName", () => {
	it("shortens Claude ids, with or without a provider prefix", () => {
		assert.equal(shortModelName("claude-opus-4-1"), "opus 4.1");
		assert.equal(shortModelName("anthropic/claude-sonnet-4-5"), "sonnet 4.5");
	});
	it("leaves other ids alone", () => {
		assert.equal(shortModelName("gpt-5.1-codex"), "gpt-5.1-codex");
		assert.equal(shortModelName("no-model"), "no-model");
	});
});

describe("shortPath", () => {
	const home = "/Users/me";
	it("keeps short paths, with ~ for home", () => {
		assert.equal(shortPath("/Users/me/.pi/agent", 24, home), "~/.pi/agent");
		assert.equal(shortPath("/Users/me", 24, home), "~");
		assert.equal(shortPath("/Users/meow/x", 24, home), "/Users/meow/x");
	});
	it("keeps the last two segments of long paths", () => {
		assert.equal(shortPath("/Users/me/workspace/work/my-app-monorepo", 24, home), "…/work/my-app-monorepo");
		assert.equal(
			shortPath("/Users/me/.worktrees/my-app/feature-x-long-name", 24, home),
			"…/my-app/feature-x-long-name",
		);
	});
});

describe("contextGauge", () => {
	it("drains as context is used", () => {
		assert.deepEqual(contextGauge(0), { filled: "▰▰▰▰▰▰▰▰▰▰", empty: "", text: "100%", level: "ok" });
		assert.deepEqual(contextGauge(36), { filled: "▰▰▰▰▰▰", empty: "▱▱▱▱", text: "64%", level: "ok" });
	});
	it("warns when low and says what to do when critical", () => {
		assert.equal(contextGauge(75).level, "low");
		assert.deepEqual(contextGauge(90), { filled: "▰", empty: "▱▱▱▱▱▱▱▱▱", text: "10% · compact soon", level: "critical" });
	});
	it("shows an empty grey gauge when usage is unknown", () => {
		assert.deepEqual(contextGauge(null), { filled: "", empty: "▱▱▱▱▱▱▱▱▱▱", text: "?%", level: "unknown" });
	});
});
