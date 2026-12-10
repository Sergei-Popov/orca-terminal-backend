// Shows a terminal that runs in a Rex server inside the terminal this process runs in (an Orca
// pane), as `tmux attach` would: program output streams in, keys stream out, the size follows
// the pane. The Rex terminal keeps running in the Rex server, where Rex for Mac and iPhone can
// open it too.
import { StringDecoder } from 'node:string_decoder'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  RexError,
  connectControl,
  dataHello,
  dataResume,
  defaultSocketPath,
  openDataStream,
  rexServerInfo,
  socketExists,
  socketPathFromAddress
} from './rex.mjs'
import { TerminalStreamParser } from './stream.mjs'
import { ReplyFilter } from './replies.mjs'
import { BOOT_SCRIPT, carriedEnv, makeGate, openGate, writeEnvFile } from './env.mjs'
import { PaneRegistry, cleanLabel, sessionLabel, windowLabel } from './naming.mjs'

/** Exit status that tells the launcher to start the plain program instead. */
export const FALLBACK = 75

const TERMINAL_FLAVOR = 'com.superlogical.terminal.shell'
const WRITE_CHUNK = 256 * 1024
const CLIENT_NAME = 'orca-terminal-backend'

let debugFile = ''

/** Logs to `file` too when ORCA_TB_DEBUG isn't set (the runtime's debug.log, when it exists). */
export function setDebugFile(/** @type {string} */ file) {
  debugFile = file
}

/** Appends a line to the file ORCA_TB_DEBUG names, or the debug file, for troubleshooting. */
export function debug(/** @type {string} */ line) {
  const file = process.env.ORCA_TB_DEBUG || debugFile
  if (!file) return
  try {
    fs.appendFileSync(file, `${new Date().toISOString()} ${process.pid} ${line}\n`)
  } catch {}
}

/** @param {string} text */
const note = (text) => process.stderr.write(`\r\x1b[2m[terminal backend] ${text}\x1b[0m\r\n`)

/**
 * Finds the Rex server's socket, starting the server when none is running. REX_SERVER wins, then
 * the socket the plugin last saw, then the platform's default; failing those, `rex server start`
 * says where the server it started (or found) listens.
 * @param {{ rexPath?: string, socketPath?: string }} config
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<string | null>}
 */
export async function resolveServer(config, env) {
  const fromEnv = socketPathFromAddress(env.REX_SERVER ?? '')
  const candidates = fromEnv ? [fromEnv] : [config.socketPath, defaultSocketPath(env)]
  for (const candidate of candidates) if (candidate && socketExists(candidate)) return candidate
  if (!config.rexPath || !fs.existsSync(config.rexPath)) return null
  const info = await rexServerInfo(config.rexPath, { start: true, env })
  const socketPath = fromEnv ?? info?.socketPath
  if (!socketPath) return null
  for (let i = 0; i < 50; i++) {
    if (socketExists(socketPath)) return socketPath
    await new Promise((r) => setTimeout(r, 100))
  }
  return null
}

/**
 * @typedef {object} RexBridgeOptions
 * @property {'shell' | 'run'} mode shell: a pane's shell; run: an agent launch
 * @property {string[]} program argv started in the Rex terminal
 * @property {string} [agent] the agent's name, for the Rex tab
 * @property {{ rexPath?: string, socketPath?: string, onClose?: 'close' | 'keep', version?: string }} config
 * @property {string} stateDir private directory for env files and the pane registry
 * @property {NodeJS.ProcessEnv} env
 * @property {string} cwd
 */

/**
 * Runs the bridge until the Rex terminal ends or the pane closes, and resolves with the exit
 * status to leave with. Resolves FALLBACK, having touched nothing, when Rex can't be used.
 * @param {RexBridgeOptions} options
 */
