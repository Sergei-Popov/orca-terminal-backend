# Terminal Backend for Orca

Run Orca's terminals and agents in [Rex](https://www.superlogical.com/rex) or tmux instead of
Orca's own terminal process. Each Orca pane shows a terminal that lives in the backend, so it keeps
running on its own, and with Rex the same terminal opens in Rex for Mac and Rex for iPhone. Orca
still shows agent status, opens links and reads the terminal as usual.

Independent; not affiliated with Superlogical or the tmux project.

![Terminal Backend panel: Rex ready, with the backend settings](images/cover.png)

**Setup guide:** [English](docs/setup.md) · [Русский](docs/setup.ru.md). It covers everything after
installing, step by step, and moving from tmux to Rex. The same steps, with your computer's state
next to each, are in the **Terminal Backend** panel in Orca's right sidebar.

## Install

```sh
orca plugin install Sergei-Popov/orca-terminal-backend@v0.1.0
```

Orca shows the permissions and an approval fingerprint. Review the requested access, then repeat
the command with the printed `--approve` flag.

Requirements:

- macOS or Linux. On Windows the plugin does nothing and terminals stay in Orca.
- For Rex: Rex 1.0 or later (control API revision 31). On a Mac, Rex for Mac in `/Applications`
  or `~/Applications`; on Linux, the Rex server with `rex` in `/usr/bin`, `/usr/local/bin` or
  `~/.local/bin`. Another place: set **rex command** in the plugin's settings. The plugin asks
  `rex server status` where the server listens, and starts it (`rex server start`) when a terminal
  needs it.
- For tmux: tmux in `/opt/homebrew/bin`, `/usr/local/bin` or `/usr/bin`, or set **tmux command**.

Without the chosen backend, or with a Rex too old for the plugin, nothing changes: terminals open
in Orca as usual and the status bar item says why.

## Choose the backend

Use the **Terminal Backend** panel in the right sidebar, or **Settings → Plugins → Terminal
Backend**:

| Setting | Values |
| --- | --- |
| Terminal backend | **Rex** (default), **tmux**, **Orca (built-in)** |
| Run in the backend | **Agent terminals** (default): agents Orca starts. **All terminals**: every new terminal too. |
| When an Orca terminal closes | **Close it too** (default), or **Keep it running** to open it later in Rex or tmux |
| rex command, tmux command | Paths, when they aren't in the usual places |

The **Rex / tmux / Orca** item in the status bar shows the backend; press it to switch between
Rex and Orca's built-in terminal. The commands **Terminal Backend: Run Terminals in Rex**, **…in
tmux** and **Use Orca's Built-in Terminal** switch too. A switch applies to new terminals.

### Set Orca's default shell to the plugin's launcher (recommended)

Orca's launch hook reaches agents you start. Agents Orca resumes (after a restart, or from
Resume in its session history) and plain terminals start without it, so the plugin also
provides a launcher to use as Orca's default shell. Plugins can't change that setting, so set
it once:

1. The **Terminal Backend** panel (or **Terminal Backend: Set Up Default Shell**) shows the
   launcher for your shell, such as `~/.local/share/orca-terminal-backend/bin/zsh`.
2. In **Settings → Terminal → Terminal shell**, choose **Custom shell** and enter that path in
   **Custom shell executable**.

From then on every agent pane, new or resumed, runs in the backend: Orca marks agent panes, and
the launcher recognizes them. Set **Run in the backend** to **All terminals** to move plain
terminals there too. The launcher starts your real shell directly for terminals that stay in
Orca, and whenever Rex or tmux can't be used, so it is safe to leave set. The status bar
tooltip says whether Orca uses it.

## How it works

- Rex: the plugin creates a Rex session per workspace (`Orca · <workspace>`) and a tab per
  terminal (`Orca: zsh`, `Orca: claude`). A small bridge in the Orca pane streams the Rex terminal
  over Rex's local API (`rex.control.v1`, `rex.data.terminal.v1`) and sends keys, pastes and
  resizes back. Orca's environment (shell integration, the agent-status hook, the pane id) is
  passed to the Rex terminal through a one-time file only you can read, deleted as soon as it is
  read.
- tmux: one tmux session per Orca pane (`orca-<id>`), attached in the pane.
- Agents: before Orca starts an agent in a local workspace, the plugin's `agent.launch.before`
  hook starts it through the bridge. SSH workspaces are left alone.
- The runtime lives in `~/.local/share/orca-terminal-backend` and runs on Orca's own Node.js. The
  plugin rewrites it each time it starts.

Things to know:

- Rex answers terminal queries (cursor position, device attributes) itself; the bridge drops
  Orca's duplicate answers.
- tmux reports exit status 0 for every session; Rex passes the program's status on.
- If the Rex server isn't running, the first terminal starts it (`rex server start`). If Rex
  can't be reached or refuses the connection, the terminal opens as a regular Orca terminal with a
  one-line note.
- Without the launcher as Orca's default shell, agents Orca resumes run in Orca's own terminal.
- Terminals of SSH workspaces run on the remote host and are left alone.
- **Terminal Backend: Close Rex Terminals Left by Closed Panes** removes terminals kept by
  **Keep it running** that no pane shows.

## Develop

```sh
orca plugin types .
orca plugin test . --json
npx -y -p typescript@5.9.3 -p @types/node@22.20.5 -- sh -c '
  types_dir=$(dirname "$(dirname "$(command -v tsc)")")/@types
  tsc -p . --typeRoots "./.orca/types,$types_dir"'
orca plugin validate . --json
orca plugin dev watch .
```

To log the bridge's Rex messages and events, create `~/.local/share/orca-terminal-backend/debug.log`
(or set `ORCA_TB_DEBUG=/path/to/log` in the environment Orca starts terminals with); delete the
file to stop.

## License

MIT
