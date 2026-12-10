import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { decodeRunPayload } from '../runtime/lib/run-args.mjs'
import { isLocalWorkspace, readSettings, statusItem, wrapAgentCommand, DEFAULT_SETTINGS } from './logic'

const workspaces = {
  workspaces: [
    { id: 'repo::/work/app', name: 'app', kind: 'worktree', path: '/work/app', branch: 'main', hostId: 'local' },
    { id: 'repo::/srv/app', name: 'remote', kind: 'worktree', path: '/srv/app', branch: 'main', hostId: 'ssh:box' }
  ],
  truncated: false
}

// tmux stands in for the backend: any executable path makes it "available" without a server.
async function start(settings: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-worker-'))
  process.env.ORCA_TB_HOME = home
  const host = mockHost({
    capabilities: ['settings:own', 'workspace:read'],
    settings: { backend: 'tmux', tmuxPath: '/bin/sh', ...settings },
    results: { 'workspace.list': workspaces, 'statusBar.update': { updated: true } }
  })
  const worker = await mountWorker(main, { host, hooks: ['agent.launch.before'], events: ['workspace.created'] })
  await worker.command('status')
  return { worker, host, home }
}

const launch = (workspaceId: string | null) => ({
  agent: 'claude',
  workspaceId,
  workspaceKind: 'worktree' as const,
  command: 'claude --dangerously-skip-permissions',
  env: {}
})

test('installs the runtime and routes local agent launches through it', async () => {
  const { worker, home } = await start({})
  assert.ok(fs.existsSync(path.join(home, 'runtime', 'tb.mjs')))
  assert.ok(fs.existsSync(path.join(home, 'bin', 'orca-tb')))
  const config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'))
  assert.equal(config.backend, 'tmux')
  assert.equal(config.tmuxPath, '/bin/sh')

  const decision: any = await worker.hooks.fire('agent.launch.before', launch('repo::/work/app'))
  const command: string = decision.event?.command ?? decision.command
  assert.ok(command.startsWith(`'${path.join(home, 'bin', 'orca-tb')}' run `), command)
  assert.equal(decodeRunPayload(command.split(' ').pop()!)?.command, 'claude --dangerously-skip-permissions')

  // An SSH workspace runs where the launcher isn't installed: leave it alone.
  const remote: any = await worker.hooks.fire('agent.launch.before', launch('repo::/srv/app'))
  assert.equal(remote.event?.command ?? remote.command ?? 'claude --dangerously-skip-permissions', 'claude --dangerously-skip-permissions')
})

test('leaves launches alone with the built-in backend, and switches from commands', async () => {
  const { worker, home } = await start({ backend: 'orca' })
  const decision: any = await worker.hooks.fire('agent.launch.before', launch(null))
  assert.equal(decision.event?.command ?? decision.command ?? 'claude --dangerously-skip-permissions', 'claude --dangerously-skip-permissions')
  const message = await worker.command('useTmux')
  assert.match(String(message), /now run in tmux/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).backend, 'tmux')
  assert.match(String(await worker.command('setupShell')), /Settings > Terminal > Terminal shell/)
})

test('answers the setup panel and changes only known settings', async () => {
  const { worker, host, home } = await start({})
  const state = await worker.request('setup.state')
  assert.equal(state.backend, 'tmux')
  assert.equal(state.tmux.path, '/bin/sh')
  assert.equal(state.active, true)
  assert.equal(state.launcher.used, false)
  assert.equal(path.dirname(state.launcher.path), path.join(home, 'bin'))

  const next = await worker.request('setup.change', { scope: 'all', onClose: 'keep' })
  assert.deepEqual([next.scope, next.onClose], ['all', 'keep'])
  const config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'))
  assert.deepEqual([config.scope, config.onClose], ['all', 'keep'])

  // Values a panel shouldn't send are ignored.
  const same = await worker.request('setup.change', { backend: 'bash' as any, scope: 'some' as any })
  assert.deepEqual([same.backend, same.scope], ['tmux', 'all'])
  const writes = host.calls.filter((call: any) => call.method === 'settings.set').map((call: any) => call.params?.key)
  assert.deepEqual(writes.sort(), ['onClose', 'scope'])

  fs.writeFileSync(path.join(home, 'launcher-used'), '')
  assert.equal((await worker.request('setup.state')).launcher.used, true)
})

test('settings, status and workspace rules', () => {
  assert.deepEqual(readSettings({ backend: 'nope', scope: 'all', rexPath: ' /x ' }), { ...DEFAULT_SETTINGS, scope: 'all', rexPath: '/x' })
  assert.equal(statusItem({ settings: { ...DEFAULT_SETTINGS }, available: false, serverUp: null }).tone, 'warning')
  assert.equal(statusItem({ settings: { ...DEFAULT_SETTINGS }, available: true, serverUp: false }).tone, 'warning')
  assert.equal(statusItem({ settings: { ...DEFAULT_SETTINGS }, available: true, serverUp: true, rexVersion: '1.0.1' }).tone, 'success')
  assert.equal(statusItem({ settings: { ...DEFAULT_SETTINGS, backend: 'orca' }, available: true, serverUp: null }).text, 'Orca')
  const old = statusItem({ settings: DEFAULT_SETTINGS, available: false, serverUp: true, problem: 'Update Rex.' })
  assert.deepEqual([old.tone, old.tooltip], ['warning', 'Update Rex.'])
  assert.equal(isLocalWorkspace(null, []), true)
  assert.equal(isLocalWorkspace('x', []), undefined)
  const base = { settings: DEFAULT_SETTINGS, available: true, local: true, runLauncher: '/h/bin/orca-tb', agent: 'codex' }
  assert.equal(wrapAgentCommand({ ...base, command: '' }), null)
  assert.equal(wrapAgentCommand({ ...base, command: "'/h/bin/orca-tb' run abc" }), null)
  assert.equal(wrapAgentCommand({ ...base, available: false, command: 'codex' }), null)
  assert.match(wrapAgentCommand({ ...base, command: 'codex' }) ?? '', /^'\/h\/bin\/orca-tb' run [A-Za-z0-9_-]+$/)
})
