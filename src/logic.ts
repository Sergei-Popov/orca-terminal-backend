// Pure decisions of the worker, kept apart from Orca and the file system so they can be tested.
import { encodeRunPayload } from '../runtime/lib/run-args.mjs'
import { shellQuote } from '../runtime/lib/env.mjs'

export type Backend = 'orca' | 'rex' | 'tmux'
export type Scope = 'agents' | 'all'
export type OnClose = 'close' | 'keep'

export type Settings = {
  backend: Backend
  scope: Scope
  onClose: OnClose
  rexPath: string
  tmuxPath: string
}

export const DEFAULT_SETTINGS: Settings = {
  backend: 'rex',
  scope: 'agents',
  onClose: 'close',
  rexPath: '',
  tmuxPath: ''
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback

/** Settings as Orca stores them, with anything unknown replaced by its default. */
export function readSettings(values: Record<string, unknown>): Settings {
  return {
    backend: oneOf(values.backend, ['orca', 'rex', 'tmux'] as const, DEFAULT_SETTINGS.backend),
    scope: oneOf(values.scope, ['agents', 'all'] as const, DEFAULT_SETTINGS.scope),
    onClose: oneOf(values.onClose, ['close', 'keep'] as const, DEFAULT_SETTINGS.onClose),
    rexPath: typeof values.rexPath === 'string' ? values.rexPath.trim() : '',
    tmuxPath: typeof values.tmuxPath === 'string' ? values.tmuxPath.trim() : ''
  }
}

export const BACKEND_NAMES: Record<Backend, string> = { orca: 'Orca', rex: 'Rex', tmux: 'tmux' }

/**
 * The command that runs an agent through the backend in place of `command`, or null to leave
 * the launch alone.
 */
export function wrapAgentCommand(input: {
  settings: Settings
  available: boolean
  local: boolean
  runLauncher: string
  command: string
  agent: string
  shell?: string
}): string | null {
  const { settings, available, local, runLauncher, command, agent, shell } = input
  if (settings.backend === 'orca' || !available || !local) return null
  if (!command.trim() || command.includes(runLauncher)) return null
  return `${shellQuote(runLauncher)} run ${encodeRunPayload({ command, agent, shell })}`
}

export type WorkspaceRow = { id: string; path: string; hostId: string | null }

/**
 * Whether the workspace an agent starts in is on this computer, where the launcher is.
 * `undefined` when the list doesn't know it yet.
 */
export function isLocalWorkspace(workspaceId: string | null, rows: readonly WorkspaceRow[]): boolean | undefined {
  // Terminals outside a workspace (the floating terminal) run on this computer.
  if (!workspaceId) return true
  const row = rows.find((r) => r.id === workspaceId || workspaceId.endsWith(`::${r.path}`))
  if (!row) return undefined
  return row.hostId === null || row.hostId === 'local'
}

export type StatusItem = {
  text: string
  icon: 'terminal'
  tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  tooltip: string
}

/** The status bar item for the current state. */
export function statusItem(input: {
  settings: Settings
  available: boolean
  serverUp: boolean | null
  rexVersion?: string
  /** Why the backend can't be used here, shown instead of the usual tooltip. */
  problem?: string
  /** Whether Orca starts the plugin's launcher as its default shell. */
  launcherUsed?: boolean
}): StatusItem {
  const { settings, available, serverUp, rexVersion, problem, launcherUsed = true } = input
  const setup = launcherUsed ? '' : ' Agents Orca resumes after a restart stay in Orca until you run "Terminal Backend: Set Up Default Shell".'
  const where = settings.scope === 'all' ? 'all terminals' : 'agent terminals'
  if (problem) {
    return { text: BACKEND_NAMES[settings.backend], icon: 'terminal', tone: 'warning', tooltip: problem }
  }
  if (settings.backend === 'orca') {
    return {
      text: 'Orca',
      icon: 'terminal',
      tone: 'neutral',
      tooltip: "Terminals use Orca's built-in terminal. Click to run them in Rex."
    }
  }
  const name = BACKEND_NAMES[settings.backend]
  if (!available) {
    return {
      text: name,
      icon: 'terminal',
      tone: 'warning',
      tooltip: `${name} was not found, so terminals open in Orca as usual. Set its path in the plugin's settings. Click to switch to Orca's built-in terminal.`
    }
  }
  if (settings.backend === 'rex' && serverUp === false) {
    return {
      text: name,
      icon: 'terminal',
      tone: 'warning',
      tooltip: `The Rex server isn't running; the next terminal starts it. Runs ${where} in Rex.${setup} Click to switch to Orca's built-in terminal.`
    }
  }
  const version = settings.backend === 'rex' && rexVersion ? ` ${rexVersion}` : ''
  return {
    text: name,
    icon: 'terminal',
    tone: 'success',
    tooltip: `Runs ${where} in ${name}${version}.${setup} Click to switch to Orca's built-in terminal.`
  }
}

/** The text of the "Set Up Default Shell" command. */
export function setupText(input: {
  launchers: Record<string, string>
  loginShell: string
  settings: Settings
  launcherUsed: boolean
}): string {
  const { launchers, loginShell, settings, launcherUsed } = input
  const name = loginShell.split('/').pop() ?? 'zsh'
  const launcher = launchers[name] ?? launchers.zsh ?? Object.values(launchers)[0] ?? ''
  const lines = [
    launcherUsed
      ? 'Orca already starts the launcher as its default shell.'
      : "Orca's own launch hook covers new agents only. To also run agents Orca resumes after a restart in the backend:",
    '1. Open Settings > Terminal > Terminal shell and choose Custom shell.',
    `2. Enter in Custom shell executable: ${launcher}`,
    '3. Open a new terminal. The status bar tooltip and the Terminal Backend panel then show it in use.',
    `Optional: set "Run in the backend" to "All terminals" to run every terminal there, not only agents (now: ${settings.scope === 'all' ? 'All terminals' : 'Agent terminals'}).`,
    '',
    `The launcher starts your ${name} directly for terminals that stay in Orca, and whenever Rex or tmux can't be used, so it is safe to leave set.`,
    'Other launchers: ' + Object.entries(launchers).map(([shell, file]) => `${shell}: ${file}`).join(', ')
  ]
  return lines.join('\n')
}
