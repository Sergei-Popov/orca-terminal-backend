// Tests of the runtime the plugin installs: the pieces that don't need a Rex server.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { assert, test } from 'orca/testing'
import { TerminalStreamParser } from '../runtime/lib/stream.mjs'
import { ReplyFilter, isFinishedSequence } from '../runtime/lib/replies.mjs'
import { BOOT_SCRIPT, carriedEnv, envScript, makeGate, openGate, shellQuote, writeEnvFile } from '../runtime/lib/env.mjs'
import { FrameDecoder, encodeFrame } from '../runtime/lib/ws.mjs'
import { dataHello, dataResume, parseDataHandshake, defaultSocketPath, parseServerInfo } from '../runtime/lib/rex.mjs'
import { decodeRunPayload, encodeRunPayload } from '../runtime/lib/run-args.mjs'
import { cleanLabel, sessionLabel, tmuxSessionName, PaneRegistry } from '../runtime/lib/naming.mjs'
import { installRuntime, realShells, shellLauncher } from '../runtime/lib/install.mjs'

const ESC = '\u001b'
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `tb-${name}-`))
const rexMessage = (nonce: string, value: unknown) => `${ESC}_rex1;${nonce};${JSON.stringify(value)}${ESC}\\`

test('the stream parser drops the snapshot and splits output from Rex messages', () => {
  const parser = new TerminalStreamParser('42')
  const stream = Buffer.from(
    'GHOSTSNP binary snapshot' + rexMessage('42', { type: 'resize', cols: 80, rows: 24 }) + 'hello' +
      rexMessage('42', { type: 'child_exited', exit_code: 3 }) + 'bye',
    'latin1'
  )
  // Feed it a byte at a time: markers and messages split across reads must still be found.
  const output: Buffer[] = []
  const messages: any[] = []
  let ended = 0
  for (let i = 0; i < stream.length; i++) {
    const result = parser.push(stream.subarray(i, i + 1))
    output.push(...result.output)
    messages.push(...result.messages)
    if (result.snapshotEnded) ended++
  }
  assert.equal(Buffer.concat(output).toString('latin1'), 'hellobye')
  assert.deepEqual(messages.map((m) => m.type), ['resize', 'child_exited'])
  assert.equal(messages[1].exit_code, 3)
  assert.equal(ended, 1)
})

test('the stream parser ignores messages with another nonce', () => {
  const parser = new TerminalStreamParser('7', { skipSnapshot: false })
  const fake = rexMessage('8', { type: 'child_exited', exit_code: 1 })
  const result = parser.push(Buffer.from(`a${fake}b`, 'latin1'))
  assert.equal(Buffer.concat(result.output).toString('latin1'), `a${fake}b`)
  assert.equal(result.messages.length, 0)
})

test('the reply filter drops one duplicate answer per question Rex answered', () => {
  let now = 0
  const filter = new ReplyFilter({ now: () => now })
  filter.noteOutput(`${ESC}[c${ESC}[6n`)
  assert.equal(filter.filterInput(`${ESC}[?62;22c${ESC}[12;1Rx`), 'x')
  // Nothing pending any more: a later identical answer is the user's business.
  assert.equal(filter.filterInput(`${ESC}[3;1R`), `${ESC}[3;1R`)
})

test('the reply filter lets color answers through and forgets old questions', () => {
  let now = 0
  const filter = new ReplyFilter({ now: () => now, ttlMs: 1000 })
  filter.noteOutput(`${ESC}]11;?${ESC}\\`)
  const color = `${ESC}]11;rgb:0000/0000/0000${ESC}\\`
  assert.equal(filter.filterInput(color), color)
  filter.noteOutput(`${ESC}[6n`)
  now = 2000
  assert.equal(filter.filterInput(`${ESC}[1;1R`), `${ESC}[1;1R`)
})

