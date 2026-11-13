# pi-stline-extension

A two-sided status line (footer) for [pi](https://pi.dev): where you are on the
left, what is running on the right.

```
🌳 my-app › feature-x   feat/csv ⇡2 +1 !3 ?2  ● Working  🔨 relay …    sonnet 4.5 high  ▰▰▰▰▰▰▱▱▱▱ 64%
```

- **Location**: `📁 repo/subdir` in a main checkout, `🌳 main-repo › worktree` in a
  linked worktree, or the shortened path outside git.
- **Git**: modelled on powerlevel10k's `my_git_formatter` (lean style): branch,
  upstream, wip, behind/ahead, stashes, in-progress action, conflicts, staged,
  unstaged and untracked counts, in the same symbols, order and 256-colour roles.
- **Working** while the agent runs, then other extensions' statuses.
- **Right side**: model and thinking level, and the remaining context as a
  battery that turns yellow under 30% and red under 15% (`compact soon`).

Git state is read with `git --no-optional-locks status --porcelain=v2 --branch --show-stash`
(never takes the index lock), cached, and refreshed on session start, branch
change, file-changing tool calls, when the agent settles, and every 10 s.
Rendering never runs git. When both sides do not fit, the left side wraps and
the right side gets its own right-aligned line.

The branch icon is the Nerd Font glyph U+F126; use a Nerd Font in your terminal.

## Install

```bash
pi install git:github.com/erraX/pi-stline-extension
```

## Development

```bash
npm test   # node --test (Node ≥ 22.18 for native TypeScript)
```

## License

MIT
