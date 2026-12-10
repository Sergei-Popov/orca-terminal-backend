// Installs the runtime where Orca can start it: launchers in <home>/bin, the bridge in
// <home>/runtime, the chosen settings in <home>/config.json and <home>/config.sh. The plugin's
// worker runs this whenever it starts and whenever a setting changes.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { shellQuote } from './env.mjs'

/** Shells Orca recognises by name and sets its shell integration up for. */
export const SHELL_NAMES = /** @type {const} */ (['zsh', 'bash', 'fish'])

/** The default install directory: no spaces, so the path is easy to paste in Orca's Settings. */
export function defaultHome(home = os.homedir()) {
  return path.join(home, '.local', 'share', 'orca-terminal-backend')
}

/**
 * The first existing executable among `candidates`.
 * @param {string[]} candidates
 * @param {(file: string) => boolean} [isExecutable]
 */
export function firstExecutable(candidates, isExecutable = canExecute) {
  return candidates.find((file) => file && isExecutable(file))
}

/** @param {string} file */
export function canExecute(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/** @param {string} home */
export function rexCandidates(home = os.homedir()) {
  const app = 'Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex'
  return [
    path.join('/Applications', app),
    path.join(home, 'Applications', app),
    '/opt/homebrew/bin/rex',
    '/usr/local/bin/rex',
    path.join(home, '.local', 'bin', 'rex'),
    '/usr/bin/rex'
  ]
}

export const TMUX_CANDIDATES = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux', '/run/current-system/sw/bin/tmux']

/**
 * The real program behind each launcher name.
 * @param {string} loginShell the account's shell, such as /bin/zsh
 * @param {(file: string) => boolean} [isExecutable]
 * @returns {Record<string, string>}
 */
export function realShells(loginShell, isExecutable = canExecute) {
  /** @type {Record<string, string>} */
  const out = {}
  for (const name of SHELL_NAMES) {
    const own = path.basename(loginShell) === name && isExecutable(loginShell) ? loginShell : undefined
    const found =
      own ?? firstExecutable([`/bin/${name}`, `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`], isExecutable)
    if (found) out[name] = found
  }
  return out
}

/**
 * The launcher Orca starts as its default shell. It is named after the shell (zsh, bash, fish)
 * so that Orca sets up its shell integration for it, and starts that shell either through the
 * bridge or directly.
 * @param {{ home: string, node: string, shell: string, name: string }} options
 */
export function shellLauncher({ home, node, shell, name }) {
  return `#!/bin/sh
# ${name} launcher of the Orca plugin "Terminal Backend". Rewritten each time the plugin starts.
# Choose it in Orca: Settings > Terminal > Terminal shell > Custom shell. It starts ${shell}
# in Rex or tmux when the plugin says so, and directly otherwise.
TB_HOME=${shellQuote(home)}
TB_SHELL=${shellQuote(shell)}
TB_NODE=${shellQuote(node)}
interactive=1
skip=0
for arg in "$@"; do
  if [ "$skip" = 1 ]; then skip=0; continue; fi
  case "$arg" in
    --rcfile|--init-file|--init-command|-C|-o|+o) skip=1 ;;
    --rcfile=*|--init-file=*|--init-command=*) ;;
    --login|--interactive|--no-rcs|--norc|--noprofile|-) ;;
    --*) interactive=0 ;;
    -*c*) interactive=0 ;;
    -*) ;;
    *) interactive=0 ;;
  esac
done
TB_BACKEND=orca
TB_SCOPE=agents
[ -r "$TB_HOME/config.sh" ] && . "$TB_HOME/config.sh"
# Tells the plugin that Orca starts this launcher as its default shell.
: > "$TB_HOME/launcher-used" 2>/dev/null
# Orca gives an agent's pane ORCA_AGENT_LAUNCH_TOKEN, for new agents and for the ones it
# resumes after a restart, which its launch hook doesn't see: those always go to the backend.
want=0
[ "$TB_SCOPE" = all ] && want=1
[ -n "\${ORCA_AGENT_LAUNCH_TOKEN:-}" ] && want=1
if [ "$interactive" = 1 ] && [ "$TB_BACKEND" != orca ] && [ "$want" = 1 ] \\
  && [ -z "\${REX_BLOCK:-}\${TMUX:-}" ] && [ -t 0 ] && [ -t 1 ] && [ -x "$TB_NODE" ]; then
  ELECTRON_RUN_AS_NODE=1 "$TB_NODE" "$TB_HOME/runtime/tb.mjs" shell "$TB_SHELL" "$@"
  status=$?
  [ "$status" -eq 75 ] || exit "$status"
fi
exec "$TB_SHELL" "$@"
`
}

/**
 * The command the agent-launch hook puts in front of an agent: `orca-tb run <payload>`.
 * @param {{ home: string, node: string }} options
 */
export function runLauncher({ home, node }) {
  return `#!/bin/sh
# Agent launcher of the Orca plugin "Terminal Backend". Rewritten each time the plugin starts.
TB_HOME=${shellQuote(home)}
TB_NODE=${shellQuote(node)}
ELECTRON_RUN_AS_NODE=1
export ELECTRON_RUN_AS_NODE
exec "$TB_NODE" "$TB_HOME/runtime/tb.mjs" "$@"
`
}

/**
 * @typedef {{
 *   backend: 'orca' | 'rex' | 'tmux',
 *   scope: 'all' | 'agents',
 *   onClose: 'close' | 'keep',
 *   rexPath?: string,
 *   tmuxPath?: string,
 *   socketPath?: string,
 *   version: string,
 *   shells: Record<string, string>
 * }} RuntimeConfig
 */

/** @param {RuntimeConfig} config */
export function configScript(config) {
  return `# Written by the Orca plugin "Terminal Backend".\nTB_BACKEND=${shellQuote(config.backend)}\nTB_SCOPE=${shellQuote(config.scope)}\n`
}

/**
 * Writes `file` only when its content changes, atomically.
 * @param {string} file @param {string} content @param {number} mode
 * @returns {boolean} whether it changed
 */
export function writeIfChanged(file, content, mode) {
  try {
    if (fs.readFileSync(file, 'utf8') === content) {
      fs.chmodSync(file, mode)
      return false
    }
  } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, content, { mode })
  fs.chmodSync(tmp, mode)
  fs.renameSync(tmp, file)
  return true
}

