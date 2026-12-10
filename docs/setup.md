# Setting up Terminal Backend

[Русская версия](setup.ru.md)

This guide covers everything after you install the plugin: choosing Rex or tmux, making Orca use
the plugin for every agent, checking that it works, and moving from tmux to Rex. The plugin's
**Terminal Backend** panel in Orca's right sidebar shows the same steps with your machine's
status next to each one.

## What changes

Without the plugin, a terminal lives in Orca's own terminal process and ends when its pane closes
or Orca quits. With the plugin, the program in an Orca pane (an agent such as Claude Code or Codex,
or your shell) runs in a backend:

- **Rex**: one Rex session per Orca workspace, named `Orca · <workspace>`, with a tab per terminal
  (`Orca: claude`, `Orca: zsh`). The terminal keeps running in the Rex server, and Rex for Mac and
  Rex for iPhone open the same terminal, with its history.
- **tmux**: one tmux session per Orca pane, named `orca-<id>`.
- **Orca (built-in)**: nothing changes; the plugin stays out of the way.

The Orca pane still shows the terminal: you type there as usual, Orca still shows the agent's
status, opens links and reads the terminal.

## 1. Check the requirements

- **macOS or Linux.** On Windows the plugin does nothing.
- **Rex 1.0 or later**, for the Rex backend:
  - Mac: install **Rex for Mac** from <https://www.superlogical.com/rex> into `/Applications` or
    `~/Applications`. It contains the Rex server and the `rex` command.
  - Linux: install the Rex server
    (<https://www.superlogical.com/rex/docs/linux/installation>), so `rex` is in `/usr/bin`,
    `/usr/local/bin` or `~/.local/bin`. There is no Rex app for Linux yet: you open its terminals
    from Rex for Mac or iPhone.
- **tmux**, for the tmux backend: in `/opt/homebrew/bin`, `/usr/local/bin` or `/usr/bin`
  (`brew install tmux` on a Mac).

`rex` or `tmux` somewhere else? Set **rex command** or **tmux command** in the plugin's settings to
its full path.

## 2. Install and approve the plugin

Install **Terminal Backend** from Orca's plugin list (**Settings → Plugins**), or in a terminal:

```sh
orca plugin install Sergei-Popov/orca-terminal-backend@v0.1.0
```

Orca shows what the plugin asks for before it runs. It needs to:

- run its own code on your computer (it starts Rex or tmux and bridges your terminals);
- read the list of workspaces (to leave SSH workspaces alone);
- keep its own settings.

It adds commands that start with **Terminal Backend:**, a status bar item, the **Terminal
Backend** panel, and a hook on agent launches. Approve it (in the terminal, repeat the command
with the `--approve` flag it prints).

When it starts, the plugin installs a small runtime into `~/.local/share/orca-terminal-backend`.
It doesn't change any other file and doesn't change Orca's settings.

## 3. Choose the backend

Rex is the default. To change it, use any of these:

- the **Terminal Backend** panel in the right sidebar, **Backend** card;
- **Settings → Plugins → Terminal Backend → Terminal backend**;
- the commands **Terminal Backend: Run Terminals in Rex**, **Terminal Backend: Run Terminals in
  tmux** and **Terminal Backend: Use Orca's Built-in Terminal**;
- the **Rex** item in the status bar, which switches between Rex and Orca's built-in terminal.

Two more settings:

| Setting | Choices |
| --- | --- |
| **Run in the backend** | **Agent terminals** (default): only agents Orca starts. **All terminals**: every new terminal too. This one needs step 4. |
| **When an Orca terminal closes** | **Close it too** (default). **Keep it running**: the terminal goes on in Rex or tmux, and you open it there later. |

A change applies to terminals opened after it. Terminals already open stay where they are.

At this point, agents you start from Orca already run in the backend.

## 4. Make Orca's default shell the plugin's launcher (recommended)

The plugin catches agents when Orca starts them. Agents that Orca **resumes** (after Orca restarts,
or from Resume in an agent's session history) and plain terminals skip that step. To have those
in the backend too, make the plugin's launcher Orca's default shell. Plugins can't change Orca's
settings, so this is done once by hand:

1. Open the **Terminal Backend** panel. The **Default shell** step shows the launcher path for your
   shell, for example:

   ```
   /Users/you/.local/share/orca-terminal-backend/bin/zsh
   ```

   The command **Terminal Backend: Set Up Default Shell** prints the same path.
2. Open **Settings → Terminal → Terminal shell**, choose **Custom shell** and enter that path in
   **Custom shell executable**. Leave **Shell arguments** as they are.
3. Open a new terminal in Orca. The panel's **Default shell** step turns green once Orca has
   started the launcher.

The launcher is a short shell script. For a terminal that stays in Orca, or when Rex or tmux can't
be used, it starts your real shell (`/bin/zsh`, `/bin/bash`…) directly, so it is safe to leave set
whatever the plugin's settings are. With **Run in the backend: All terminals**, every new terminal
then runs in the backend as well.

## 5. Check that it works

1. Start an agent in Orca (or open a terminal, with **All terminals**).
2. The status bar item reads **Rex** (or **tmux**). Hover it for details; the panel shows the same.
3. Look at the backend:
   - Rex: open Rex for Mac (command **Terminal Backend: Open Rex**). The session `Orca ·
     <workspace>` holds a tab per Orca terminal. In a terminal, `rex ls` lists the sessions.
   - tmux: `tmux ls` lists sessions named `orca-…`.
4. Type in the Orca pane and in Rex: both show the same terminal.

If the terminal opens in Orca as usual instead, see [Troubleshooting](#troubleshooting).

## Moving from tmux to Rex

Orca itself doesn't use tmux, so there is nothing in Orca to switch off. What moves is your own
tmux use.

### If you used this plugin with tmux

1. Set **Terminal backend** to **Rex** (panel, settings, or **Terminal Backend: Run Terminals in
   Rex**).
2. New terminals open in Rex. Terminals already open stay in tmux until you close them.
3. tmux sessions can't be moved into Rex. Finish what runs in them, then remove them:

   ```sh
   tmux ls                         # sessions from Orca are named orca-…
   tmux kill-session -t orca-1a2b3c4d5e
   ```

### If you started tmux yourself in Orca terminals

Many setups attach to tmux from `~/.zshrc` or `~/.bashrc`, for example `tmux new -A -s main`. Inside
a backend terminal that would put tmux inside Rex. Either remove the auto-attach, or skip it in
Rex:

```sh
# ~/.zshrc: attach to tmux only outside Rex and tmux
if [ -z "$REX_BLOCK" ] && [ -z "$TMUX" ]; then
  tmux new -A -s main
fi
```

The plugin itself never starts Rex inside tmux or Rex: when `$TMUX` or `$REX_BLOCK` is set, the
launcher starts your shell directly.

### tmux habits in Rex

| tmux | Rex |
| --- | --- |
| `tmux ls` | `rex ls` |
| `tmux new -s work` | `rex new work` |
| `tmux attach -t work` | Open the session in Rex for Mac or Rex for iPhone |
| `tmux kill-session -t work` | `rex kill work` |
| `tmux split-window -h` | `rex split` (`--split=below` for a vertical stack) |
| `tmux send-keys -t work 'make' Enter` | `rex send -s work 'make' && rex send-key -s work enter` |
| `tmux capture-pane -p` | `rex capture` |
| tmux-resurrect | Built in: a restarted Rex server restores sessions, tabs and panes |

Rex for Mac has its own shortcuts. To keep a tmux-style prefix key, add bindings to
`~/.config/rex/init.lua`:

```lua
rex.bind("ctrl+b>c", "client.tab.new")
rex.bind("ctrl+b>n", "client.tab.next")
rex.bind("ctrl+b>p", "client.tab.previous")
rex.bind("ctrl+b>shift+5", "pane.split", { direction = "right" })
rex.bind("ctrl+b>shift+'", "pane.split", { direction = "down" })
rex.bind("ctrl+b>z", "pane.zoom")
rex.bind("ctrl+b>x", "pane.close")
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })
```

These shortcuts apply in Rex for Mac. In an Orca pane, keys go to Orca and the program as usual.

## Everyday use

- **Close a pane**: with **Close it too**, its Rex tab or tmux session ends. With **Keep it
  running**, it goes on; open it in Rex or `tmux attach`.
- **Clean up kept terminals**: **Terminal Backend: Close Rex Terminals Left by Closed Panes** closes
  Rex tabs from Orca that no pane shows any more.
- **Reopen a pane** that Orca starts again (after a restart, for example): it reattaches to the
  same Rex tab or tmux session when that is still running.
- **Status**: **Terminal Backend: Show Status** prints the backend, the paths found and whether the
  launcher is in use.
- **SSH workspaces** run their terminals on the remote host; the plugin leaves them alone.

## Troubleshooting

**The status bar item is yellow, or terminals open in Orca as usual.** Hover the item or open the
panel; it says why. Usually:

- *Rex not found*: install Rex for Mac, or set **rex command** to the `rex` path.
- *Rex is older than this plugin supports*: update Rex (1.0 or later).
- *tmux not found*: install tmux, or set **tmux command**.

**The Rex server isn't running.** The first terminal starts it (`rex server start`). If it can't,
the terminal opens in Orca with a one-line note. Check `rex server status` in a terminal.

**Resumed agents open in Orca's terminal.** Orca's default shell isn't the launcher yet: see
step 4. The panel's **Default shell** step shows whether Orca has used it.

**An agent appears twice in Rex, or in tmux inside Rex.** A shell startup file attaches to tmux or
starts Rex itself. Guard it as shown in [Moving from tmux to Rex](#if-you-started-tmux-yourself-in-orca-terminals).

**Something else.** Turn on the bridge's log, reproduce the problem in a new terminal, and include
the log when you report an issue at <https://github.com/Sergei-Popov/orca-terminal-backend/issues>:

```sh
touch ~/.local/share/orca-terminal-backend/debug.log      # on
cat ~/.local/share/orca-terminal-backend/debug.log        # read it
rm ~/.local/share/orca-terminal-backend/debug.log         # off
```

## Turning it off

- **For a while**: set **Terminal backend** to **Orca (built-in)**. The launcher, if set, then
  starts your shell directly.
- **Completely**:
  1. In **Settings → Terminal → Terminal shell**, choose **System shell** again.
  2. Uninstall the plugin in **Settings → Plugins**.
  3. Delete `~/.local/share/orca-terminal-backend`.
  4. Remove Orca's sessions left in the backend: `rex kill "Orca · <workspace>"` for each name
     `rex ls` shows, or `tmux kill-session -t orca-…`.

Do step 1 before step 3: a deleted launcher can't start a shell.
