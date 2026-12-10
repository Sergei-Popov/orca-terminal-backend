// Runs an Orca pane's shell or agent in a tmux session. tmux attaches to a terminal by itself;
// the bridge only carries the pane's environment over and names the session after the pane, so
// a pane Orca starts again reattaches (`new-session -A`).
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { BOOT_SCRIPT, carriedEnv, writeEnvFile } from './env.mjs'
import { tmuxSessionName } from './naming.mjs'
import { FALLBACK } from './rex-bridge.mjs'

/**
 * @param {{
 *   mode: 'shell' | 'run',
 *   program: string[],
 *   config: { tmuxPath?: string, onClose?: 'close' | 'keep' },
 *   stateDir: string,
 *   env: NodeJS.ProcessEnv,
 *   cwd: string
 * }} options
 * @returns {Promise<number>}
 */
export async function runTmuxBridge({ mode, program, config, stateDir, env, cwd }) {
  const tmux = config.tmuxPath
  if (!tmux || !fs.existsSync(tmux)) {
    process.stderr.write('\r\x1b[2m[terminal backend] tmux was not found; using the regular terminal.\x1b[0m\r\n')
    return FALLBACK
  }
  const paneKey = mode === 'shell' ? env.ORCA_PANE_KEY || '' : ''
  const name = tmuxSessionName(paneKey)
  const realShell = mode === 'shell' ? program[0] : undefined
  const envFile = writeEnvFile(path.join(stateDir, 'env'), carriedEnv(env, realShell ? { SHELL: realShell } : {}))
  const existed = paneKey ? spawnSync(tmux, ['has-session', '-t', `=${name}`], { stdio: 'ignore' }).status === 0 : false
  // tmux needs the pane's own TERM; the env file must not reach an existing session.
  const child = spawn(
    tmux,
    ['new-session', '-A', '-s', name, '-c', cwd, '/bin/sh', '-c', BOOT_SCRIPT, 'sh', envFile, '-', ...program],
    { stdio: 'inherit', env: { ...env, ELECTRON_RUN_AS_NODE: undefined } }
  )
  if (existed) setTimeout(() => fs.rm(envFile, { force: true }, () => {}), 2000)
  let hungUp = false
  const onHangup = () => {
    hungUp = true
    if (config.onClose !== 'keep') spawnSync(tmux, ['kill-session', '-t', `=${name}`], { stdio: 'ignore' })
  }
  process.on('SIGHUP', onHangup)
  process.on('SIGTERM', onHangup)
  process.on('SIGINT', () => {})
  return new Promise((resolve) => {
    child.on('error', () => {
      fs.rm(envFile, { force: true }, () => {})
      resolve(FALLBACK)
    })
    child.on('exit', (code, signal) => {
      fs.rm(envFile, { force: true }, () => {})
      resolve(hungUp ? 129 : signal ? 128 + 1 : code ?? 0)
    })
  })
}
