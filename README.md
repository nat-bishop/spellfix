# spellfix

Fixes the typos in your Claude Code prompts before they're sent.

![A prompt typed with three typos: each is highlighted as it is typed, and Enter sends the corrected prompt](docs/demo.gif)

Each typo is highlighted in the prompt box as you type, and Enter sends the
fixed text. Code, paths, URLs, identifiers and quoted text are left alone.

## Install

In a Claude Code session:

```
/plugin install spellfix --marketplace nat-bishop/spellfix
```

Answer `y` to add the marketplace. spellfix is a mod (a hooks module), so it
needs a Claude Code build with mods; it is tested on 2.1.339.

<details>
<summary>Or paste this and let Claude Code set it up</summary>

```
Install the spellfix plugin for me: run `claude plugin install spellfix --marketplace nat-bishop/spellfix`. Ask whether its row above the prompt should show always, only with fixes, or never, and save that as `row` with `claude plugin configure spellfix@spellfix --values-stdin`. Ask whether I have a TypeSafe API key, but never ask me to paste it here: if a password manager holds it, save the command that prints it as `typesafe_key_command` the same way; otherwise tell me I can add it later in /plugin. Then tell me to run /reload-plugins.
```

</details>

## Using it

![The spelling row above the prompt: whats→what's, teh→the, sentance→sentence, with the keys Enter, Tab and Esc](docs/fixes.png)

- **Enter** sends the prompt with the fixes.
- **Tab** adds a note for the checker, such as "Kubernetes is spelled that way on purpose".
- **Esc** ignores the fixes, so Enter sends what you typed.

`/spellfix` shows what it has done and lists its commands: `on`, `off`,
`allow <word>`, `note <text>`, `cost` and more.

## How it checks, and what leaves your machine

With no setup, Claude Haiku checks each draft through Claude Code's own model
access. With an optional [TypeSafe](https://typesafe.ai) key, a bundled
dictionary and TypeSafe's Jev model check each draft in about a tenth of a
second, and Haiku's answer is used only when Jev is unsure. In the eval (144
held-out prompts), Haiku alone fixed 82% exactly right, typically in 0.5 s
(the slowest tenth in 1.3 s); with a key, 77% in 0.07 s, with a third as many
wrong changes.

The draft and your notes for the checker go to Anthropic, and to TypeSafe if
you give a key; nothing goes anywhere else, and no prompt is kept on your
machine. [PRIVACY.md](PRIVACY.md) has exactly what each service
gets; [mod/README.md](mod/README.md) has the settings, the key options (a
password manager among them) and the costs.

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
