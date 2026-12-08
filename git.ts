/**
 * Sigma's git footer data, ported from sigma's src/core/status/git.ts and
 * made async: branch, linked-worktree marker, and tracked diff totals vs
 * HEAD, all absent outside a repository. The `exec` seam is pi.exec in the
 * extension and a spawnSync adapter in tests.
 */

import { resolve } from "node:path";

export type GitInfo = {
	gitBranch?: string;
	gitWorktree?: boolean;
	gitInsertions?: number;
	gitDeletions?: number;
};

export type Exec = (
	command: string,
	args: string[],
	options: { cwd: string; timeout: number },
) => Promise<{ code: number; stdout: string }>;

const NONE: GitInfo = {
	gitBranch: undefined,
	gitWorktree: undefined,
	gitInsertions: undefined,
	gitDeletions: undefined,
};

export async function readGitInfo(exec: Exec, cwd: string): Promise<GitInfo> {
	let rev: { code: number; stdout: string };
	try {
		rev = await exec("git", ["rev-parse", "--abbrev-ref", "HEAD", "--git-dir", "--git-common-dir"], {
			cwd,
			timeout: 5000,
		});
	} catch {
		return NONE;
	}
	if (rev.code !== 0) return NONE;
	const [branchLine, gitDirLine, commonDirLine] = rev.stdout.split("\n");
	const branch = branchLine?.trim();
	const gitDir = gitDirLine?.trim();
	const commonDir = commonDirLine?.trim();
	// A linked worktree's git dir nests under the main checkout's common dir.
	const worktree = gitDir && commonDir ? resolve(cwd, gitDir) !== resolve(cwd, commonDir) : undefined;
	return {
		gitBranch: branch && branch !== "HEAD" ? branch : undefined,
		gitWorktree: worktree,
		...(await readDiffTotals(exec, cwd)),
	};
}

/** Lines added and removed vs HEAD across tracked files; untracked files and binaries do not count. */
async function readDiffTotals(exec: Exec, cwd: string): Promise<Pick<GitInfo, "gitInsertions" | "gitDeletions">> {
	let diff: { code: number; stdout: string };
	try {
		diff = await exec("git", ["diff", "--numstat", "HEAD", "--"], { cwd, timeout: 5000 });
	} catch {
		return {};
	}
	if (diff.code !== 0) return {};
	let insertions = 0;
	let deletions = 0;
	for (const line of diff.stdout.split("\n")) {
		const [added, removed] = line.split("\t");
		const a = Number(added);
		const d = Number(removed);
		if (Number.isFinite(a)) insertions += a;
		if (Number.isFinite(d)) deletions += d;
	}
	return { gitInsertions: insertions, gitDeletions: deletions };
}
