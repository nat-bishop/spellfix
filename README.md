# spellfix

Fixes the typos in your Claude Code prompts before they're sent.

![A prompt typed with three typos: each is highlighted when the typing pauses, and Enter sends the corrected prompt](docs/demo.gif)

Each typo is highlighted in the prompt box when you pause, and Enter sends the
fixed text. A last word you may still be typing is checked on Enter. Code,
paths, URLs, identifiers, quoted text and shell commands are left alone.

Only what you type is changed. Text that arrives all at once is sent as it came:
a paste, dictation, or a message another program writes into the terminal.

## Install

In a Claude Code session:

```
/plugin install spellfix --marketplace nathaniel-bishop/spellfix
```

Answer `y` to add the marketplace. spellfix is a mod (a hooks module), so it
needs a Claude Code build with mods; it is tested on 2.1.345.

<details>
<summary>Or paste this and let Claude Code set it up</summary>

```
Install the spellfix plugin for me: run `claude plugin install spellfix --marketplace nathaniel-bishop/spellfix`. Ask whether its row above the prompt should show always, only with fixes, or never, and save that as `row` with `claude plugin configure spellfix@spellfix --values-stdin`. Then tell me to run /reload-plugins.
```

</details>

## Using it

![The spelling row above the prompt: whats→what's, teh→the, sentance→sentence, with the keys Enter and Esc](docs/fixes.png)

- **Enter** sends the prompt with the fixes.
- **Esc** ignores the fixes, so Enter sends what you typed.

In the chat view of Orca, which has a message box of its own, there are no
highlights and no row: the message is fixed as it is sent. The chat still shows
what you typed; Claude gets the fixed text.

| Command | What it does |
| --- | --- |
| `/spellfix` | Shows the settings and what the check has done. |
| `/spellfix on`, `off` | Turns the check on or off. |
| `/spellfix checks pauses\|enter` | Checks when you pause and on Enter, or on Enter only. |
| `/spellfix row always\|fixes\|never` | When the row above the prompt shows. |
| `/spellfix allow <word>`, `forget <word>` | Never changes a word; undoes that. |
| `/spellfix note <text>`, `memory` | Adds guidance for the checker; shows the words and notes. |
| `/spellfix cost` | What the checks cost, by day. |

The words and notes are kept in `~/.claude/spellfix/memory.md`, which you can
edit.

The two settings are asked at install, and are in `/config` afterwards:

- **Checks**: `pauses` (default: whenever you pause typing, and on Enter), or
  `enter` (on Enter only: about a third of the cost on long drafts, a little
  less on one-line prompts; but Enter waits on the check, nothing is
  highlighted before you send, and a toast names the fixes).
- **Row**: `always` (default), `fixes` (only when there are fixes), or `never`
  (typos are still highlighted, and a toast names the fixes Enter made).

## How it checks, and what leaves your machine

Claude Haiku checks the draft when you pause and when you press Enter, through
Claude Code's own model access, so there is no key to set up. On a subscription
that counts toward your usage; at API prices it is about $0.0001 for a short
prompt and $0.003 for a draft of several thousand characters. The
draft goes in pieces, and a piece already checked is not sent again, so Enter
waits only for the piece you changed since. Pastes, fenced code blocks and lines
quoted with `>` are not sent, unless they share a sentence with your own typing,
and are never changed. If Haiku gives no answer within 6 s, the prompt goes out
with only the fixes already shown.

On the eval's 113 everyday prompts, typed with pauses as the mod checks them,
it sent 83% exactly right, with 1.8 wrong changes per 100 prompts, and Enter
waited 0.5 s for the middle prompt (1.2 s for the slowest tenth). Harder and
much longer prompts score lower; [eval/README.md](eval/README.md) has every
set. The mod was tuned on these prompts and on real ones that are not
published, so they are not held out.

The draft and your notes for the checker go to Anthropic; nothing goes anywhere
else, and no prompt is kept on your machine. [PRIVACY.md](PRIVACY.md) has the
details.

## Development

```
claude plugin validate mod
claude plugin test mod
node eval/check-mod.mjs
claude --plugin-dir mod      # run this checkout instead of the installed copy
```

## License

MIT.
