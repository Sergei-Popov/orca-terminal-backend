// What the setup panel and the worker say to each other.
import type { Backend, OnClose, Scope } from './logic'

export type SetupState = {
  /** False on Windows, where the plugin leaves terminals in Orca. */
  supported: boolean
  /** process.platform of the machine Orca runs on. */
  platform: string
  backend: Backend
  scope: Scope
  onClose: OnClose
  rex: {
    /** The rex command the plugin found or was given; null when there is none. */
    path: string | null
    /** null: not asked (another backend is chosen). */
    serverUp: boolean | null
    version: string | null
    /** The Rex is older than the control API revision the bridge speaks. */
    tooOld: boolean
  }
  tmux: { path: string | null }
  launcher: {
    /** The launcher for the account's login shell, to enter in Orca's Terminal shell setting. */
    path: string
    /** Whether Orca has started it, that is, it is Orca's default shell. */
    used: boolean
    shell: string
  }
  /** The backend is usable: agents (and terminals, per scope) go there now. */
  active: boolean
}

export type SetupChange = { backend?: Backend; scope?: Scope; onClose?: OnClose }

declare module 'orca' {
  interface PluginRequests {
    'setup.state': { output: SetupState }
    'setup.change': { input: SetupChange; output: SetupState }
    'setup.openRex': { output: { opened: boolean } }
  }
  interface PluginPanelEvents {
    'setup.changed': SetupState
  }
}
