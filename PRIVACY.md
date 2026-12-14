# spellfix privacy

spellfix has no server of its own, and its author receives no data from it: no
prompts, no usage numbers, no telemetry.

## Where your text goes

- **Anthropic.** Each draft you type is checked by Claude Haiku, through your own
  Claude Code session and account, with the notes and allowed words in your
  `memory.md`. The spelling check leaves out pastes, fenced code blocks and
  lines quoted with `>`, unless they share a sentence with your own typing. In
  Orca's chat view Haiku is also asked whether a person wrote the message, and
  sees it (its start and end, when it is long). Anthropic's terms for your
  Claude Code account apply:
  https://www.anthropic.com/legal/privacy

Nothing is sent anywhere else.

## What stays on your machine

In `~/.claude/spellfix/`:

- `memory.md`: the words to leave alone and your notes for the checker.
- `costs/`: what the checks cost, one file per day and Claude Code session,
  named by the session's id.

In Claude Code's own plugin storage: whether the check is on, and counts of
checks, fixes sent and fixes ignored (what `/spellfix` shows).

No prompt is stored. (Versions before 0.5.2 kept a log of recent checks in
`log.jsonl` there; delete it if you used one.)

Versions before 0.6.0 could also check drafts with TypeSafe, if you gave them a
TypeSafe key. This version has no such check and does not read the key.

To remove it all, uninstall the plugin (`/plugin`) and delete
`~/.claude/spellfix/`.

## Questions

Open an issue: https://github.com/nathaniel-bishop/spellfix/issues