test('the reply filter finds a question split across output chunks', () => {
  const filter = new ReplyFilter({ now: () => 0 })
  filter.noteOutput(`text${ESC}[`)
  filter.noteOutput('6n')
  assert.equal(filter.filterInput(`${ESC}[5;9R`), '')
  assert.equal(isFinishedSequence(`${ESC}[`), false)
  assert.equal(isFinishedSequence(`${ESC}[6n`), true)
  assert.equal(isFinishedSequence(`${ESC}]11;?`), false)
})

test('the environment keeps Orca variables, drops terminal ones and quotes safely', () => {
  const pairs = carriedEnv(
    { ORCA_PANE_KEY: 'pane', TERM: 'xterm', TMUX: '/tmp/x', REX_BLOCK: 'b', ODD: "it's $HOME `x`", 'BAD-NAME': '1' },
    { SHELL: '/bin/zsh' }
  )
  assert.deepEqual(pairs.map(([name]) => name), ['ODD', 'ORCA_PANE_KEY', 'SHELL'])
  const result = spawnSync('/bin/sh', ['-c', `${envScript(pairs)}printf %s "$ODD"`], { encoding: 'utf8' })
  assert.equal(result.stdout, "it's $HOME `x`")
  assert.equal(shellQuote("a'b"), `'a'\\''b'`)
})

test('the boot script loads and deletes the env file, then becomes the program', () => {
  const dir = tmp('boot')
  const envFile = writeEnvFile(dir, [['TB_TEST_VALUE', 'from file']])
  assert.equal(fs.statSync(envFile).mode & 0o777, 0o600)
  const result = spawnSync('/bin/sh', ['-c', BOOT_SCRIPT, 'sh', envFile, '-', '/bin/sh', '-c', 'printf %s "$TB_TEST_VALUE"; exit 4'], {
    encoding: 'utf8'
  })
  assert.equal(result.stdout, 'from file')
  assert.equal(result.status, 4)
  assert.equal(fs.existsSync(envFile), false)
  // Rex restoring a terminal after a restart: the files are gone, the program still starts.
  const again = spawnSync('/bin/sh', ['-c', BOOT_SCRIPT, 'sh', envFile, path.join(dir, 'gone.gate'), '/bin/echo', 'ok'], {
    encoding: 'utf8'
  })
  assert.equal(again.stdout, 'ok\n')
})

test('the boot script waits for its gate', async () => {
  const dir = tmp('gate')
  const gate = makeGate(dir)
  const out = path.join(dir, 'out')
  const { spawn } = await import('node:child_process')
  const child = spawn('/bin/sh', ['-c', BOOT_SCRIPT, 'sh', path.join(dir, 'none.env'), gate, '/bin/sh', '-c', `echo started > '${out}'`])
  const done = new Promise((resolve) => child.on('exit', resolve))
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(fs.existsSync(out), false)
  assert.equal(await openGate(gate), true)
  assert.equal(await done, 0)
  assert.equal(fs.readFileSync(out, 'utf8'), 'started\n')
  assert.equal(fs.existsSync(gate), false)
  // Nobody waiting: gives up and removes the FIFO.
  const lonely = makeGate(dir)
  assert.equal(await openGate(lonely, 0), false)
  assert.equal(fs.existsSync(lonely), false)
})

test('WebSocket frames round-trip, including fragments and long payloads', () => {
  const unmask = (frame: Buffer) => {
    // Turn a masked client frame into the unmasked frame a server would send.
    const len = frame[1] & 0x7f
    const headerLength = len === 126 ? 4 : len === 127 ? 10 : 2
    const mask = frame.subarray(headerLength, headerLength + 4)
    const body = Buffer.from(frame.subarray(headerLength + 4)).map((b, i) => b ^ mask[i & 3])
    const header = Buffer.from(frame.subarray(0, headerLength))
    header[1] &= 0x7f
    return Buffer.concat([header, body])
  }
  const long = Buffer.alloc(70_000, 0x61)
  const decoder = new FrameDecoder()
  const first = unmask(encodeFrame(0x1, Buffer.from('hel')))
  first[0] &= 0x7f // not final
  const rest = unmask(encodeFrame(0x0, Buffer.from('lo')))
  const all = Buffer.concat([first, rest, unmask(encodeFrame(0x2, long)), unmask(encodeFrame(0x9, Buffer.from('p')))])
  const messages = []
  for (let i = 0; i < all.length; i += 1000) messages.push(...decoder.push(all.subarray(i, i + 1000)))
  assert.deepEqual(messages.map((m) => m.opcode), [0x1, 0x2, 0x9])
  assert.equal(messages[0].payload.toString(), 'hello')
  assert.equal(messages[1].payload.length, 70_000)
})

