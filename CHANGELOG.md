# Changelog

All notable changes to this plugin are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/). `scripts/release-plugin.sh` in the hub turns
`[Unreleased]` into the released version.

## [Unreleased]

## [0.1.0] - 2026-12-10

### Added

- A **Terminal Backend** panel in the right sidebar: the backend settings, a setup checklist with
  this computer's state (Rex or tmux found, Rex server, Orca's default shell) and a guide to moving
  from tmux to Rex, in English and Russian.
- A full setup guide in [docs/setup.md](docs/setup.md) and [docs/setup.ru.md](docs/setup.ru.md).
- `debug.log` in the runtime folder turns on the bridge's log.
- Setting **Terminal backend**: Rex, tmux or Orca's built-in terminal, with a status bar item to switch.
- Agents Orca starts in local workspaces run in a Rex terminal (or a tmux session) and are shown in
  their Orca pane; Orca keeps their agent status.
- Launchers for zsh, bash and fish to set as Orca's default shell, so every new terminal can run in
  the backend (setting **Run in the backend**: All terminals).
- Closing an Orca terminal closes its Rex terminal too, or keeps it running (setting **When an Orca
  terminal closes**); reopening the same pane reattaches.
- Finds the Rex server through `rex server status` (macOS and Linux paths alike) and starts it
  when a terminal needs it; a Rex too old for the plugin, a missing backend or Windows leave
  terminals in Orca, and the status bar item says why.
- With the launcher as Orca's default shell, every agent pane (new, or resumed after a restart)
  runs in the backend, even with **Run in the backend** set to agent terminals; the status bar
  says whether Orca uses the launcher.
- Commands to switch the backend, set up the default shell, show status, open Rex and close Rex
  terminals left by closed panes.
