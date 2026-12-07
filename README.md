# Freebuff for T3 Code

Freebuff as a provider in [T3 Code](https://t3.codes): model and reasoning
selection, streamed replies, and your Freebuff hours shown as hours.

## Install

Run **`FreebuffForT3Setup.exe`**. It opens a window with two folders and three
buttons and needs Node.js 20+ on PATH (the Freebuff CLI needs it too).

- **T3 Code folder** — detected from the running app or the usual install
  locations; used to start T3 after install. Clear it if T3 lives somewhere
  unusual and you only want the provider registered.
- **Freebuff bridge folder** — where the bridge is unpacked, by default
  `%LOCALAPPDATA%\FreebuffForT3`. Keep it outside T3 Code's folder so updates
  cannot remove it.
- **Install Freebuff** registers a `Freebuff` provider in
  `~/.t3/userdata/settings.json` and an hours source at
  `http://127.0.0.1:8791/usage`, keeping a timestamped backup of the file it
  changes. **Check install** reports drift; **Remove provider** takes the entry
  out again.

T3 Code must not be running while this writes its settings: T3 writes its own
copy on quit and can undo the install. Close it, click Install, then let the
setup start it again — Freebuff appears in the model picker.

On a successful install the window closes itself after a short delay; on any
error it stays open so the messages above can be read.

The window is a thin shell over the same installer, which also runs on its own:

```sh
node scripts/install.mjs                     # install or repair
node scripts/install.mjs --t3 "C:\path\to\T3"  # note where T3 Code lives
node scripts/install.mjs --verify            # report drift; exit 1 when something is missing
node scripts/install.mjs --uninstall         # remove the provider entry (keeps the files)
```

## How it drives Freebuff

Freebuff's Desktop app keeps its local API locked to its own process on Windows:
the launch id reaches the orchestrator on stdin and never in its environment, so
no third-party agent can read or write it. Freebuff's **CLI** has no such gate,
so this bridge drives the CLI instead:

- The CLI starts **when the first prompt is sent**, not when Freebuff is selected,
  and is killed when T3 Code drops the provider.
- The prompt is typed into its composer. A refused turn is reported as a refusal,
  not waited out.
- Replies are read from the conversation the CLI saves
  (`<config>/projects/<project>/chats/<id>/chat-messages.json`), so text streams
  and completion is exact rather than scraped from the screen.
- The screen buffer is used only for the two things that exist nowhere else: the
  model picker's rows, and Freebuff's "take over the other session" prompt.

On macOS and Linux the Desktop build is used when it publishes a handoff file,
because that path also reports tool calls. Set `FREEBUFF_ACP_BACKEND=cli` or
`desktop` to choose explicitly.

## Models and reasoning

T3's picker offers Freebuff's reasonings as modes — **Efficient**, **Balanced**,
**Powerful** — and its models, free tier first. A selection is applied with the
CLI's own `/model` and `/reasoning` pickers when the next prompt is sent; the
defaults are left alone so they never disturb a session.

Freebuff prices models in hours per hour (2x, 3x …). A model you cannot afford
makes the CLI refuse the turn, and T3 shows that refusal with its reason.

## Hours

Freebuff's balance is a clock, not a percentage: a daily pool (30 h on the free
plan, less on limited access) plus a wallet. The bridge reports the daily window
as `unit: "hours"` with `usedUnits`/`limitUnits`, which T3 renders as `4:12
left`. Readings are cached in `~/.t3/freebuff-hours.json`, so the usage row has
the last known value even between sessions.

One limit worth knowing: Freebuff's free tier allows **one session across CLI
and Desktop**. If Freebuff Desktop is running a session, the CLI asks to take it
over, and the bridge answers that prompt — the Desktop session ends.

## Surviving T3 Code updates

Every file this installs lives outside T3 Code's own folder, and the provider
entry lives in T3's user data, so an update of T3 Code replaces none of it. If
an update ever does drop the provider entry, run the setup again: every step is
idempotent and the notes above say how to check (`--verify`).

The hours rendering and the Freebuff logo are T3 **source** changes, so they
apply to a build made from a checkout, not to the packaged app:

```sh
git -C /path/to/t3code apply patches/t3code-freebuff.patch
```

The patch is kept beside the bridge and updated with it.

## Development

```sh
node --test test/                   # ACP, CLI driver, screen buffer, hours
node bin/freebuff-acp.mjs --doctor  # what is reachable right now
node bin/freebuff-acp.mjs --serve-usage
```

`installer/Setup.cs` is the setup window; it embeds the bridge as a zip and
runs `scripts/install.mjs`, so there is exactly one implementation of the
install logic.
