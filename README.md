# spellfix

Fixes the typos in your Claude Code prompts before they're sent.

![A prompt typed with three typos: each is highlighted when the typing pauses, and Enter sends the corrected prompt](docs/demo.gif)

Each typo is highlighted in the prompt box when you pause, and Enter sends the
fixed text. A last word you may still be typing is checked on Enter. Code,
paths, URLs, identifiers and quoted text are left alone.

Only what you type is changed. Text that arrives all at once is sent as it came:
a paste, dictation, or a message another program writes into the terminal.

## Install

In a Claude Code session:

```
/plugin install spellfix --marketplace nat-bishop/spellfix
```

Answer `y` to add the marketplace. spellfix is a mod (a hooks module), so it
needs a Claude Code build with mods; it is tested on 2.1.341.

<details>
<summary>Or paste this and let Claude Code set it up</summary>

```
Install the spellfix plugin for me: run `claude plugin install spellfix --marketplace nat-bishop/spellfix`. Ask whether its row above the prompt should show always, only with fixes, or never, and save that as `row` with `claude plugin configure spellfix@spellfix --values-stdin`. Then tell me to run /reload-plugins.
```

</details>

## Using it

![The spelling row above the prompt: whats→what's, teh→the, sentance→sentence, with the keys Enter, Tab and Esc](docs/fixes.png)

- **Enter** sends the prompt with the fixes.
- **Tab** adds a note for the checker, such as "Kubernetes is spelled that way on purpose".
- **Esc** ignores the fixes, so Enter sends what you typed.

In the chat view of Orca, which has a message box of
its own, there are no highlights and no row: the message is fixed as it is sent.
The chat still shows what you typed; Claude gets the fixed text.

`/spellfix` shows what it has done and lists its commands: `on`, `off`,
`allow <word>`, `note <text>`, `cost` and more. `/spellfix checks enter` checks
only when you press Enter: cheaper, but Enter waits on the check.

## How it checks, and what leaves your machine

Claude Haiku checks each draft when you pause and when you press Enter, through
Claude Code's own model access, so there is no key to set up. In the eval (144
held-out prompts) it fixed 82% exactly right. A check typically takes 0.5 s (the
slowest tenth, 1.3 s), and Enter waits only for the part of the draft
changed since the last check.

The draft and your notes for the checker go to Anthropic; nothing goes anywhere
else, and no prompt is kept on your machine. [PRIVACY.md](PRIVACY.md) has the
details; [mod/README.md](mod/README.md) has the settings and the costs.

## Development

```
claude plugin validate mod
claude plugin test mod
node eval/check-mod.mjs
claude --plugin-dir mod      # run this checkout instead of the installed copy
```

The eval harness and its cases: [eval/README.md](eval/README.md).

## License

MIT. The bundled en_US dictionary (SCOWL, by way of
[dictionary-en](https://github.com/wooorm/dictionary-en)) keeps its own
license: `mod/hooks/speller.dictionary-license.txt`.
