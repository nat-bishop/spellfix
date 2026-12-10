# spellfix

Checks the spelling and punctuation of the prompts you type into Claude Code.
Each typo is highlighted in the prompt box when you pause, and Enter sends the
fixed text. A last word you may still be typing is checked on Enter. Code,
paths, URLs, identifiers, quoted text and shell commands are left alone. Pictures and the setup prompt: https://github.com/nat-bishop/spellfix

```
/plugin install spellfix --marketplace nat-bishop/spellfix
```

## Keys and commands

Enter sends the prompt with the fixes; Tab adds a note for the checker; Esc
ignores the fixes.

| Command | What it does |
| --- | --- |
| `/spellfix` | Shows the settings, how the check is doing and what it has done. |
| `/spellfix on`, `off` | Turns the check on or off. |
| `/spellfix row always\|fixes\|never` | When the row above the prompt shows. |
| `/spellfix allow <word>`, `forget <word>` | Never changes a word; undoes that. |
| `/spellfix note <text>`, `memory` | Adds guidance for the checker; shows the words and notes. |
| `/spellfix cost` | What the checks cost, by day. |

The words and notes are kept in `~/.claude/spellfix/memory.md`, which you can
edit.

## Settings

Asked at install; afterwards in `/config`.

- **Row** (`row`): `always` (default), `fixes` (only when there are fixes), or
  `never` (typos are still highlighted, and a toast names the fixes Enter made).

## Speed, accuracy and cost

Claude Haiku checks the draft when you pause and when you press Enter, through
Claude Code's own model access: on a subscription that counts toward your usage,
on an API key it is about $0.0001 a check. Sentences already checked are not
sent again, so Enter waits only for what you typed since.

In the eval (144 held-out prompts), it fixed 82% of prompts exactly right and
made 2.1 wrong changes per 100 prompts. A check typically took 0.5 s (the
slowest tenth, 1.3 s). If Haiku gives no answer within 6 s, the prompt goes
out with only the fixes already shown.

## What leaves your machine

- **To Anthropic**, through Claude Code: the draft you are typing, with the
  words and notes in `memory.md`, for Haiku's checks.
- **Nothing else.** Kept locally in `~/.claude/spellfix/`: `memory.md` and
  per-day cost counts. No prompt is stored.

More, with how to remove it all: https://github.com/nat-bishop/spellfix/blob/main/PRIVACY.md
