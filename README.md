# pi-stline-extension

A two-row status line (footer) for [pi](https://pi.dev), plus one row per extension status.

```
  ~/work/my-app    main (worktree)  +21 -3                        footer polish
$0.75 · 90% · ↑ 12k │   ██████████░░░░░░░░░░ 130k/260k · 50%      kimi-k3 · high
```

- **Row one**: home-shortened path, branch with a `(worktree)` marker on
  linked worktrees, and tracked `+added -deleted` totals vs HEAD; the session
  name right-aligned.
- **Row two**: the usage cluster (session cost - neutral until $5, then
  warning color -, cache-hit share, output tokens, dot-separated), a pipe,
  then the context bar: green through yellow to red as the window fills,
  `used/max · pct` beside it. The bar is elastic: it reflows into every
  leftover column between 6 and 20 cells. Model and thinking level sit
  right-aligned, the level in the theme's per-level color.
- **Extra rows**: statuses other extensions set via `ctx.ui.setStatus()`
  (plan mode, …) each get their own row below.
  The built-in `mcp` status is hidden.

Data comes from pi's session: usage totals and cost are summed over the
session entries (same convention as pi's built-in footer), context occupancy
scanned from the branch's assistant usage reports (output-only glitch reports
ignored, compaction resets the window), git from `git rev-parse` + `git diff --numstat
HEAD` (never on the render path; refreshed on session start, branch change,
file-changing tool calls, when the agent settles, and every 10 s).

Cursor-only items - fast mode, the max-mode dot, the "Next run" row,
the child-usage note - have no pi data source and are left out.

The icons are Nerd Font glyphs; use a Nerd Font in your terminal.

## Files

| File | Responsibility |
| --- | --- |
| `index.ts` | Extension wiring: data collection, refresh triggers, the footer factory |
| `context.ts` | Context occupancy: the high-water mark of the branch's sane usage reports |
| `format.ts` | Pure item builders (location, title, usage, context bar, model) and the gradient |
| `line.ts` | The layout engine: elastic reflow, left/right fitting, ANSI-aware truncation |
| `git.ts` | Branch, worktree marker, and tracked diff totals, behind an injected `exec` |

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