export async function runRexBridge(options) {
  const { config, env } = options
  /** @type {string | null} */
  let socketPath = null
  try {
    socketPath = await resolveServer(config, env)
  } catch {}
  if (!socketPath) {
    note('Rex is not running and could not be started; using the regular terminal.')
    return FALLBACK
  }
  const bridge = new RexBridge(options, socketPath)
  try {
    await bridge.open()
  } catch (error) {
    bridge.cleanupEnvFile()
    note(`could not open a Rex terminal (${error instanceof Error ? error.message : String(error)}); using the regular terminal.`)
    bridge.control?.close()
    return FALLBACK
  }
  return bridge.run()
}

class RexBridge {
  /** @param {RexBridgeOptions} options @param {string} socketPath */
  constructor(options, socketPath) {
    this.options = options
    this.socketPath = socketPath
    /** @type {import('./rex.mjs').RexControl | null} */
    this.control = null
    this.sessionId = ''
    this.blockId = ''
    this.reattached = false
    /** @type {string | null} */
    this.envFile = null
    /** @type {string | null} the FIFO a new terminal's boot script waits on */
    this.gate = null
    this.registry = new PaneRegistry(path.join(options.stateDir, 'panes'))
    this.paneKey = options.mode === 'shell' ? options.env.ORCA_PANE_KEY || '' : ''
    /** @type {import('./rex.mjs').DataStream | null} */
    this.stream = null
    /** @type {TerminalStreamParser | null} */
    this.parser = null
    this.received = 0n
    this.filter = new ReplyFilter()
    /** @type {string | null} */
    this.owner = null
    /** @type {number | null} */
    this.exitCode = null
    this.finished = false
    /** @type {(code: number) => void} */
    this.resolveRun = () => {}
    /** @type {Buffer[] | null} output held while the screen is redrawn */
    this.held = null
    this.writing = false
    this.inputQueue = ''
    this.lastReclaim = 0
    this.reconnecting = false
    /** @type {import('./rex.mjs').DataStream | null} a stream opened but not started yet */
    this.pendingStart = null
    /** @type {NodeJS.Timeout | undefined} */
    this.resizeTimer = undefined
    /** @type {(() => void) | null} */
    this.onBlockClosed = null
  }

  get size() {
    const out = process.stdout
    return { columns: out.columns || 80, rows: out.rows || 24 }
  }

  async connect() {
    this.control = await connectControl({
      socketPath: this.socketPath,
      name: CLIENT_NAME,
      version: this.options.config.version ?? '0.0.0',
      label: 'Orca'
    })
    this.control.on('event', (event) => this.onEvent(event))
    this.control.on('close', () => this.onControlLost())
  }

  async open() {
    await this.connect()
    const control = /** @type {import('./rex.mjs').RexControl} */ (this.control)
    if (this.paneKey && (await this.tryReattach())) {
      this.reattached = true
    } else {
      await this.create()
    }
    const owned = await control.call('session.own_block', {
      session_id: this.sessionId,
      block_ids: [this.blockId],
      mode: 'take'
    })
    this.owner = owned?.blocks?.[0]?.owner ?? control.clientId
    if (this.reattached) await this.resize()
    await this.openStream(false)
  }

  /** Reattaches to the Rex terminal this Orca pane showed before, if it is still there and free. */
  async tryReattach() {
    const control = /** @type {import('./rex.mjs').RexControl} */ (this.control)
    const known = this.registry.get(this.paneKey)
    if (!known) return false
    try {
      await control.call('session.attach', { session_id: known.sessionId })
      const { blocks = [] } = await control.call('session.list_blocks', { session_id: known.sessionId })
      const block = blocks.find((/** @type {any} */ b) => b.block_id === known.blockId)
      if (!block) throw new RexError('not_found', 'gone')
      if (block.owner && block.owner !== control.clientId) {
        // Another bridge still shows it (a second Orca pane on the same key): don't steal it.
        const { clients = [] } = await control.call('client.list', {})
        const owner = clients.find((/** @type {any} */ c) => (c.client_id ?? c.id) === block.owner)
        if (owner && owner.name === CLIENT_NAME && (owner.connection_state ?? 'connected') === 'connected') {
          await control.call('session.detach', { session_id: known.sessionId }).catch(() => {})
          return false
        }
      }
      this.sessionId = known.sessionId
      this.blockId = known.blockId
      return true
    } catch {
      this.registry.delete(this.paneKey)
      return false
    }
  }

