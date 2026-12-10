import { assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import type { SetupChange, SetupState } from './protocol'
import { orcaBuiltIn, readyRex, rexMissing, shellTodo } from './fixtures'

/** Whether the drawn panel shows `text` anywhere (text, titles, descriptions, labels). */
async function shows(view: TestPanel, text: string): Promise<boolean> {
  await view.settled()
  return JSON.stringify(view.tree()).includes(JSON.stringify(text).slice(1, -1))
}

function host(state: SetupState, changes: SetupChange[] = []) {
  let current = state
  return mockHost({
    requests: {
      'setup.state': () => current,
      'setup.change': (change) => {
        changes.push(change)
        current = { ...current, ...change, active: change.backend === 'orca' ? false : current.active }
        return current
      },
      'setup.openRex': () => ({ opened: true })
    }
  })
}

test('shows the launcher path until Orca uses the launcher', async () => {
  const view = await mount(panel, { host: host(shellTodo) })
  try {
    assert.ok(await shows(view, "Set Orca's default shell to the launcher"), "Set Orca's default shell to the launcher")
    assert.ok(await shows(view, shellTodo.launcher.path))
    assert.ok(await shows(view, 'Active'))
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})

test('marks a finished setup and offers Rex', async () => {
  const view = await mount(panel, { host: host(readyRex) })
  try {
    assert.ok(await shows(view, "Orca's default shell is the launcher"), "Orca's default shell is the launcher")
    assert.ok(await shows(view, 'Rex 1.0.1 is installed'))
    assert.ok(await shows(view, 'Open Rex'))
    assert.ok(!(await shows(view, readyRex.launcher.path)))
  } finally {
    await view.unmount()
  }
})

test('says what is missing when Rex is not installed', async () => {
  const view = await mount(panel, { host: host(rexMissing) })
  try {
    assert.ok(await shows(view, 'Install Rex'), 'Install Rex')
    assert.ok(await shows(view, 'Needs attention'))
    assert.ok(await shows(view, 'Get Rex'))
  } finally {
    await view.unmount()
  }
})

test('switches the backend through the worker', async () => {
  const changes: SetupChange[] = []
  const view = await mount(panel, { host: host(readyRex, changes) })
  try {
    assert.ok(await shows(view, 'Active'), 'Active')
    await view.select({ label: 'Terminal backend' }, 'orca')
    assert.ok(await shows(view, 'Off'), 'Off')
    assert.deepEqual(changes, [{ backend: 'orca' }])
    assert.ok(await shows(view, "Terminals use Orca's built-in terminal."))
  } finally {
    await view.unmount()
  }
})

test('speaks Russian when Orca does', async () => {
  const view = await mount(panel, { locale: 'ru-RU', host: host(orcaBuiltIn) })
  try {
    assert.ok(await shows(view, 'Выключен'), 'Выключен')
    assert.ok(await shows(view, 'Переход с tmux на Rex'))
  } finally {
    await view.unmount()
  }
})
