// Terminal Backend: runs Orca's terminals in Rex (or tmux) instead of Orca's built-in terminal
// process, so they keep running in the Rex server and Rex for Mac and iPhone can open them.
//
// The worker installs a small runtime (launchers and a bridge) under ~/.local/share, keeps its
// config in step with the plugin's settings, rewrites agent launches to go through the bridge,
// and shows the backend in the status bar. Orca transpiles this file when it loads.
import type { OrcaWorkerApi } from 'orca/worker'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  TMUX_CANDIDATES,
  canExecute,
  defaultHome,
  firstExecutable,
  installRuntime,
  realShells,
  rexCandidates
} from '../runtime/lib/install.mjs'
import { API_REVISION, connectControl, rexServerInfo, socketExists } from '../runtime/lib/rex.mjs'
import {
  BACKEND_NAMES,
  type Backend,
  type Settings,
  type WorkspaceRow,
  isLocalWorkspace,
  readSettings,
  setupText,
  statusItem,
  wrapAgentCommand
} from './logic'
import type { SetupChange, SetupState } from './protocol'

const PLUGIN_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const STATUS_ITEM = 'backend'
const REFRESH_MS = 20_000

type State = {
  settings: Settings
  home: string
  runLauncher: string
  launchers: Record<string, string>
  rexPath?: string
  tmuxPath?: string
  shells: Record<string, string>
  loginShell: string
  serverUp: boolean | null
  rexVersion?: string
  /** Where the Rex server listens, as `rex server status` reports it. */
  socketPath?: string
  /** True when the Rex server speaks only API revisions older than the bridge's. */
  rexTooOld: boolean
  workspaces: WorkspaceRow[]
  workspacesAt: number
}

function pluginVersion(): string {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'orca-plugin.json'), 'utf8')).version ?? '0.0.0')
  } catch {
    return '0.0.0'
  }
}

function loginShell(): string {
  try {
    return os.userInfo().shell || process.env.SHELL || '/bin/zsh'
  } catch {
    return process.env.SHELL || '/bin/zsh'
  }
}

// The launchers and the bridge are POSIX shell and Unix sockets: Windows keeps Orca's terminal.
const SUPPORTED = process.platform !== 'win32'

/** Whether Orca has started the launcher, that is, the default shell is set up. */
function launcherUsed(state: State): boolean {
  return fs.existsSync(path.join(state.home, 'launcher-used'))
}

function available(state: State): boolean {
  if (!SUPPORTED) return false
  if (state.settings.backend === 'rex') return Boolean(state.rexPath) && !state.rexTooOld
  if (state.settings.backend === 'tmux') return Boolean(state.tmuxPath)
  return true
}