  async create() {
    const control = /** @type {import('./rex.mjs').RexControl} */ (this.control)
    const { env, cwd, mode, program, agent } = this.options
    const label = sessionLabel(env, cwd)
    const realShell = mode === 'shell' ? program[0] : undefined
    this.envFile = writeEnvFile(path.join(this.options.stateDir, 'env'), carriedEnv(env, realShell ? { SHELL: realShell } : {}))
    this.gate = makeGate(path.join(this.options.stateDir, 'env'))
    const layout = {
      block: {
        flavor: TERMINAL_FLAVOR,
        label: cleanLabel(`Orca: ${windowLabel({ agent, shell: realShell })}`),
        options: {
          shell: 'none',
          // Not through login(1): it hides the program's exit status. A login shell still gets -l.
          login: false,
          command: ['/bin/sh', '-c', BOOT_SCRIPT, 'sh', this.envFile, this.gate, ...program],
          cwd,
          size: this.size
        }
      }
    }
    const windowLabelText = windowLabel({ agent, shell: realShell })
    this.sessionId = await this.findOrCreateSession(label)
    let created
    try {
      created = await control.call('session.new_window', {
        session_id: this.sessionId,
        window_label: windowLabelText,
        layout,
        focus: true
      })
    } catch (error) {
      if (!(error instanceof RexError) || (error.code !== 'session_not_found' && error.code !== 'conflict')) throw error
      // The session went away between the lookup and the window: start a fresh one.
      this.sessionId = await this.findOrCreateSession(label, true)
      created = await control.call('session.new_window', {
        session_id: this.sessionId,
        window_label: windowLabelText,
        layout,
        focus: true
      })
    }
    this.blockId = created.block_ids?.[0]
    if (!this.blockId) throw new RexError('internal', 'Rex created no terminal')
    if (this.paneKey) this.registry.set(this.paneKey, { sessionId: this.sessionId, blockId: this.blockId })
  }

  /**
   * The session labelled `label`, attached; created when there is none.
   * @param {string} label
   * @param {boolean} [fresh] skip the lookup and the idempotency key
   * @returns {Promise<string>}
   */
  async findOrCreateSession(label, fresh = false) {
    const control = /** @type {import('./rex.mjs').RexControl} */ (this.control)
    if (!fresh) {
      const { sessions = [] } = await control.call('session.list', {})
      const found = sessions.find((/** @type {any} */ s) => s.label === label)
      if (found) {
        await control.call('session.attach', { session_id: found.session_id })
        return found.session_id
      }
    }
    // Panes of one workspace often start together: the key makes their creates one session.
    const key = fresh ? undefined : `orca-tb:${crypto.createHash('sha256').update(label).digest('hex').slice(0, 40)}`
    const made = await control.call('session.create', key ? { label, idempotency_key: key } : { label })
    try {
      await control.call('session.attach', { session_id: made.session_id })
    } catch (error) {
      if (!fresh && error instanceof RexError && error.code === 'session_not_found') return this.findOrCreateSession(label, true)
      throw error
    }
    return made.session_id
  }

