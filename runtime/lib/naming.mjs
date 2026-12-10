// Names and bookkeeping that tie Orca panes to Rex sessions, windows and blocks.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

/**
 * Rex labels are at most 128 characters and hold no control characters.
 * @param {unknown} text
 */
export function cleanLabel(text, max = 128) {
  const clean = String(text)
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean
}

/**
 * The Rex session an Orca pane belongs to: one per Orca workspace (worktree or folder), so
 * Rex.app shows the same grouping as Orca's sidebar.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} cwd
 */
export function workspaceRoot(env, cwd) {
  return env.ORCA_WORKTREE_PATH || cwd
}

/** @param {NodeJS.ProcessEnv} env @param {string} cwd */
export function sessionLabel(env, cwd) {
  const root = workspaceRoot(env, cwd)
  const name = path.basename(root.replace(/\/+$/, '')) || root || 'home'
  return cleanLabel(`Orca · ${name}`)
}

/**
 * The window (Rex tab) label: the agent for an agent launch, else the shell's name.
 * @param {{ agent?: string, shell?: string }} what
 */
export function windowLabel({ agent, shell }) {
  if (agent) return cleanLabel(agent, 64)
  return cleanLabel(shell ? path.basename(shell).replace(/^-/, '') : 'shell', 64)
}

/**
 * tmux session names can't hold `.` or `:`.
 * @param {string} paneKey
 */
export function tmuxSessionName(paneKey, fallback = crypto.randomBytes(4).toString('hex')) {
  const key = paneKey ? crypto.createHash('sha1').update(paneKey).digest('hex').slice(0, 10) : fallback
  return `orca-${key}`
}

/**
 * Remembers which Rex block shows an Orca pane, so a pane that Orca starts again (after a
 * restart, say) reattaches instead of starting a new terminal.
 */
export class PaneRegistry {
  /** @param {string} dir */
  constructor(dir) {
    this.dir = dir
  }

  /** @param {string} paneKey */
  file(paneKey) {
    return path.join(this.dir, crypto.createHash('sha256').update(paneKey).digest('hex').slice(0, 32) + '.json')
  }

  /** @param {string} paneKey @returns {{ sessionId: string, blockId: string, at: number } | null} */
  get(paneKey) {
    try {
      const value = JSON.parse(fs.readFileSync(this.file(paneKey), 'utf8'))
      return typeof value?.sessionId === 'string' && typeof value?.blockId === 'string' ? value : null
    } catch {
      return null
    }
  }

  /** @param {string} paneKey @param {{ sessionId: string, blockId: string }} value */
  set(paneKey, value) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const file = this.file(paneKey)
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ ...value, at: Date.now() }), { mode: 0o600 })
    fs.renameSync(tmp, file)
  }

  /** @param {string} paneKey */
  delete(paneKey) {
    try {
      fs.unlinkSync(this.file(paneKey))
    } catch {}
  }
}