export default function activate(orca: OrcaWorkerApi): void {
  const version = pluginVersion()
  const shell = loginShell()
  const state: State = {
    settings: readSettings({}),
    // ORCA_TB_HOME moves the runtime, for tests.
    home: process.env.ORCA_TB_HOME || defaultHome(),
    runLauncher: '',
    launchers: {},
    shells: realShells(shell),
    loginShell: shell,
    serverUp: null,
    rexTooOld: false,
    workspaces: [],
    workspacesAt: 0
  }

  /** Re-reads the settings, finds Rex and tmux, and rewrites the installed runtime. */
  const sync = async (): Promise<void> => {
    state.settings = readSettings((await orca.settings.get()) as Record<string, unknown>)
    if (!SUPPORTED) return
    const { rexPath, tmuxPath } = state.settings
    state.rexPath = rexPath ? (canExecute(rexPath) ? rexPath : undefined) : firstExecutable(rexCandidates())
    state.tmuxPath = tmuxPath ? (canExecute(tmuxPath) ? tmuxPath : undefined) : firstExecutable(TMUX_CANDIDATES)
    const installed = installRuntime({
      sourceDir: path.join(PLUGIN_DIR, 'runtime'),
      home: state.home,
      node: process.execPath,
      config: {
        backend: state.settings.backend,
        scope: state.settings.scope,
        onClose: state.settings.onClose,
        rexPath: state.rexPath,
        tmuxPath: state.tmuxPath,
        socketPath: state.socketPath,
        version,
        shells: state.shells
      }
    })
    state.runLauncher = installed.runLauncher
    state.launchers = installed.launchers
    if (installed.changed.length) orca.log(`installed ${installed.changed.join(', ')} in ${installed.home}`)
  }

  /** Asks rex where its server listens and which version it is, without starting it. */
  const probeServer = async (): Promise<void> => {
    if (!SUPPORTED || state.settings.backend !== 'rex' || !state.rexPath) {
      state.serverUp = null
      state.rexTooOld = false
      return
    }
    const info = await rexServerInfo(state.rexPath)
    state.serverUp = Boolean(info?.socketPath)
    if (!info) return
    state.rexVersion = info.version
    state.rexTooOld = typeof info.apiRevision === 'number' && info.apiRevision < API_REVISION
    if (info.socketPath && info.socketPath !== state.socketPath) {
      // Launchers read the socket from the config: write it down.
      state.socketPath = info.socketPath
      await sync().catch(() => {})
    }
  }

  const showStatus = async (): Promise<void> => {
    const item = statusItem({
      settings: state.settings,
      available: available(state),
      serverUp: state.serverUp,
      rexVersion: state.rexVersion,
      launcherUsed: launcherUsed(state),
      problem: !SUPPORTED
        ? "Terminal Backend runs on macOS and Linux. On Windows, terminals stay in Orca's built-in terminal."
        : state.rexTooOld && state.settings.backend === 'rex'
          ? `Rex ${state.rexVersion ?? ''} is older than this plugin supports, so terminals open in Orca as usual. Update Rex.`.replace('  ', ' ')
          : undefined
    })
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, ...item, visible: true }).catch(() => {})
  }

  const snapshot = (): SetupState => {
    const name = path.basename(state.loginShell)
    return {
      supported: SUPPORTED,
      platform: process.platform,
      backend: state.settings.backend,
      scope: state.settings.scope,
      onClose: state.settings.onClose,
      rex: {
        path: state.rexPath ?? null,
        serverUp: state.settings.backend === 'rex' ? state.serverUp : null,
        version: state.rexVersion ?? null,
        tooOld: state.rexTooOld
      },
      tmux: { path: state.tmuxPath ?? null },
      launcher: {
        path: state.launchers[name] ?? state.launchers.zsh ?? Object.values(state.launchers)[0] ?? '',
        used: launcherUsed(state),
        shell: name
      },
      active: SUPPORTED && state.settings.backend !== 'orca' && available(state)
    }
  }

  let lastPosted = ''
  const postState = (): void => {
    const next = snapshot()
    const text = JSON.stringify(next)
    if (text === lastPosted) return
    lastPosted = text
    orca.panels.post('setup.changed', next)
  }

  const refresh = async (): Promise<void> => {
    try {
      await sync()
    } catch (error) {
      orca.log(`could not install the runtime: ${error instanceof Error ? error.message : String(error)}`)
    }
    await probeServer()
    await showStatus()
    postState()
  }

  const loadWorkspaces = async (): Promise<void> => {
    const result = await orca.host.call('workspace.list', {})
    state.workspaces = result.workspaces.map((w) => ({ id: w.id, path: w.path, hostId: w.hostId }))
    state.workspacesAt = Date.now()
  }

  // Agents Orca starts go through the bridge, on this computer only: an SSH workspace's
  // terminal runs on a host where the launcher isn't installed.
  orca.hooks.on('agent.launch.before', async (event, next) => {
    if (!available(state) || state.settings.backend === 'orca' || !state.runLauncher) return undefined
    let local = isLocalWorkspace(event.workspaceId, state.workspaces)
    if (local === undefined || Date.now() - state.workspacesAt > 5 * 60_000) {
      await loadWorkspaces().catch(() => {})
      local = isLocalWorkspace(event.workspaceId, state.workspaces)
    }
    const command = wrapAgentCommand({
      settings: state.settings,
      available: available(state),
      local: local === true,
      runLauncher: state.runLauncher,
      command: event.command,
      agent: event.agent,
      shell: state.shells[path.basename(state.loginShell)] ?? state.loginShell
    })
    if (!command) return undefined
    return next({ ...event, command })
  })

  const setBackend = async (backend: Backend): Promise<string> => {
    await orca.settings.set('backend', backend)
    await refresh()
    if (!SUPPORTED) return "Saved. Terminal Backend runs on macOS and Linux; on Windows, terminals stay in Orca's built-in terminal."
    if (backend === 'orca') return "New terminals use Orca's built-in terminal. Terminals already open keep running where they are."
    const where = state.settings.scope === 'all' ? 'New terminals' : 'Agents Orca starts'
    const missing = available(state)
      ? ''
      : state.rexTooOld && backend === 'rex'
        ? ' This Rex is too old for the plugin, so they open in Orca until Rex is updated.'
        : ` ${BACKEND_NAMES[backend]} was not found, so they open in Orca until it is installed or its path is set.`
    return `${where} now run in ${BACKEND_NAMES[backend]}.${missing}`
  }

  orca.commands.register('useRex', () => setBackend('rex'))
  orca.commands.register('useTmux', () => setBackend('tmux'))
  orca.commands.register('useOrca', () => setBackend('orca'))
  orca.commands.register('toggle', () => setBackend(state.settings.backend === 'orca' ? 'rex' : 'orca'))
  orca.commands.register('setupShell', async () => {
    await refresh()
    if (!SUPPORTED) return "Terminal Backend runs on macOS and Linux. On Windows, Orca's own terminal is used."
    return setupText({ launchers: state.launchers, loginShell: state.loginShell, settings: state.settings, launcherUsed: launcherUsed(state) })
  })
  const openRex = (): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      if (process.platform !== 'darwin') return resolve(false)
      const child = spawn('open', ['-a', 'Rex'], { stdio: 'ignore' })
      child.on('error', () => resolve(false))
      child.on('exit', (code) => resolve(code === 0))
    })
  orca.commands.register('openRex', async () => {
    if (process.platform !== 'darwin') return 'Rex for Mac opens on macOS only.'
    return (await openRex())
      ? 'Opened Rex. Orca terminals are in the sessions named "Orca · <workspace>".'
      : 'Rex for Mac is not installed.'
  })

  // The setup panel.
  orca.panels.handle('setup.state', async () => {
    await refresh()
    return snapshot()
  })
  orca.panels.handle('setup.change', async (change: SetupChange) => {
    const { backend, scope, onClose } = change ?? {}
    if (backend && backend in BACKEND_NAMES) await orca.settings.set('backend', backend)
    if (scope === 'agents' || scope === 'all') await orca.settings.set('scope', scope)
    if (onClose === 'close' || onClose === 'keep') await orca.settings.set('onClose', onClose)
    await refresh()
    return snapshot()
  })
  orca.panels.handle('setup.openRex', async () => ({ opened: await openRex() }))
  orca.commands.register('status', async () => {
    await refresh()
    const s = state.settings
    const lines = [
      `Backend: ${BACKEND_NAMES[s.backend]} (${s.scope === 'all' ? 'all terminals' : 'agent terminals'}; closing an Orca terminal ${s.onClose === 'keep' ? 'keeps' : 'closes'} it in ${BACKEND_NAMES[s.backend]}).`,
      `Rex: ${state.rexPath ?? 'not found'}${state.serverUp ? `, server running${state.rexVersion ? ` (${state.rexVersion})` : ''} at ${state.socketPath}` : state.serverUp === false ? ', server not running (the next terminal starts it)' : ''}${state.rexTooOld ? '; too old for this plugin, update Rex' : ''}.`,
      `tmux: ${state.tmuxPath ?? 'not found'}.`,
      `Runtime: ${state.home}.`,
      `Default shell launcher: ${state.launchers[path.basename(state.loginShell)] ?? Object.values(state.launchers)[0] ?? 'none'} (${launcherUsed(state) ? 'Orca uses it' : 'not set in Orca yet: agents Orca resumes after a restart stay in Orca'}).`
    ]
    return lines.join('\n')
  })
  orca.commands.register('cleanup', async () => {
    await probeServer()
    const socketPath = state.socketPath
    if (!state.serverUp || !socketPath || !socketExists(socketPath)) return 'The Rex server is not running.'
    const control = await connectControl({ socketPath, name: 'orca-terminal-backend-cleanup', version })
    let closed = 0
    try {
      const { sessions = [] } = await control.call('session.list', {})
      for (const session of sessions) {
        if (!String(session.label).startsWith('Orca · ')) continue
        await control.call('session.attach', { session_id: session.session_id })
        const { blocks = [] } = await control.call('session.list_blocks', { session_id: session.session_id })
        for (const block of blocks) {
          // A terminal nobody shows: its Orca pane closed while "Keep it running" was on.
          if (block.owner || !String(block.label).startsWith('Orca: ')) continue
          await control.call('block.close', { session_id: session.session_id, block_id: block.block_id }).catch(() => {})
          closed++
        }
        const view = await control.call('session.view', { session_id: session.session_id }).catch(() => null)
        if (view && (view.windows ?? []).length === 0) {
          await control.call('session.destroy', { session_id: session.session_id }).catch(() => {})
        }
      }
    } finally {
      control.close()
    }
    return closed ? `Closed ${closed} Rex terminal${closed === 1 ? '' : 's'} that no Orca pane showed.` : 'No Rex terminals were left behind.'
  })

  orca.settings.onDidChange(() => void refresh())
  orca.events.on('workspace.created', () => void loadWorkspaces().catch(() => {}))

  void refresh().then(() => loadWorkspaces().catch(() => {}))
  const timer = setInterval(() => {
    void probeServer()
      .then(showStatus)
      .then(postState)
  }, REFRESH_MS)
  timer.unref?.()
}