  /** @param {boolean} resume */
  async openStream(resume) {
    const control = /** @type {import('./rex.mjs').RexControl} */ (this.control)
    if (resume && this.stream) {
      const stream = await openDataStream({
        socketPath: this.socketPath,
        resume: dataResume(this.stream.welcome.token, this.received)
      })
      this.stream = stream
      stream.start((chunk) => this.onStreamData(chunk), (code, reason) => this.onStreamClosed(code, reason))
      return
    }
    const { ticket } = await control.call('data.connect', {
      session_id: this.sessionId,
      block_id: this.blockId,
      data_ref_id: 'terminal',
      subprotocol: 'rex.data.terminal.v1'
    })
    const stream = await openDataStream({ socketPath: this.socketPath, hello: dataHello(ticket) })
    this.stream = stream
    this.received = 0n
    this.parser = new TerminalStreamParser(stream.welcome.nonce)
    this.pendingStart = stream
  }

  /** @returns {Promise<number>} */
  run() {
    return new Promise((resolve) => {
      this.resolveRun = resolve
      const stdin = process.stdin
      if (stdin.isTTY) stdin.setRawMode(true)
      const decoder = new StringDecoder('utf8')
      stdin.on('data', (chunk) => this.onInput(decoder.write(chunk)))
      stdin.on('end', () => this.finish(this.exitCode ?? 0, 'hangup'))
      stdin.resume()
      process.stdout.on('resize', () => this.scheduleResize())
      process.on('SIGWINCH', () => this.scheduleResize())
      for (const signal of /** @type {const} */ (['SIGHUP', 'SIGTERM'])) {
        process.on(signal, () => this.finish(signal === 'SIGHUP' ? 129 : 143, 'hangup'))
      }
      // A pane's Ctrl-C reaches the program as a key, not as a signal to the bridge.
      process.on('SIGINT', () => {})
      const stream = this.pendingStart ?? this.stream
      this.pendingStart = null
      stream?.start((chunk) => this.onStreamData(chunk), (code, reason) => this.onStreamClosed(code, reason))
    })
  }

  /** @param {Buffer} chunk */
  onStreamData(chunk) {
    this.received += BigInt(chunk.length)
    const parser = /** @type {TerminalStreamParser} */ (this.parser)
    const { output, messages, snapshotEnded } = parser.push(chunk)
    if (snapshotEnded) this.onSnapshotEnded()
    for (const message of messages) this.onMessage(message)
    for (const piece of output) this.emitOutput(piece)
  }

  onSnapshotEnded() {
    if (this.reattached) {
      // Draw the screen as it is, then keep streaming from here.
      this.held = []
      this.redraw().finally(() => {
        this.held = null
      })
    } else if (this.gate) {
      // The new terminal's first process waits for this before it starts the program.
      const gate = this.gate
      this.gate = null
      void openGate(gate)
    }
  }

  async redraw() {
    const control = this.control
    if (!control) return
    try {
      const result = await control.call('com.superlogical.terminal.format', {
        session_id: this.sessionId,
        block_id: this.blockId,
        args: {
          format: 'vt',
          extra_cursor: true,
          extra_modes: true,
          extra_keyboard: true,
          extra_kitty_keyboard: true,
          extra_scrolling_region: true,
          extra_style: true,
          extra_charsets: true,
          extra_tabstops: true,
          extra_pwd: true,
          extra_hyperlink: true,
          max_bytes: 900 * 1024
        }
      })
      const content = typeof result?.content === 'string' ? result.content : ''
      process.stdout.write('\x1b[0m\x1b[H\x1b[2J\x1b[3J' + content)
    } catch {
      // Without a redraw the screen fills in as the program writes.
    }
  }

  /** @param {Buffer} piece */
  emitOutput(piece) {
    if (this.held) {
      // Output from before the redraw is already part of it.
      return
    }
    this.filter.noteOutput(piece)
    if (!process.stdout.write(piece)) {
      this.stream?.ws.pause()
      process.stdout.once('drain', () => this.stream?.ws.resume())
    }
  }

  /** @param {any} message */
  onMessage(message) {
    debug(`message ${JSON.stringify(message)}`)
    if (message?.type === 'child_exited') {
      this.exitCode = typeof message.exit_code === 'number' && message.exit_code >= 0 ? message.exit_code & 0xff : 1
      // No program output follows; give the pane a moment to draw the last of it.
      setTimeout(() => this.finish(this.exitCode ?? 0, 'exited'), 50)
    }
  }

