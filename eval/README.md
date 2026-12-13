# spellfix eval

These files measure the check the mod runs. The runner calls the mod's own
`checkDraft` (`mod/hooks/pipeline.ts`, loaded by `mod.mjs`) and reaches Haiku
through a `claude -p` session that loads a small transport mod (`transport/`),
so the model calls are the ones a session makes. Node 24 or later; nothing to
install.

Every case here is made up. The mod was also tuned on real prompts, which are
not published.

## Offline checks

No model is called:

```
node eval/check-mod.mjs
```

## The model eval

Model calls go to Haiku under your Claude Code login.

```
node eval/run-eval.mjs --set 2
node eval/compare.mjs eval/results/2-pause
```

| `--set` | File | What it holds |
| --- | --- | --- |
| 2 | `cases2.jsonl` | typos, code, clean prompts, garbled words, capitals, long prompts, names, real-word slips, unfinished drafts |
| 3 | `cases3.jsonl` | harder prompts, labelled by two labellers |
| 4 | `cases4.jsonl` | very long prompts, and drafts cut off mid-sentence |
| 5 | `cases5.jsonl` | how text got there: pastes, other agents' and programs' messages, typing around a paste |
| typing | `typing.json` | typing sequences: the draft at each pause, then the prompt as sent |

`--mode pause` (the default) types each prompt with pauses and checks it at
each, then on Enter, as the mod does; `--mode enter` checks it once, on Enter.
Each case lists required fixes, which must be made, and optional ones, which may
or may not be. Any other change counts as a wrong edit (`grade.mjs`). In set 5
a message that should not change is graded to the letter, and so is what the
person did not type.

To measure other settings, pass them as `--config '{"pieceChars":null}'` (the
settings are `CONFIG` in `mod/hooks/pipeline.ts`) with an `--out` folder of its
own, then compare the two folders.

## Figures

Measured on 0.10.0 (the same code as 1.0.0), 12 December 2026, `node eval/run-eval.mjs --set <set>` (with
`--reps 2` for sets 3 and 4) and `node eval/compare.mjs`. The README quotes
set 2. Haiku answers differently from run to run, so a set's exact share moves
by a few points between runs, more on the small sets; Enter's wait moves with
the API's speed.

| set, mode | cases | exact | wrong/100 | fixed | Enter p50 | p90 | $/1,000 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2, pause | 113 | 83.2% | 1.8 | 88.4% | 0.53 s | 1.19 s | 0.057 |
| 3, pause (2 reps) | 65 | 79.2% | 9.2 | 93.1% | 1.05 s | 1.73 s | 0.184 |
| 4, pause (2 reps) | 32 | 65.6% | 1.6 | 87.6% | 1.92 s | 3.10 s | 3.351 |
| 5, pause | 51 | 96.1% | 3.9 | 100% | 0.51 s | 1.20 s | 0.080 |
| typing, pause | 6 | 83.3% | 0 | 90.0% | 0 s | 0 s | 0.168 |
| 2, enter | 113 | 82.3% | 1.8 | 87.8% | 0.75 s | 1.18 s | 0.047 |
| 4, enter | 32 | 65.6% | 3.1 | 88.6% | 2.58 s | 3.67 s | 1.234 |
| typing, enter | 6 | 83.3% | 0 | 90.0% | 1.13 s | 1.26 s | 0.051 |

In set 5, 98% of what the person did not type arrived letter for letter. In
the typing set the row was exactly right at 83% of pauses, and Enter waited on
nothing: each sequence's last pause holds the prompt as sent.
