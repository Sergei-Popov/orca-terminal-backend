// Fictional setup states for the panel's checks, tests and listing images.
import type { SetupState } from './protocol'

export const readyRex: SetupState = {
  supported: true,
  platform: 'darwin',
  backend: 'rex',
  scope: 'agents',
  onClose: 'close',
  rex: {
    path: '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex',
    serverUp: true,
    version: '1.0.1',
    tooOld: false
  },
  tmux: { path: '/opt/homebrew/bin/tmux' },
  launcher: { path: '/Users/alex/.local/share/orca-terminal-backend/bin/zsh', used: true, shell: 'zsh' },
  active: true
}

export const shellTodo: SetupState = { ...readyRex, launcher: { ...readyRex.launcher, used: false } }

export const rexMissing: SetupState = {
  ...readyRex,
  rex: { path: null, serverUp: null, version: null, tooOld: false },
  launcher: { ...readyRex.launcher, used: false },
  active: false
}

export const rexOld: SetupState = {
  ...readyRex,
  rex: { ...readyRex.rex, version: '0.9.4', tooOld: true },
  active: false
}

export const tmuxReady: SetupState = { ...readyRex, backend: 'tmux', rex: { ...readyRex.rex, serverUp: null } }

export const orcaBuiltIn: SetupState = { ...readyRex, backend: 'orca', rex: { ...readyRex.rex, serverUp: null }, active: false }

export const windows: SetupState = { ...orcaBuiltIn, supported: false, platform: 'win32' }