  /** @param {any} event */
  onEvent(event) {
    debug(`event ${JSON.stringify(event).slice(0, 300)}`)
    if (event?.type === 'block_owner_changed' && event.payload?.block_id === this.blockId) {
      this.owner = event.payload.owner ?? null
    } else if (event?.type === 'block_closed' && event.payload?.block_id === this.blockId) {
      this.onBlockClosed?.()
      setTimeout(() => this.finish(this.exitCode ?? 0, 'closed'), 100)
    } else if (event?.type === 'session_destroyed' && event.sessionId === this.sessionId) {
      setTimeout(() => this.finish(this.exitCode ?? 0, 'closed'), 100)
    }
  }

  /** @param {string} text */
  onInput(text) {
    if (!text) return
    const pass = this.filter.filterInput(text)
    if (!pass) return
    this.reclaimIfNeeded()
    void this.write(pass)
  }

  /** A person typing here takes the terminal back from Rex.app: its size follows this pane. */
  reclaimIfNeeded() {
    const control = this.control
    if (!control || !this.owner || this.owner === control.clientId) return
    const now = Date.now()
    if (now - this.lastReclaim < 1000) return
    this.lastReclaim = now
    control
      .call('session.own_block', { session_id: this.sessionId, block_ids: [this.blockId], mode: 'take' })
      .then((result) => {
        this.owner = result?.blocks?.[0]?.owner ?? control.clientId
        return this.resize()
      })
      .catch(() => {})
  }

  /**
   * Types text into the Rex terminal, in order: one write at a time, as the API asks.
   * @param {string} text
   */
  async write(text) {
    this.inputQueue += text
    if (this.writing) return
    this.writing = true
    try {
      while (this.inputQueue && this.control && !this.control.closed) {
        let take = this.inputQueue
        if (take.length > WRITE_CHUNK) {
          take = take.slice(0, WRITE_CHUNK)
          // Don't split a surrogate pair.
          const last = take.charCodeAt(take.length - 1)
          if (last >= 0xd800 && last <= 0xdbff) take = take.slice(0, -1)
        }
        this.inputQueue = this.inputQueue.slice(take.length)
        await this.control
          .call('com.superlogical.terminal.write', {
            session_id: this.sessionId,
            block_id: this.blockId,
            args: { data: take }
          })
          .catch(() => {})
      }
    } finally {
      this.writing = false
    }
  }

  scheduleResize() {
    clearTimeout(this.resizeTimer)
    this.resizeTimer = setTimeout(() => void this.resize(), 40)
  }

  async resize() {
    const control = this.control
    if (!control || control.closed) return
    await control
      .call('com.superlogical.terminal.resize', {
        session_id: this.sessionId,
        block_id: this.blockId,
        args: this.size
      })
      .catch(() => {})
  }

  /** @param {number} code @param {string} reason */
  onStreamClosed(code, reason) {
    debug(`stream closed ${code} ${reason}`)
    if (this.finished) return
    if (code === 4000 || code === 1000) {
      this.finish(this.exitCode ?? 0, 'closed')
      return
    }
    void this.recover(`stream closed: ${code} ${reason}`)
  }

  onControlLost() {
    if (this.finished) return
    void this.recover('control connection lost')
  }

