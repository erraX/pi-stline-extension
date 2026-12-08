/**
 * The status line: two fixed rows plus one row per extension status:
 *
 *    ~/work/my-app    main (worktree)  +21 -3                    footer polish
 *   $0.75 · 90% · ↑ 12k │   ████████░░░░░░░░░░░░ 130k/260k · 50%    kimi-k3 · high
 *
 * Row one: where you are (home-shortened path, branch and worktree marker,
 * tracked diff totals) with the session title right-aligned. Row two: the
 * usage cluster (session cost, cache-hit share, output tokens, dot-separated),
 * a pipe, then the context bar - green through yellow to red as the window
 * fills, reflowing into every leftover column between six and twenty cells -
 * with the model and thinking level right-aligned. Extra statuses set by other
 * extensions (plan mode, …) each get their own row below.
 *
 * Data comes from pi's session: usage totals and cost are summed over the
 * session entries (the same convention as pi's built-in footer), context
 * occupancy scanned from the branch's assistant usage reports (see context.ts
 * for why not ctx.getContextUsage()), model and thinking from ctx.model and
 * pi.getThinkingLevel(), the title from the session name. Git is read with `git rev-parse --abbrev-ref HEAD --git-dir --git-common-dir` (the
 * worktree marker) and `git diff --numstat HEAD` (the +/- totals), cached and
 * refreshed on session start, branch change, file-changing tool calls, when
 * the agent settles, and every 10s. Rendering never runs git.
 *
 * Cursor-only items - fast mode, the max-mode dot, the "Next run" row,
 * the child-usage note - have no pi data source and are left out.
 *
 * The icons are Nerd Font glyphs; use a Nerd Font in your terminal.
 */

import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { parseColor } from "@earendil-works/pi-tui";
import { contextTokensFromBranch } from "./context.ts";
import type { StatusContext } from "./format.ts";
import { type Exec, type GitInfo, readGitInfo } from "./git.ts";
import { type Painter, renderRows } from "./line.ts";

type ThemeColor = Parameters<Theme["fg"]>[0];

/** Extension status keys to hide from the footer. */
const HIDDEN_STATUS_KEYS = new Set(["mcp"]);

/** Tool calls that may change the working tree or HEAD. */
const GIT_REFRESH_TOOLS = new Set(["edit", "write", "bash"]);
const GIT_DEBOUNCE_MS = 300;
const GIT_POLL_MS = 10_000;

const NO_GIT: GitInfo = {};

type UsageTotals = { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number };
type UsageLike =
	| { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: { total?: number } }
	| undefined;

export default function (pi: ExtensionAPI) {
	let cwd = process.cwd();
	let requestRender: (() => void) | undefined;
	let git: { cwd: string; info: GitInfo } | undefined;
	let gitBusy = false;
	let gitDebounce: ReturnType<typeof setTimeout> | undefined;
	let gitPoll: ReturnType<typeof setInterval> | undefined;
	let statsCache: { key: string; totals: UsageTotals } | undefined;
	let contextCache: { key: string; tokens: number | undefined } | undefined;

	const rerender = () => requestRender?.();

	const exec: Exec = async (command, args, options) => {
		const result = await pi.exec(command, args, options);
		return { code: result.code, stdout: result.stdout };
	};

	async function refreshGit(): Promise<void> {
		if (gitBusy) return;
		gitBusy = true;
		try {
			git = { cwd, info: await readGitInfo(exec, cwd) };
		} catch {
			git = { cwd, info: NO_GIT };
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

	/** Session usage totals, summed over every entry like pi's built-in footer; cached by the entries tail. */
	function sessionTotals(ctx: ExtensionContext): UsageTotals {
		const entries = ctx.sessionManager.getEntries();
		const key = `${entries.length}:${entries.at(-1)?.id ?? ""}`;
		if (statsCache?.key === key) return statsCache.totals;
		const totals: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
		const add = (usage: UsageLike) => {
			if (!usage) return;
			totals.input += usage.input ?? 0;
			totals.output += usage.output ?? 0;
			totals.cacheRead += usage.cacheRead ?? 0;
			totals.cacheWrite += usage.cacheWrite ?? 0;
			totals.cost += usage.cost?.total ?? 0;
		};
		for (const entry of entries) {
			if (entry.type === "usage") add(entry.usage);
			else if (entry.type === "message") {
				if (entry.message.role === "assistant" || entry.message.role === "toolResult") add(entry.message.usage);
			} else if (entry.type === "branch_summary" || entry.type === "compaction") add(entry.usage);
		}
		statsCache = { key, totals };
		return totals;
	}

	/** Context occupancy from the branch's sane usage reports; cached by the branch tail. */
	function contextTokens(ctx: ExtensionContext): number | undefined {
		const branch = ctx.sessionManager.getBranch();
		const key = `${branch.length}:${branch.at(-1)?.id ?? ""}`;
		if (contextCache?.key === key) return contextCache.tokens;
		const tokens = contextTokensFromBranch(branch);
		contextCache = { key, tokens };
		return tokens;
	}

	pi.on("tool_execution_end", async (event) => {
		if (GIT_REFRESH_TOOLS.has(event.toolName)) scheduleGitRefresh();
	});

	pi.on("agent_settled", async () => {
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
				scheduleGitRefresh();
			});

			const painter: Painter = {
				appearance: theme.appearance,
				fg: (color, text) => theme.fg(color as ThemeColor, text),
				fgLiteral: (literal, text) => theme.style(text, { fg: parseColor(literal) }),
			};

			return {
				dispose: unsub,
				invalidate() {},
				render(width: number): string[] {
					const totals = sessionTotals(ctx);
					const tokens = contextTokens(ctx);
					const context: StatusContext = {
						cwd: ctx.cwd,
						title: ctx.sessionManager.getSessionName() || undefined,
						...(git?.cwd === ctx.cwd ? git.info : NO_GIT),
						modelId: ctx.model?.id,
						hasThinking: ctx.model?.reasoning,
						thinking: pi.getThinkingLevel(),
						promptTokens: tokens,
						contextWindowTokens: ctx.model?.contextWindow || undefined,
						inputTokens: totals.input,
						outputTokens: totals.output > 0 ? totals.output : undefined,
						cacheReadTokens: totals.cacheRead,
						cacheWriteTokens: totals.cacheWrite,
						costUsd: totals.cost > 0 ? totals.cost : undefined,
					};
					const extra = [...footerData.getExtensionStatuses()]
						.filter(([key, text]) => text && !HIDDEN_STATUS_KEYS.has(key))
						.map(([, text]) => text);
					return renderRows(context, width, painter, extra);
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
