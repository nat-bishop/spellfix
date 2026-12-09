# spellfix privacy

spellfix has no server of its own, and its author receives no data from it: no
prompts, no usage numbers, no telemetry.

## Where your text goes

- **Anthropic.** Each draft you type is checked by Claude Haiku, through your own
  Claude Code session and account, with the notes and allowed words in your
  `memory.md`. Anthropic's terms for your Claude Code account apply:
  https://www.anthropic.com/legal/privacy
- **TypeSafe, only if you give spellfix a TypeSafe key.** The draft and your
  notes go to `api.typesafe.ai` for the Jev check. TypeSafe's policy:
  https://typesafe.ai/legal/privacy-policy

Nothing is sent anywhere else.

## What stays on your machine

In `~/.claude/spellfix/`:

- `memory.md`: the words to leave alone and your notes for the checker.
- `costs/`: what the checks cost, by day.

No prompt is stored. (Versions before 0.5.2 kept a log of recent checks in
`log.jsonl` there; delete it if you used one.)

Your TypeSafe key, or the command that prints it, is kept in Claude Code's own
secret storage and is never shown or logged.

To remove it all, uninstall the plugin (`/plugin`) and delete
`~/.claude/spellfix/`.

## Questions

Open an issue: https://github.com/nat-bishop/spellfix/issues