test('data handshakes match the protocol', () => {
  const ticket = Buffer.alloc(16, 7).toString('base64url')
  const hello = dataHello(ticket)
  assert.equal(hello[0], 0x01)
  assert.equal(hello.length, 17)
  const token = Buffer.alloc(16, 9)
  const resume = dataResume(token, 1234n)
  assert.equal(resume[0], 0x02)
  assert.equal(resume.readBigUInt64LE(17), 1234n)
  const welcome = Buffer.alloc(32)
  welcome[0] = 0x81
  token.copy(welcome, 1)
  welcome.writeUInt32LE(60_000, 20)
  welcome.writeBigUInt64LE(99n, 24)
  const parsed: any = parseDataHandshake(welcome)
  assert.equal(parsed.kind, 'welcome')
  assert.equal(String(parsed.nonce), '99')
  assert.equal(parsed.keepMs, 60_000)
  assert.equal(parseDataHandshake(Buffer.from([0x82, 3])).kind, 'reject')
  assert.equal(defaultSocketPath({ REX_SERVER: 'unix:///tmp/r.sock' }, 'darwin', '/h'), '/tmp/r.sock')
  assert.equal(defaultSocketPath({}, 'darwin', '/h'), '/h/Library/Application Support/rex/server.sock')
})

test('run payloads and names', () => {
  const token = encodeRunPayload({ command: "claude --resume 'x y'", agent: 'claude', shell: '/bin/zsh' })
  assert.match(token, /^[A-Za-z0-9_-]+$/)
  assert.deepEqual(decodeRunPayload(token), { command: "claude --resume 'x y'", agent: 'claude', shell: '/bin/zsh' })
  assert.equal(decodeRunPayload('not-json'), null)
  assert.equal(cleanLabel('a\nb\tc'), 'a b c')
  assert.equal(cleanLabel('x'.repeat(200)).length, 128)
  assert.equal(sessionLabel({ ORCA_WORKTREE_PATH: '/w/feature-x' }, '/elsewhere'), 'Orca · feature-x')
  assert.equal(tmuxSessionName('pane-1'), tmuxSessionName('pane-1'))
  assert.match(tmuxSessionName('pane-1'), /^orca-[0-9a-f]{10}$/)
  const registry = new PaneRegistry(tmp('registry'))
  registry.set('pane', { sessionId: 's', blockId: 'b' })
  assert.equal(registry.get('pane')?.blockId, 'b')
  registry.delete('pane')
  assert.equal(registry.get('pane'), null)
})

