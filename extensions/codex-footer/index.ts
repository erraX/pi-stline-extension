/**
 * Two-sided footer: where you are on the left, what is running on the right.
 *
 *   🌳 my-app › feature-x   feat/csv ⇡2 +1 !3 ?2  ● Working  🔨 relay …    sonnet 4.5 high  ▰▰▰▰▰▰▱▱▱▱ 64%
 *
 * Left: location (📁 repo/subdir, 🌳 main repo › worktree, or the path outside
 * git), the git segment, "Working" while the agent runs, extension statuses
 * (relay, …). Right: model and thinking level, and the remaining context as a
 * battery that turns yellow under 30% and red under 15%.
 *
 * The git segment and the location colours follow the user's powerlevel10k
 * prompt (~/.p10k.zsh, lean style): `my_git_formatter`'s symbols, order and
 * 256-colour roles (branch/sync 103, staged/unstaged 178, untracked 39,
 * conflicts/action 196) and the dir segment's 31 with a bold 39 anchor. See
 * gitPieces() in format.ts.
 *
 * Git state is read with `git status --porcelain=v2 --branch --show-stash` and
 * `--no-optional-locks` (never takes the index lock the agent's own git
 * commands need), plus marker files for the in-progress action, the HEAD
 * summary for `wip`, and the tag when detached. It is cached and refreshed on
 * session start, branch change, file-changing tool calls, when the agent
 * settles, and every 10s for changes made outside pi. Rendering never runs git.
 *
 * The branch icon is p10k's Nerd Font glyph (U+F126); pi measures it as one
 * column, as the terminal draws it, so it needs no special handling.
 *
 * When both sides do not fit on one line, the left side wraps and the right side
 * gets its own right-aligned line.
 *
 * Left out on purpose: "Ready" (idle is the default state) and the context
 * window size (static; the remaining percentage already reflects it).
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
	contextGauge,
	describeLocation,
	detectAction,
	type GaugeLevel,
	type GitColor,
	type GitLocation,
	type GitStatus,
	gitPieces,
	isWip,
	parseGitStatus,
	shortModelName,
} from "./format.ts";

const GAP = "  ";

/** Extension status keys to hide from the footer. */
const HIDDEN_STATUS_KEYS = new Set(["mcp"]);

type ThemeColor = Parameters<Theme["fg"]>[0];

const GAUGE_BAR: Record<GaugeLevel, ThemeColor> = { ok: "success", low: "warning", critical: "error", unknown: "dim" };
const GAUGE_TEXT: Record<GaugeLevel, ThemeColor> = { ok: "muted", low: "warning", critical: "error", unknown: "dim" };

