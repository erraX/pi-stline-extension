/**
 * Pure formatting for the footer (no TUI imports, so it is testable).
 */

import { homedir } from "node:os";
import { basename, dirname, relative } from "node:path";

/** `claude-sonnet-4-5` → `sonnet 4.5`; ids that do not follow the Claude pattern stay as they are. */
export function shortModelName(id: string): string {
	const name = id.split("/").pop() ?? id;
	const claude = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(name);
	return claude ? `${claude[1]} ${claude[2]}.${claude[3]}` : name;
}

/** `~` for home; paths longer than `max` keep their last two segments: `…/work/my-app`. */
export function shortPath(path: string, max = 24, home = homedir()): string {
	const p = path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
	if (p.length <= max) return p;
	const segments = p.split("/").filter(Boolean);
	return segments.length > 2 ? `…/${segments.slice(-2).join("/")}` : p;
}

export type GaugeLevel = "ok" | "low" | "critical" | "unknown";

export type Gauge = {
	/** Filled and empty parts of the bar, coloured separately by the caller. */
	filled: string;
	empty: string;
	text: string;
	level: GaugeLevel;
};

export const GAUGE_WIDTH = 10;

/**
 * What the footer shows about git, mirroring the fields powerlevel10k's
 * `my_git_formatter` reads from gitstatus (VCS_STATUS_*).
 */
export type GitStatus = {
	/** Local branch; absent when HEAD is detached. */
	branch?: string;
	/** Full commit id of HEAD (`(initial)` before the first commit is dropped). */
	commit?: string;
	/** Tag pointing at HEAD, looked up only when detached. */
	tag?: string;
	/** Upstream branch name without the remote (`origin/feat/x` → `feat/x`). */
	remoteBranch?: string;
	ahead: number;
	behind: number;
	stashes: number;
	staged: number;
	unstaged: number;
	untracked: number;
	conflicts: number;
	/** In-progress operation: merge, rebase-i, cherry-pick, … */
	action?: string;
	/** HEAD's commit summary mentions wip. */
	wip?: boolean;
};

/** Parse `git status --porcelain=v2 --branch --show-stash`. Tag, action and wip come from elsewhere. */
export function parseGitStatus(text: string): GitStatus {
	const s: GitStatus = { ahead: 0, behind: 0, stashes: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0 };
	for (const line of text.split("\n")) {
		if (line.startsWith("# branch.oid ")) {
			const oid = line.slice(13).trim();
			if (oid !== "(initial)") s.commit = oid;
		} else if (line.startsWith("# branch.head ")) {
			const head = line.slice(14).trim();
			if (head !== "(detached)") s.branch = head;
		} else if (line.startsWith("# branch.upstream ")) {
			const upstream = line.slice(18).trim();
			const slash = upstream.indexOf("/");
			s.remoteBranch = slash >= 0 ? upstream.slice(slash + 1) : upstream;
		} else if (line.startsWith("# stash ")) s.stashes = Number(line.slice(8)) || 0;
		else if (line.startsWith("# branch.ab ")) {
			const ab = /\+(\d+)\s+-(\d+)/.exec(line);
			if (ab) {
				s.ahead = Number(ab[1]);
				s.behind = Number(ab[2]);
			}
		} else if (line.startsWith("1 ") || line.startsWith("2 ")) {
			const xy = line.slice(2, 4);
			if (xy[0] !== ".") s.staged++;
			if (xy[1] !== ".") s.unstaged++;
		} else if (line.startsWith("u ")) s.conflicts++;
		else if (line.startsWith("? ")) s.untracked++;
	}
	return s;
}

/**
 * The in-progress operation gitstatus reports as VCS_STATUS_ACTION, from the
 * marker files in the git dir. `exists` is relative to the git dir.
 */
export function detectAction(exists: (name: string) => boolean): string | undefined {
	if (exists("rebase-merge")) return exists("rebase-merge/interactive") ? "rebase-i" : "rebase-m";
	if (exists("rebase-apply")) {
		if (exists("rebase-apply/rebasing")) return "rebase";
		return exists("rebase-apply/applying") ? "am" : "am/rebase";
	}
	if (exists("MERGE_HEAD")) return "merge";
	if (exists("CHERRY_PICK_HEAD")) return "cherry-pick";
	if (exists("REVERT_HEAD")) return "revert";
	if (exists("BISECT_LOG")) return "bisect";
	return undefined;
}

/** p10k's test: `wip` or `WIP` as a whole word in the commit summary. */
export const isWip = (summary: string) => /(^|[^A-Za-z0-9])(wip|WIP)([^A-Za-z0-9]|$)/.test(summary);