/**
 * Copies the runtime and writes launchers and config.
 * @param {{ sourceDir: string, home: string, node: string, config: RuntimeConfig }} options
 *   sourceDir: the plugin's runtime/ folder
 * @returns {{ home: string, launchers: Record<string, string>, runLauncher: string, changed: string[] }}
 */
export function installRuntime({ sourceDir, home, node, config }) {
  /** @type {string[]} */
  const changed = []
  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  for (const rel of listRuntimeFiles(sourceDir)) {
    const content = fs.readFileSync(path.join(sourceDir, rel), 'utf8')
    if (writeIfChanged(path.join(home, 'runtime', rel), content, 0o644)) changed.push(`runtime/${rel}`)
  }
  /** @type {Record<string, string>} */
  const launchers = {}
  for (const [name, shell] of Object.entries(config.shells)) {
    const file = path.join(home, 'bin', name)
    if (writeIfChanged(file, shellLauncher({ home, node, shell, name }), 0o755)) changed.push(`bin/${name}`)
    launchers[name] = file
  }
  const run = path.join(home, 'bin', 'orca-tb')
  if (writeIfChanged(run, runLauncher({ home, node }), 0o755)) changed.push('bin/orca-tb')
  if (writeIfChanged(path.join(home, 'config.json'), JSON.stringify(config, null, 2) + '\n', 0o600)) changed.push('config.json')
  if (writeIfChanged(path.join(home, 'config.sh'), configScript(config), 0o600)) changed.push('config.sh')
  return { home, launchers, runLauncher: run, changed }
}

/**
 * Every .mjs file under `dir`, relative, skipping tests.
 * @param {string} dir
 * @param {string} [prefix]
 * @returns {string[]}
 */
export function listRuntimeFiles(dir, prefix = '') {
  /** @type {string[]} */
  const out = []
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...listRuntimeFiles(dir, rel))
    else if (entry.name.endsWith('.mjs') && !entry.name.includes('.test.')) out.push(rel)
  }
  return out.sort()
}
