# spellfix

Checks the spelling and punctuation of the prompts you type into Claude Code.
Each typo is highlighted in the prompt box as you type, and Enter sends the
fixed text. Code, paths, URLs, identifiers, quoted text and shell commands are
left alone. Pictures and the setup prompt: https://github.com/nat-bishop/spellfix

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
| `/spellfix jev <env file>` | Reads the TypeSafe key from an env file. |
| `/spellfix cost` | What the checks cost, by day. |

The words and notes are kept in `~/.claude/spellfix/memory.md`, which you can
edit.

## Settings

Asked at install; afterwards the row is in `/config`, the key and key command
in `/plugin`. The key and the command are kept with Claude Code's secrets, and
a project's settings cannot set them.

- **Row** (`row`): `always` (default), `fixes` (only when there are fixes), or
  `never` (typos are still highlighted, and a toast names the fixes Enter made).
- **TypeSafe API key** (`typesafe_api_key`): optional.
- **TypeSafe key command** (`typesafe_key_command`): optional, a command that
  prints the key, such as `op read op://Private/TypeSafe/credential` or
  `bw get password TypeSafe`. It runs without a shell when a session starts.

## Without and with a TypeSafe key

Without a key, Claude Haiku checks every draft through Claude Code's own model
access: on a subscription that counts toward your usage, on an API key it is
about $0.0002 a check. With a [TypeSafe](https://typesafe.ai) key (also read
from `TYPESAFE_API_KEY`), a bundled dictionary finds suspect words and
TypeSafe's Jev model judges them in about a tenth of a second. Haiku still runs
alongside at each pause, and its answer is used only when Jev is unsure, so the
key adds Jev's small cost rather than replacing Haiku's; what it buys is speed
and fewer wrong changes.
In the eval (144 held-out prompts), Haiku alone fixed 82% of prompts exactly
right, made 2.1 wrong changes per 100 prompts, and typically answered in 0.5 s
(the slowest tenth in 1.3 s). With a key: 77% (a difference inside the eval's
noise), 0.7 wrong changes per 100, and 0.07 s (the slowest tenth in 0.14 s).
If TypeSafe refuses the key or is down, Haiku checks alone, and `/spellfix`
says why.

## What leaves your machine

- **To Anthropic**, through Claude Code: the draft you are typing, with the
  words and notes in `memory.md`, for Haiku's checks.
- **To TypeSafe** (`api.typesafe.ai`), only with a key: the draft, with the
  notes in `memory.md`.
- **Nothing else.** Kept locally in `~/.claude/spellfix/`: `memory.md` and
  per-day cost counts. No prompt is stored.

More, with how to remove it all: https://github.com/nat-bishop/spellfix/blob/main/PRIVACY.md