/** p10k: names over 32 characters keep their first and last 12 around an ellipsis. */
export const truncateMiddle = (s: string) => (s.length > 32 ? `${s.slice(0, 12)}…${s.slice(-12)}` : s);

/** powerlevel10k's VCS branch icon (Nerd Font `nf-fa-code_fork`, U+F126) and its trailing space. */
export const BRANCH_ICON = "\uF126 ";

/** p10k colour roles: `clean` 103, `modified` 178, `untracked` 39, `conflicted` 196, `meta` default. */
export type GitColor = "meta" | "clean" | "modified" | "untracked" | "conflicted";
export type Piece = { color: GitColor; text: string };

/**
 * The git segment exactly as `my_git_formatter` in ~/.p10k.zsh builds it, as
 * coloured pieces to concatenate (spacing included):
 *   \uF126 feat/x:other wip ⇣1⇡2 *1 merge ~1 +2 !3 ?4
 * A clean tree adds nothing after the branch.
 */
export function gitPieces(s: GitStatus): Piece[] {
	const p: Piece[] = [];
	if (s.branch) p.push({ color: "clean", text: `${BRANCH_ICON}${truncateMiddle(s.branch)}` });
	else if (s.tag) p.push({ color: "meta", text: "#" }, { color: "clean", text: truncateMiddle(s.tag) });
	else if (s.commit) p.push({ color: "meta", text: "@" }, { color: "clean", text: s.commit.slice(0, 8) });
	if (s.remoteBranch && s.remoteBranch !== s.branch) {
		p.push({ color: "meta", text: ":" }, { color: "clean", text: s.remoteBranch });
	}
	if (s.wip) p.push({ color: "modified", text: " wip" });
	if (s.behind) p.push({ color: "clean", text: ` ⇣${s.behind}` });
	if (s.ahead) p.push({ color: "clean", text: `${s.behind ? "" : " "}⇡${s.ahead}` });
	if (s.stashes) p.push({ color: "clean", text: ` *${s.stashes}` });
	if (s.action) p.push({ color: "conflicted", text: ` ${s.action}` });
	if (s.conflicts) p.push({ color: "conflicted", text: ` ~${s.conflicts}` });
	if (s.staged) p.push({ color: "modified", text: ` +${s.staged}` });
	if (s.unstaged) p.push({ color: "modified", text: ` !${s.unstaged}` });
	if (s.untracked) p.push({ color: "untracked", text: ` ?${s.untracked}` });
	return p;
}

/** Absolute paths from `git rev-parse --path-format=absolute --git-dir --git-common-dir --show-toplevel`. */
export type GitLocation = { gitDir: string; commonDir: string; toplevel: string };

/**
 * Where the session is, as an icon and a label:
 *   📁 ~/.pi/agent                         not a git repository
 *   📁 my-app/packages/web                 main checkout (repo name + subdirectory)
 *   🌳 my-app › feature-x                   linked worktree (main repo › worktree)
 */
export function describeLocation(cwd: string, git: GitLocation | undefined, home = homedir()): { icon: string; label: string } {
	if (!git) return { icon: "📁", label: shortPath(cwd, 24, home) };
	const sub = relative(git.toplevel, cwd);
	const suffix = sub && !sub.startsWith("..") ? `/${shortPath(sub, 24, home)}` : "";
	const isWorktree = git.gitDir !== git.commonDir;
	if (!isWorktree) return { icon: "📁", label: `${basename(git.toplevel)}${suffix}` };
	// `<repo>/.git` for a normal repository; a bare one is `<repo>.git` or `<repo>`.
	const mainRepo =
		basename(git.commonDir) === ".git" ? basename(dirname(git.commonDir)) : basename(git.commonDir).replace(/\.git$/, "");
	return { icon: "🌳", label: `${mainRepo} › ${basename(git.toplevel)}${suffix}` };
}

/** Remaining context as a battery: full when the session is fresh, draining as it fills. */
export function contextGauge(percentUsed: number | null | undefined, width = GAUGE_WIDTH): Gauge {
	if (percentUsed === null || percentUsed === undefined) {
		return { filled: "", empty: "▱".repeat(width), text: "?%", level: "unknown" };
	}
	const left = Math.max(0, Math.min(100, Math.round(100 - percentUsed)));
	const cells = Math.round((left / 100) * width);
	const level: GaugeLevel = left < 15 ? "critical" : left < 30 ? "low" : "ok";
	return {
		filled: "▰".repeat(cells),
		empty: "▱".repeat(width - cells),
		text: level === "critical" ? `${left}% · compact soon` : `${left}%`,
		level,
	};
}
