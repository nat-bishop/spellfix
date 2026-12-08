# spellfix

A spelling and punctuation check for the prompts you type into Claude Code. It
checks the draft as you type, highlights each typo in the prompt box, and on
Enter sends the fixed text instead of what you typed. It leaves code, paths,
URLs, identifiers, quoted text, shell commands and words you tell it about
alone.

```
● spelling  teh→the  dont→don't                    ⏎ send fixed · tab note · esc ignore
> can you check why teh build failed? dont merge it yet
```

## Install

At the prompt of a Claude Code session in a terminal:

```
/plugin install spellfix --marketplace nat-bishop/spellfix
```

Answer `y` to add the marketplace, then pick a scope (user is the usual one).
From a shell, the same is `claude plugin install spellfix --marketplace nat-bishop/spellfix`.
In the desktop app, click + next to the prompt box, then Plugins, Add marketplace
with `nat-bishop/spellfix`, then Add plugin.

### Or let Claude Code set it up

Paste this into Claude Code:

```
Install the spellfix plugin from https://github.com/nat-bishop/spellfix for me. Run `claude plugin install spellfix --marketplace nat-bishop/spellfix`. Ask me whether the spelling row above the prompt should show always, only when there are fixes, or never, and save my answer as `row` (always, fixes or never) with `claude plugin configure spellfix@spellfix --values-stdin`. Then ask whether I have a TypeSafe API key, but never ask me to paste the key into this chat: if I keep it in a password manager such as 1Password or Bitwarden, save the command that prints it as `typesafe_key_command` the same way; otherwise tell me to add the key later with /plugin. Finish by telling me to run /reload-plugins.
```

spellfix is a Claude Code mod (a hooks module), so it needs a Claude Code build
with mods: it was built and tested on Claude Code 2.1.339.

## Using it

Type as usual. A word you finish is checked at once, and the whole draft is
checked when you pause.

| Key | What it does |
| --- | --- |
| Enter | Sends the prompt with the fixes shown. A check not finished yet finishes first (it usually takes about a tenth of a second). |
| Tab | While fixes show: adds a note for the checker, such as "Kubernetes is spelled that way on purpose". The prompt is checked again with the note. |
| Esc | While fixes show: ignores them, so Enter sends what you typed. |

`/spellfix` shows the settings and what the check has done so far. Its subcommands:

| Command | What it does |
| --- | --- |
| `/spellfix on` or `/spellfix off` | Turns the check on or off. |
| `/spellfix row always\|fixes\|never` | Sets when the row above the prompt shows. |
| `/spellfix allow <word>` | Never changes this word. |
| `/spellfix forget <word>` | Undoes `allow`. |
| `/spellfix note <text>` | Adds guidance for the checker. |
| `/spellfix memory` | Shows the words left alone and the notes. |
| `/spellfix jev <env file>` | Reads the TypeSafe key from an env file. |
| `/spellfix cost` | Shows what the checks cost, by day. |

The words to leave alone and the notes are kept in `~/.claude/spellfix/memory.md`,
which you can edit. Claude can also add to it when a note asks it to.

## Settings

The settings are asked for at install. Afterwards, the row is in `/config`, and
the key and key command are in `/plugin` (configure spellfix).

| Setting | Values | Default |
| --- | --- | --- |
| Row above the prompt (`row`) | `always`: the row stays above the prompt while the check is on. `fixes`: it shows only when there are fixes or a message. `never`: no row. Typos are still highlighted in the box and Esc still ignores them, and a toast names the fixes Enter made. Tab notes need the row. | `always` |
| TypeSafe API key (`typesafe_api_key`) | Optional. See below. | none |
| TypeSafe key command (`typesafe_key_command`) | Optional: a command that prints the key, for a password manager. See below. | none |

The key and the key command are kept in Claude Code's secure storage, not in
`settings.json`, and only your own settings can set them: a project's
`.claude/settings.json` cannot.

## With or without a TypeSafe key

spellfix works without any key. Claude Haiku, reached through Claude Code's own
model access, checks every draft. On a Claude subscription those calls count
toward your usage; on an API key they cost about $0.0002 each.

With a [TypeSafe](https://typesafe.ai) key, the dictionary finds suspect words
and TypeSafe's Jev model judges them in about a tenth of a second, for roughly
$0.00002 a check. Haiku is used only for drafts Jev is unsure of. You can give
the key at install or through `/plugin`, as `TYPESAFE_API_KEY` in the
environment, or with `/spellfix jev <env file>`. The key is never shown or
logged.

To keep the key in a password manager instead, set the key command to one that
prints it, for example:

```
op read op://Private/TypeSafe/credential      # 1Password
bw get password TypeSafe                      # Bitwarden
```

It runs when a session starts (no shell, so no pipes or `$VARS`), and the first
line it prints is the key. If it fails, `/spellfix` says why and spellfix uses
the next place that has a key, or Haiku alone.

If TypeSafe refuses the key, one toast says so and Haiku checks alone for the rest
of the session. If TypeSafe times out or is down, Haiku checks alone and Jev is
tried again a minute later. `/spellfix` shows how Jev is doing.

## What leaves your machine

- **The draft you are typing** goes to Anthropic, through Claude Code, for
  Haiku's checks, with the words and notes in your `memory.md` (they are part
  of Haiku's instructions).
- **With a TypeSafe key,** the draft also goes to TypeSafe (`api.typesafe.ai`),
  with the notes in your `memory.md`.
- **Kept locally** in `~/.claude/spellfix/`:
  - `memory.md`
  - `log.jsonl`: the last 2,000 checks, with the prompt text and the fixes.
  - `costs/`: per-day counts.

## Development

```
mod/    the plugin: hooks/register.tsx (the UI and keys), hooks/pipeline.mjs (one
        check), hooks/cascade.mjs (the Jev questions), hooks/core.mjs (Haiku's
        instructions, protected spans), hooks/speller.mjs (the bundled en_US
        dictionary)
eval/   the eval harness and its synthetic cases (eval/README.md)
```

```
claude plugin validate mod
claude plugin test mod
node eval/check-mod.mjs
```

To run the mod from this folder instead of the installed copy, use
`claude --plugin-dir mod`.

## License

MIT, in [LICENSE](LICENSE). The bundled en_US dictionary, from SCOWL by way of
[dictionary-en](https://github.com/wooorm/dictionary-en), keeps its own license:
`mod/hooks/speller.dictionary-license.txt`.