  /**
   * Gets the stream back after a dropped connection: resume it where it stopped, or, after a
   * Rex server restart, reattach to the same terminal and redraw it.
   * @param {string} why
   */
  async recover(why) {
    if (this.reconnecting || this.finished) return
    this.reconnecting = true
    const deadline = Date.now() + 60_000
    try {
      while (!this.finished && Date.now() < deadline) {
        try {
          if (!this.control || this.control.closed) await this.connectWith(this.control?.reconnectToken ?? undefined)
          const control = /** @type {import('./rex.mjs').RexControl} */ (this.control)
          await control.call('session.attach', { session_id: this.sessionId })
          try {
            await this.openStream(true)
          } catch {
            // A new server can't resume the old stream: start a new one and redraw.
            await control.call('session.own_block', { session_id: this.sessionId, block_ids: [this.blockId], mode: 'take' })
            await this.openStream(false)
            this.reattached = true
            const stream = /** @type {import('./rex.mjs').DataStream} */ (this.pendingStart)
            this.pendingStart = null
            stream.start((chunk) => this.onStreamData(chunk), (code, reason) => this.onStreamClosed(code, reason))
            await this.resize()
          }
          return
        } catch (error) {
          if (error instanceof RexError && (error.code === 'session_not_found' || error.code === 'not_found')) {
            this.finish(1, 'lost')
            return
          }
          await new Promise((r) => setTimeout(r, 1000))
        }
      }
      if (!this.finished) {
        note(`lost the Rex server (${why}).`)
        this.finish(1, 'lost')
      }
    } finally {
      this.reconnecting = false
    }
  }

  /** @param {string | undefined} reconnectToken */
  async connectWith(reconnectToken) {
    this.control?.removeAllListeners()
    this.control = await connectControl({
      socketPath: this.socketPath,
      name: CLIENT_NAME,
      version: this.options.config.version ?? '0.0.0',
      label: 'Orca',
      reconnectToken
    })
    this.control.on('event', (event) => this.onEvent(event))
    this.control.on('close', () => this.onControlLost())
  }

  cleanupEnvFile() {
    if (this.gate) {
      // Never leave a boot script waiting.
      void openGate(this.gate, 0)
      this.gate = null
    }
    if (!this.envFile) return
    try {
      fs.unlinkSync(this.envFile)
    } catch {}
  }

  /**
   * @param {number} code
   * @param {'exited' | 'closed' | 'hangup' | 'lost'} why
   */
  async finish(code, why) {
    if (this.finished) return
    debug(`finish ${code} ${why}`)
    this.finished = true
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false)
      } catch {}
    }
    process.stdin.pause()
    const control = this.control
    if (why === 'hangup' && control && !control.closed && this.options.config.onClose !== 'keep') {
      // The Orca pane closed: close its Rex terminal too, and the session once it is empty.
      await control.call('block.close', { session_id: this.sessionId, block_id: this.blockId }, { timeoutMs: 2000 }).catch(() => {})
      await this.destroySessionIfEmpty().catch(() => {})
    }
    if (why !== 'hangup' || this.options.config.onClose !== 'keep') {
      if (this.paneKey) this.registry.delete(this.paneKey)
    }
    if (why === 'exited') {
      // The block closes right after its program, except when the program failed: then Rex
      // keeps it open to show the error, which only the Orca pane needs to show.
      const closed = await new Promise((resolve) => {
        this.onBlockClosed = () => resolve(true)
        setTimeout(() => resolve(false), 500)
      })
      if (!closed && control && !control.closed) {
        await control.call('block.close', { session_id: this.sessionId, block_id: this.blockId }, { timeoutMs: 2000 }).catch(() => {})
      }
    }
    if (why === 'exited' || why === 'closed') await this.destroySessionIfEmpty().catch(() => {})
    this.cleanupEnvFile()
    try {
      this.stream?.ws.close(1000)
    } catch {}
    control?.close()
    this.resolveRun(code)
  }

  async destroySessionIfEmpty() {
    const control = this.control
    if (!control || control.closed) return
    const view = await control.call('session.view', { session_id: this.sessionId }, { timeoutMs: 2000 })
    const windows = view?.windows ?? view?.view?.windows ?? []
    if (windows.length === 0) {
      await control.call('session.destroy', { session_id: this.sessionId }, { timeoutMs: 2000 })
    }
  }
}