/** 256-colour foreground, as p10k's `%NNNF`. */
const fg256 = (n: number, s: string) => `\x1b[38;5;${n}m${s}\x1b[39m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;

/** p10k my_git_formatter colour roles; `meta` is the default foreground (`%f`). */
const GIT_256: Record<Exclude<GitColor, "meta">, number> = { clean: 103, modified: 178, untracked: 39, conflicted: 196 };
/** p10k dir segment: POWERLEVEL9K_DIR_FOREGROUND and the bold DIR_ANCHOR_FOREGROUND. */
const DIR_256 = 31;
const DIR_ANCHOR_256 = 39;


/** Tool calls that may change the working tree or HEAD. */
const GIT_REFRESH_TOOLS = new Set(["edit", "write", "bash"]);
const GIT_DEBOUNCE_MS = 300;
const GIT_POLL_MS = 10_000;

type GitInfo = { cwd: string; location?: GitLocation; status?: GitStatus };

/** Greedily pack parts into lines that fit `width`, joined by `sep`. */
function wrapParts(parts: string[], sep: string, width: number): string[] {
	const lines: string[] = [];
	let current = "";
	let currentWidth = 0;
	const sepWidth = visibleWidth(sep);

	for (const part of parts) {
		const partWidth = visibleWidth(part);
		if (current === "") {
			current = part;
			currentWidth = partWidth;
		} else if (currentWidth + sepWidth + partWidth <= width) {
			current += sep + part;
			currentWidth += sepWidth + partWidth;
		} else {
			lines.push(current);
			current = part;
			currentWidth = partWidth;
		}
	}
	if (current !== "") lines.push(current);

	return lines.map((line) => truncateToWidth(line, width));
}

export default function (pi: ExtensionAPI) {
	let working = false;
	let requestRender: (() => void) | undefined;
	let cwd = process.cwd();
	let git: GitInfo | undefined;
	let gitBusy = false;
	let gitDebounce: ReturnType<typeof setTimeout> | undefined;
	let gitPoll: ReturnType<typeof setInterval> | undefined;

	const rerender = () => requestRender?.();

	async function refreshGit(): Promise<void> {
		if (gitBusy) return;
		gitBusy = true;
		const dir = cwd;
		try {
			let location = git?.cwd === dir ? git.location : undefined;
			if (!location) {
				const r = await pi.exec(
					"git",
					["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--show-toplevel"],
					{ cwd: dir, timeout: 2000 },
				);
				const [gitDir, commonDir, toplevel] = r.stdout.trim().split("\n");
				if (r.code !== 0 || !toplevel) {
					git = { cwd: dir };
					return;
				}
				location = { gitDir, commonDir, toplevel };
			}
			const run = (args: string[]) => pi.exec("git", ["--no-optional-locks", ...args], { cwd: dir, timeout: 3000 });
			const st = await run(["status", "--porcelain=v2", "--branch", "--show-stash"]);
			if (st.code !== 0) {
				git = { cwd: dir, location };
				return;
			}
			const status = parseGitStatus(st.stdout);
			const gitDir = location.gitDir;
			status.action = detectAction((name) => existsSync(join(gitDir, name)));
			if (status.commit) {
				const summary = await run(["log", "-1", "--format=%s"]);
				status.wip = summary.code === 0 && isWip(summary.stdout.trim());
				if (!status.branch) {
					const tag = await run(["describe", "--tags", "--exact-match", "HEAD"]);
					if (tag.code === 0) status.tag = tag.stdout.trim() || undefined;
				}
			}
			git = { cwd: dir, location, status };
		} catch {
			// Keep the last known state; the next refresh tries again.
		} finally {
			gitBusy = false;
			rerender();
		}
	}

	function scheduleGitRefresh(): void {
		if (gitDebounce) clearTimeout(gitDebounce);
		gitDebounce = setTimeout(() => {
			gitDebounce = undefined;
			void refreshGit();
		}, GIT_DEBOUNCE_MS);
	}

	pi.on("tool_execution_end", async (event) => {
		if (GIT_REFRESH_TOOLS.has(event.toolName)) scheduleGitRefresh();
	});

	pi.on("agent_start", async () => {
		working = true;
		rerender();
	});
	pi.on("agent_settled", async () => {
		working = false;
		rerender();
		scheduleGitRefresh();
	});
	pi.on("turn_end", async () => rerender());
	pi.on("model_select", async () => rerender());
	pi.on("thinking_level_select", async () => rerender());

	pi.on("session_start", async (_event, ctx) => {
		if (!ctx.hasUI) return;
		cwd = ctx.cwd;
		git = undefined;
		void refreshGit();
		if (!gitPoll) gitPoll = setInterval(() => void refreshGit(), GIT_POLL_MS);

		ctx.ui.setFooter((tui, theme, footerData) => {
			requestRender = () => tui.requestRender();
			const unsub = footerData.onBranchChange(() => {
				tui.requestRender();
				scheduleGitRefresh();
			});

			return {
				dispose: unsub,
				invalidate() {},
				render(width: number): string[] {
					// Left: where you are and what is happening.
					const info = git?.cwd === ctx.cwd ? git : undefined;
					const loc = describeLocation(ctx.cwd, info?.location);
					// p10k dir colours: the path in 31, its last segment (the anchor) bold 39.
					const arrow = loc.label.lastIndexOf("› ");
					const cut = Math.max(loc.label.lastIndexOf("/") + 1, arrow >= 0 ? arrow + 2 : 0);
					const left: string[] = [
						`${loc.icon} ${fg256(DIR_256, loc.label.slice(0, cut))}${bold(fg256(DIR_ANCHOR_256, loc.label.slice(cut)))}`,
					];
					const status = info?.status;
					if (status) {
						left.push(
							gitPieces(status)
								.map((p) => (p.color === "meta" ? theme.fg("text", p.text) : fg256(GIT_256[p.color], p.text)))
								.join(""),
						);
					} else {
						// Before the first git refresh lands, pi's own branch lookup fills in.
						const branch = footerData.getGitBranch();
						if (branch) left.push(fg256(GIT_256.clean, `\uF126 ${branch}`));
					}
					if (working) left.push(theme.fg("warning", "● Working"));
					for (const [key, text] of footerData.getExtensionStatuses()) {
						if (text && !HIDDEN_STATUS_KEYS.has(key)) left.push(text);
					}

					// Right: what is running and how much room is left.
					const right: string[] = [];
					const level = pi.getThinkingLevel();
					right.push(
						theme.fg("accent", shortModelName(ctx.model?.id ?? "no-model")) +
							(level !== "off" ? ` ${theme.fg("dim", level)}` : ""),
					);
					const usage = ctx.getContextUsage();
					if (usage) {
						const g = contextGauge(usage.percent);
						right.push(
							`${theme.fg(GAUGE_BAR[g.level], g.filled)}${theme.fg("dim", g.empty)} ${theme.fg(GAUGE_TEXT[g.level], g.text)}`,
						);
					}

					const l = left.join(GAP);
					const r = right.join(GAP);
					const lw = visibleWidth(l);
					const rw = visibleWidth(r);
					if (lw + GAP.length + rw <= width) return [l + " ".repeat(width - lw - rw) + r];
					const rightLine = rw <= width ? " ".repeat(width - rw) + r : truncateToWidth(r, width);
					return [...wrapParts(left, GAP, width), rightLine];
				},
			};
		});
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		if (ctx.hasUI) ctx.ui.setFooter(undefined);
		requestRender = undefined;
		if (gitDebounce) clearTimeout(gitDebounce);
		if (gitPoll) clearInterval(gitPoll);
		gitPoll = undefined;
	});
}
