# Flat-frontier Myers: a faster makefun-diff

[![make.fun bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/BigConsin/diff-speed-fast-myers/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/BigConsin/diff-speed-fast-myers/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A drop-in replacement for makefun-diff 1.0.0 for the make.fun bounty
[Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126):
`run({ old, new })` in `solve.js` returns exactly the patch string
makefun-diff 1.0.0 returns, for every input — same line splitting, same
Myers greedy search with make.fun's deletion-on-a-tie break, same patch
format, hunks and context.

It is faster by data layout, not by changing the algorithm:

- Lines are interned once to integer ids through one shared map, so line
  equality inside the search is an integer compare. A text's last line,
  when it has no trailing newline, is given a distinct negative id so it
  never equals the same text with a newline, yet still equals the other
  text's identical bare last line.
- The Myers frontier lives in two small reusable Int32Array buffers (x
  and y per diagonal). On a diagonal k the snake's new position is x - k,
  so a snake is a scan of x against the single bound min(n, m + k).
- One frontier snapshot per edit depth is kept in a flat Int32Array
  (offset d(d+1)/2), which the backtrack walks to recover each edit and
  the snake after it; no path objects are allocated anywhere.
- The patch is then assembled from the change runs exactly as
  makefun-diff does: deletions before insertions in each run, 3 lines of
  context, runs at most 6 kept lines apart sharing a hunk, and a `%` line
  after any line that ends its text without a newline.

`main.ts` is the harness driver: it reads `/input/cases.json`, answers
each case with `run`, and writes `/output/answers.json`.

Verified against makefun-diff 1.0.0 on the kit's practice set (all 4
cases identical) and on tens of thousands of fuzzed text pairs — random
small alphabets, structured edits (replacements, deletions, insertions,
swaps, doublings, moved blocks, grown/shrunk repeated runs), CRLF texts
and missing final newlines — with zero mismatches.

## Licence

MIT — see `LICENSE`.
