// Entry point of the Terminal Backend runtime, started by the launchers in bin/.
//
//   tb.mjs shell <real-shell> [args...]   an Orca pane's shell (the launcher Orca starts)
//   tb.mjs run <payload>                  an agent launch rewritten by the plugin's hook
//   tb.mjs status                         JSON: backend, Rex server, sessions
//
// Exit status 75 from `shell` tells the launcher to start the plain shell instead.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { FALLBACK, runRexBridge, setDebugFile } from './lib/rex-bridge.mjs'
import { runTmuxBridge } from './lib/tmux-bridge.mjs'
import { connectControl, defaultSocketPath, socketExists } from './lib/rex.mjs'
import { decodeRunPayload } from './lib/run-args.mjs'

const HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STATE_DIR = path.join(HOME, 'state')

process.title = 'orca-terminal-backend'
// An existing debug.log turns on the bridge's log (see docs/setup.md, Troubleshooting).
const DEBUG_LOG = path.join(HOME, 'debug.log')
if (fs.existsSync(DEBUG_LOG)) setDebugFile(DEBUG_LOG)
// Don't hand Electron's switch to programs started from here.
delete process.env.ELECTRON_RUN_AS_NODE

/**
 * @returns {{ backend: 'orca' | 'rex' | 'tmux', scope: 'all' | 'agents', onClose: 'close' | 'keep',
 *   rexPath?: string, tmuxPath?: string, socketPath?: string, version?: string, shells?: Record<string, string> }}
 */
function readConfig() {
  try {
    return { backend: 'orca', scope: 'agents', onClose: 'close', ...JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8')) }
  } catch {
    return { backend: 'orca', scope: 'agents', onClose: 'close' }
  }
}

/** True inside a terminal that already lives in Rex or tmux: never nest another one. */
function insideMultiplexer() {
  return Boolean(process.env.REX_BLOCK || process.env.TMUX)
}

/**
 * Runs `program` through the configured backend.
 * @param {'shell' | 'run'} mode @param {string[]} program @param {string} [agent]
 */
async function bridge(mode, program, agent) {
  const config = readConfig()
  const options = { mode, program, agent, config, stateDir: STATE_DIR, env: process.env, cwd: process.cwd() }
  if (config.backend === 'rex') return runRexBridge(options)
  if (config.backend === 'tmux') return runTmuxBridge(options)
  return FALLBACK
}

/**
 * Runs a command directly in this terminal, as Orca would have.
 * @param {string} shell @param {string} command
 * @returns {Promise<number>}
 */
function runDirect(shell, command) {
  return new Promise((resolve) => {
    process.on('SIGINT', () => {})
    const child = spawn(shell, ['-c', command], { stdio: 'inherit' })
    child.on('error', () => resolve(127))
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 128 + (os.constants.signals[signal] ?? 1) : 1)))
  })
}

async function status() {
  const config = readConfig()
  const socketPath = config.socketPath || defaultSocketPath()
  /** @type {Record<string, unknown>} */
  const out = { backend: config.backend, scope: config.scope, socketPath, rexServer: false }
  if (socketExists(socketPath)) {
    try {
      const control = await connectControl({ socketPath, name: 'orca-terminal-backend-status' })
      const version = await control.call('server.version', {})
      const { sessions = [] } = await control.call('session.list', {})
      out.rexServer = true
      out.rexVersion = version?.rex_version
      out.sessions = sessions.filter((/** @type {any} */ s) => String(s.label).startsWith('Orca · ')).map((/** @type {any} */ s) => s.label)
      control.close()
    } catch (error) {
      out.error = error instanceof Error ? error.message : String(error)
    }
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n')
  return 0
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'shell') {
    const [shell, ...args] = rest
    if (!shell || insideMultiplexer() || !process.stdin.isTTY || !process.stdout.isTTY) return FALLBACK
    return bridge('shell', [shell, ...args])
  }
  if (command === 'run') {
    const payload = decodeRunPayload(rest[0] ?? '')
    if (!payload) {
      process.stderr.write('terminal backend: bad run payload\n')
      return 2
    }
    const shell = payload.shell || readConfig().shells?.zsh || '/bin/zsh'
    if (insideMultiplexer() || !process.stdin.isTTY || !process.stdout.isTTY) return runDirect(shell, payload.command)
    const code = await bridge('run', [shell, '-c', payload.command], payload.agent)
    return code === FALLBACK ? runDirect(shell, payload.command) : code
  }
  if (command === 'status') return status()
  process.stderr.write('usage: tb.mjs shell <shell> [args...] | run <payload> | status\n')
  return 2
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`terminal backend: ${error instanceof Error ? error.stack : String(error)}\n`)
    process.exit(FALLBACK)
  }
)
