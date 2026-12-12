# spellfix eval

These files measure the check the mod runs. The runner calls the same
`checkDraft` (`mod/hooks/pipeline.mjs`) as the mod. It reaches
Haiku through a `claude -p` session that loads a small transport mod
(`transport/`), so the model calls are the ones a session makes.

Every case here is synthetic. The set the mod was tuned on also held real
prompts, which are not published, so scores here will differ from that set's.

## Offline checks

No model is called and nothing needs installing:

```
node eval/check-mod.mjs
```

## The model eval

Model calls go to Haiku under your Claude Code login.

```
cd eval && npm ci && cd ..
node eval/init-flow2.mjs
node eval/run-eval.mjs --flow .claude/hillclimb/spellfix-2 --variant baseline --set 2 --approve-harness
node eval/compare2.mjs .claude/hillclimb/spellfix-2
```

`init-flow2.mjs` writes the flows' `_state.json` files: `spellfix-2` for the
cases, split into train and test, and `spellfix-2-typing` for the typing
sequences. The runner will not run while its own files differ from the version
last approved. `--approve-harness` approves the current version; check what
changed before you pass it.

| `--set` | File | What it holds |
| --- | --- | --- |
| 1 | `cases.jsonl` | the first set: typos, code, clean prompts |
| 2 | `cases2.jsonl` | the first set plus harder kinds: garbled, capitals, long, names, real-word slips, unfinished drafts |
| 3 | `cases3.jsonl` | a held-out hard set, labelled by two labellers |
| 4 | `cases4.jsonl` | very long prompts and drafts cut off mid-sentence |
| 5 | `cases5.jsonl` | how text got there: pastes, messages from other agents and programs, typing around a paste |
| typing | `typing.json` | typing sequences: the draft at each pause, then the prompt as sent |

Each case lists required fixes, which must be made, and optional ones, which may
or may not be. Any other change counts as a wrong edit (`grade.mjs`).
`node eval/check-grader.mjs` checks the grader itself.

Set 5 has its own flow (`node eval/init-flow5.mjs`, `--flow
.claude/hillclimb/spellfix-5 --set 5`) and its own report
(`node eval/compare5.mjs .claude/hillclimb/spellfix-5`). A message that should
not change is graded to the letter there.

A variant is a change to `CONFIG` in `pipeline.mjs`. To set one and record it:

```
node eval/variant.mjs <flow dir> v1 '<CONFIG overrides as JSON>' '<why>'
```

Then run it with `--variant v1`, and compare variants with
`node eval/compare2.mjs <flow dir> baseline v1`. To put the shipped settings
back, run `node eval/variant.mjs --reset`.

## The bundled dictionary

`mod/hooks/speller.mjs` is nspell with the en_US dictionary built in, because
the mod cannot read files with Node. `speller-entry.mjs` is its source; its
header has the command that rebuilds it after either package is updated.