test('the shell launcher bridges only interactive shells, and falls back when asked', () => {
  const home = tmp('launcher')
  const log = path.join(home, 'log')
  // A stand-in "node" that records it was asked to bridge and says "fall back".
  const fakeNode = path.join(home, 'node')
  fs.writeFileSync(fakeNode, `#!/bin/sh\necho "bridge $*" >> '${log}'\nexit 75\n`, { mode: 0o755 })
  const fakeShell = path.join(home, 'zsh')
  fs.writeFileSync(fakeShell, `#!/bin/sh\necho "shell $*" >> '${log}'\n`, { mode: 0o755 })
  const launcher = path.join(home, 'launcher')
  fs.writeFileSync(launcher, shellLauncher({ home, node: fakeNode, shell: fakeShell, name: 'zsh' }), { mode: 0o755 })
  fs.writeFileSync(path.join(home, 'config.sh'), "TB_BACKEND='rex'\nTB_SCOPE='all'\n")
  // `script` gives the launcher a terminal, as Orca does.
  const runWith = (env: Record<string, string>, ...args: string[]) => {
    fs.rmSync(log, { force: true })
    spawnSync('/usr/bin/script', ['-q', '/dev/null', launcher, ...args], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', ...env } })
    return fs.readFileSync(log, 'utf8').trim().split('\n')
  }
  const run = (...args: string[]) => runWith({}, ...args)
  assert.deepEqual(run('-l'), [`bridge ${home}/runtime/tb.mjs shell ${fakeShell} -l`, 'shell -l'])
  assert.deepEqual(run('--rcfile', '/x/rc'), [`bridge ${home}/runtime/tb.mjs shell ${fakeShell} --rcfile /x/rc`, 'shell --rcfile /x/rc'])
  assert.deepEqual(run('-c', 'echo hi'), ['shell -c echo hi'])
  assert.deepEqual(run('script.sh'), ['shell script.sh'])
  fs.writeFileSync(path.join(home, 'config.sh'), "TB_BACKEND='rex'\nTB_SCOPE='agents'\n")
  assert.deepEqual(run('-l'), ['shell -l'])
  // An agent's pane, new or resumed, goes to the backend with the agents scope too.
  assert.deepEqual(runWith({ ORCA_AGENT_LAUNCH_TOKEN: 'token' }, '-l'), [`bridge ${home}/runtime/tb.mjs shell ${fakeShell} -l`, 'shell -l'])
  assert.ok(fs.existsSync(path.join(home, 'launcher-used')))
})

test('installing the runtime writes launchers, config and the runtime files', () => {
  const home = tmp('install')
  const sourceDir = path.join(path.dirname(path.dirname(new URL(import.meta.url).pathname)), 'runtime')
  const config = { backend: 'rex' as const, scope: 'all' as const, onClose: 'close' as const, version: '0.1.0', shells: { zsh: '/bin/zsh' } }
  const first = installRuntime({ sourceDir, home, node: '/usr/bin/true', config })
  assert.ok(first.changed.includes('runtime/tb.mjs'))
  assert.ok(first.changed.includes('bin/zsh'))
  assert.equal(fs.statSync(first.launchers.zsh).mode & 0o777, 0o755)
  assert.equal(fs.readFileSync(path.join(home, 'config.sh'), 'utf8').includes("TB_SCOPE='all'"), true)
  const second = installRuntime({ sourceDir, home, node: '/usr/bin/true', config })
  assert.deepEqual(second.changed, [])
  assert.deepEqual(realShells('/bin/zsh', (f: string) => f === '/bin/zsh' || f === '/bin/bash'), { zsh: '/bin/zsh', bash: '/bin/bash' })
})

test('the server socket comes from what rex server status reports', () => {
  const status = {
    endpoint: 'unix:///run/user/1000/rex/server.sock',
    rex_version: '1.2.0',
    api_revision: 33,
    listeners: [
      { endpoint: 'http://127.0.0.1:7000', transport: 'tcp', addresses: ['127.0.0.1:7000'] },
      { endpoint: 'unix:///run/user/1000/rex/server.sock', transport: 'unix', primary: true, addresses: ['/run/user/1000/rex/server.sock'] }
    ]
  }
  assert.deepEqual(parseServerInfo(status), { socketPath: '/run/user/1000/rex/server.sock', version: '1.2.0', apiRevision: 33, started: false })
  assert.equal(parseServerInfo({ endpoint: 'unix:///Users/a/Library/Application%20Support/rex/server.sock' }).socketPath, '/Users/a/Library/Application Support/rex/server.sock')
  assert.equal(parseServerInfo({}).socketPath, null)
})
