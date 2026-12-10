// Carries an Orca pane's environment into a terminal that Rex or tmux starts.
//
// The program in a Rex block is started by the Rex server, not by Orca, so it would not see
// Orca's variables: the shell integration (ZDOTDIR, ORCA_SHELL_FEATURES), the agent-status hook
// endpoint and token, ORCA_PANE_KEY, per-worktree history, the startup command of an agent
// launch. The bridge writes them to a one-time file that the block's first process reads and
// deletes, so nothing secret is saved with the Rex terminal or left on disk.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'

/** Variables that belong to the terminal itself, the bridge, or a single process. */
export const EXCLUDED_NAMES = new Set([
  'TERM',
  'TERMINFO',
  'COLUMNS',
  'LINES',
  'PWD',
  'OLDPWD',
  'SHLVL',
  '_',
  'TMUX',
  'TMUX_PANE',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE'
])

/** Prefixes of variables the target terminal sets for itself, or the bridge's own. */
export const EXCLUDED_PREFIXES = ['REX_', 'ORCA_TB_']

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Quotes a value for a POSIX shell: single quotes, with each `'` written as `'\''`.
 * @param {string} value
 */
export function shellQuote(value) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * The variables to carry over, as [name, value] pairs sorted by name.
 * @param {NodeJS.ProcessEnv} env
 * @param {Record<string, string | undefined>} [overrides] set (string) or drop (undefined)
 * @returns {[string, string][]}
 */
export function carriedEnv(env, overrides = {}) {
  /** @type {Map<string, string>} */
  const out = new Map()
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || !NAME.test(name)) continue
    if (EXCLUDED_NAMES.has(name) || EXCLUDED_PREFIXES.some((p) => name.startsWith(p))) continue
    if (value.includes('\0')) continue
    out.set(name, value)
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (!NAME.test(name)) continue
    if (value === undefined) out.delete(name)
    else out.set(name, value)
  }
  return [...out.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * A script for `.` in a POSIX shell that exports every pair.
 * @param {[string, string][]} pairs
 */
export function envScript(pairs) {
  return pairs.map(([name, value]) => `export ${name}=${shellQuote(value)}\n`).join('')
}

/**
 * Writes a one-time environment file only this user can read, and returns its path.
 * @param {string} dir a private directory (created 0700)
 * @param {[string, string][]} pairs
 */
export function writeEnvFile(dir, pairs) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    fs.chmodSync(dir, 0o700)
  } catch {}
  const file = path.join(dir, `${crypto.randomBytes(12).toString('hex')}.env`)
  fs.writeFileSync(file, envScript(pairs), { mode: 0o600, flag: 'wx' })
  return file
}

/**
 * The first process of a bridged terminal: `sh -c BOOT_SCRIPT sh <env-file> <gate> <program> [args...]`.
 * When `gate` is a FIFO it first waits for the bridge to open it, so the program prints nothing
 * before the bridge streams the terminal. It loads and deletes the environment file and becomes
 * the program. When the files are gone, as when Rex restores the terminal after a restart, it
 * starts the program as is.
 */
export const BOOT_SCRIPT = [
  'f=$1; g=$2; shift 2',
  'if [ -p "$g" ]; then read -r _ < "$g"; rm -f "$g"; fi',
  'if [ -f "$f" ]; then',
  '  rb=${REX_BIN_DIR-}',
  '  . "$f"',
  '  rm -f "$f"',
  '  if [ -n "$rb" ]; then PATH="$rb:$PATH"; export PATH; fi',
  'fi',
  'exec "$@"'
].join('\n')

/**
 * Makes a FIFO the boot script waits on.
 * @param {string} dir a private directory
 * @returns {string} its path
 */
export function makeGate(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, `${crypto.randomBytes(12).toString('hex')}.gate`)
  const result = spawnSync('mkfifo', ['-m', '600', file], { stdio: 'ignore' })
  if (result.status !== 0) throw new Error('mkfifo failed')
  return file
}

/**
 * Lets the boot script go on: opens the FIFO without blocking once the script waits on it,
 * writes a line and closes it. Resolves false when nobody waited within `timeoutMs`.
 * @param {string} file
 * @param {number} [timeoutMs]
 */
export async function openGate(file, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs
  for (;;) {
    try {
      const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK)
      try {
        fs.writeSync(fd, '\n')
      } catch {}
      fs.closeSync(fd)
      return true
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code
      if (code !== 'ENXIO' || Date.now() > end) {
        try {
          fs.unlinkSync(file)
        } catch {}
        return false
      }
    }
    await new Promise((r) => setTimeout(r, 10))
  }
}
