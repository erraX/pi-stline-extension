import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { type Exec, readGitInfo } from "./git.ts";

/** The Exec seam over spawnSync: tests exercise the real git binary. */
const syncExec: Exec = async (command, args, { cwd, timeout }) => {
	const result = spawnSync(command, args, { cwd, timeout, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	return { code: result.status ?? 1, stdout: result.stdout ?? "" };
};

const temps: string[] = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "sigma-footer-git-"));
	temps.push(dir);
	return dir;
}

function git(cwd: string, ...args: string[]) {
	const result = spawnSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] });
	if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed`);
}

function commit(cwd: string, message: string) {
	git(cwd, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", message);
}

afterEach(() => {
	for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("readGitInfo", () => {
	it("reports nothing outside a repository", async () => {
		const info = await readGitInfo(syncExec, tempDir());
		assert.equal(info.gitBranch, undefined);
		assert.equal(info.gitWorktree, undefined);
		assert.equal(info.gitInsertions, undefined);
		assert.equal(info.gitDeletions, undefined);
	});

	it("reports the branch and the diff totals of the main checkout", async () => {
		const dir = tempDir();
		git(dir, "init", "-q", "-b", "main");
		writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
		git(dir, "add", "a.txt");
		commit(dir, "init");
		appendFileSync(join(dir, "a.txt"), "three\n");
		writeFileSync(join(dir, "b.txt"), "staged\n");
		git(dir, "add", "b.txt");
		writeFileSync(join(dir, "untracked.txt"), "not counted\n");
		const info = await readGitInfo(syncExec, dir);
		assert.equal(info.gitBranch, "main");
		assert.equal(info.gitWorktree, false);
		assert.equal(info.gitInsertions, 2);
		assert.equal(info.gitDeletions, 0);
	});

	it("marks a linked worktree and keeps the main checkout unmarked", async () => {
		const dir = tempDir();
		git(dir, "init", "-q", "-b", "main");
		commit(dir, "init");
		const linked = join(dir, "linked");
		git(dir, "worktree", "add", "-q", "-b", "feature", linked);
		const worktree = await readGitInfo(syncExec, linked);
		assert.equal(worktree.gitBranch, "feature");
		assert.equal(worktree.gitWorktree, true);
		const main = await readGitInfo(syncExec, dir);
		assert.equal(main.gitBranch, "main");
		assert.equal(main.gitWorktree, false);
	});

	it("reports nothing before the first commit", async () => {
		const dir = tempDir();
		git(dir, "init", "-q", "-b", "main");
		const info = await readGitInfo(syncExec, dir);
		assert.equal(info.gitBranch, undefined);
		assert.equal(info.gitInsertions, undefined);
		assert.equal(info.gitDeletions, undefined);
	});
});
