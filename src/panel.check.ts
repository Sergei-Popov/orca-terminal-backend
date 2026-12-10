import { defineCheck } from 'orca/testing'
import type { SetupState } from './protocol'
import { orcaBuiltIn, readyRex, rexMissing, rexOld, shellTodo, tmuxReady, windows } from './fixtures'

const scenario = (state: SetupState, theme: 'dark' | 'light' = 'dark') => ({
  theme,
  requests: {
    'setup.state': () => state,
    'setup.change': () => state,
    'setup.openRex': () => ({ opened: true })
  }
})

export default defineCheck({
  ready: scenario(readyRex),
  'shell-todo': scenario(shellTodo),
  'rex-missing': scenario(rexMissing),
  'rex-old': scenario(rexOld),
  tmux: scenario(tmuxReady),
  orca: scenario(orcaBuiltIn),
  windows: scenario(windows),
  'ready-light': scenario(readyRex, 'light')
})
