// A client for a Rex server's control API (WebSocket `rex.control.v1`) and its data streams
// (`rex.data.terminal.v1`). The server documents both at GET /llms.txt on its own socket.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { execFile } from 'node:child_process'
import { connectWebSocket } from './ws.mjs'

/** The control API revision this client is written against. */
export const API_REVISION = 31

/** An error the Rex server returned, with its machine-readable `code`. */
export class RexError extends Error {
  /** @param {string} code @param {string} message @param {number} [status] */
  constructor(code, message, status) {
    super(message)
    this.name = 'RexError'
    this.code = code
    this.status = status ?? 0
  }
}

/** Where a local Rex server listens unless REX_SERVER names a unix:// address. */
export function defaultSocketPath(env = process.env, platform = process.platform, home = os.homedir()) {
  const fromEnv = socketPathFromAddress(env.REX_SERVER ?? '')
  if (fromEnv) return fromEnv
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'rex', 'server.sock')
  const runtime = env.XDG_RUNTIME_DIR
  return runtime ? path.join(runtime, 'rex', 'server.sock') : path.join(home, '.local', 'state', 'rex', 'server.sock')
}

/**
 * The socket path in a `unix://` server address, or null for any other kind of address.
 * @param {string} address
 */
export function socketPathFromAddress(address) {
  if (!address.startsWith('unix://')) return null
  try {
    return decodeURIComponent(new URL(address).pathname) || null
  } catch {
    return null
  }
}

/**
 * One control connection. Emits 'event' with `{ type, payload, sessionId? }` (session events are
 * unwrapped, `sessionId` set) and 'close' with `(code, reason)`.
 */
export class RexControl extends EventEmitter {
  /** @param {import('./ws.mjs').WebSocketConnection} ws @param {any} welcome */
  constructor(ws, welcome) {
    super()
    this.ws = ws
    this.welcome = welcome
    this.clientId = welcome?.client?.id ?? null
    this.reconnectToken = welcome?.client?.reconnect_token ?? null
    this.maxMessageBytes = welcome?.limits?.max_message_bytes ?? 65536
    this.nextId = 1
    /** @type {Map<string, { resolve: (v: any) => void, reject: (e: Error) => void, timer: NodeJS.Timeout | undefined }>} */
    this.pending = new Map()
    this.closed = false
    ws.on('text', (text) => this.receive(text))
    ws.on('error', () => {})
    ws.on('close', (code, reason) => {
      this.closed = true
      clearInterval(this.keepalive)
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer)
        reject(new RexError('disconnected', `the Rex server closed the connection (${code} ${reason})`.trim()))
      }
      this.pending.clear()
      this.emit('close', code, reason)
    })
    // The server pings every 120 s; ping it back so a vanished server is noticed too.
    this.keepalive = setInterval(() => ws.ping(), 60_000)
    this.keepalive.unref?.()
  }

  /** @param {string} text */
  receive(text) {
    let message
    try {
      message = JSON.parse(text)
    } catch {
      return
    }
    if (message?.type === 'response') {
      const entry = this.pending.get(String(message.id))
      if (!entry) return
      this.pending.delete(String(message.id))
      clearTimeout(entry.timer)
      if (message.error) {
        const { code = 'internal', message: why = 'request failed', status } = message.error
        entry.reject(new RexError(code, why, status))
      } else entry.resolve(message.payload ?? {})
    } else if (message?.type === 'event') {
      const event = message.payload ?? {}
      if (event.type === 'session_event' && event.payload?.event) {
        this.emit('event', { ...event.payload.event, sessionId: event.payload.session_id })
      } else this.emit('event', event)
    }
  }

  /**
   * Calls a method and resolves with its result, or rejects with a RexError.
   * @param {string} method
   * @param {object} [payload]
   * @param {{ timeoutMs?: number }} [options] 0 waits forever
   * @returns {Promise<any>}
   */
  call(method, payload, { timeoutMs = 15_000 } = {}) {
    if (this.closed) return Promise.reject(new RexError('disconnected', 'not connected to the Rex server'))
    const id = String(this.nextId++)
    const text = JSON.stringify(payload === undefined ? { type: 'request', id, method } : { type: 'request', id, method, payload })
    if (Buffer.byteLength(text) > this.maxMessageBytes) {
      return Promise.reject(new RexError('too_large', `${method} request is larger than the server accepts`))
    }
    return new Promise((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
            this.pending.delete(id)
            reject(new RexError('timeout', `${method} got no answer from the Rex server`))
          }, timeoutMs)
        : undefined
      timer?.unref?.()
      this.pending.set(id, { resolve, reject, timer })
      this.ws.sendText(text)
    })
  }

  /** Ends this client at once (a close frame), as Rex's own clients do on quit. */
  close() {
    this.ws.close(1000)
  }
}

/**
 * Opens a control connection and completes the hello/welcome handshake.
 * @param {{ socketPath: string, name?: string, version?: string, label?: string, kind?: string, reconnectToken?: string, timeoutMs?: number }} options
 * @returns {Promise<RexControl>}
 */
export async function connectControl({
  socketPath,
  name = 'orca-terminal-backend',
  version = '0.0.0',
  label,
  kind = 'other',
  reconnectToken,
  timeoutMs = 5000
}) {
  const ws = await connectWebSocket({ socketPath, path: '/api/control', protocol: 'rex.control.v1', timeoutMs })
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.destroy()
      reject(new RexError('timeout', 'the Rex server sent no welcome'))
    }, timeoutMs)
    ws.once('text', (text) => {
      clearTimeout(timer)
      try {
        const message = JSON.parse(text)
        if (message?.type !== 'welcome' || message?.protocol !== 'rex.control.v1') throw new Error('unexpected first message')
        resolve(message)
      } catch (error) {
        ws.destroy()
        reject(error)
      }
    })
    ws.once('close', (code, reason) => {
      clearTimeout(timer)
      reject(new RexError('refused', `the Rex server closed the connection: ${code} ${reason}`.trim()))
    })
    /** @type {Record<string, unknown>} */
    const client = { kind, platform: process.platform === 'darwin' ? 'macos' : process.platform, name, version }
    if (label) client.label = label
    /** @type {Record<string, unknown>} */
    // api_min_revision: an older server refuses the connection (1008) instead of answering in
    // shapes this client doesn't read, and the bridge falls back to the regular terminal.
    const hello = { type: 'hello', api_revision: API_REVISION, api_min_revision: API_REVISION, client }
    if (reconnectToken) hello.reconnect_token = reconnectToken
    ws.sendText(JSON.stringify(hello))
  })
  return new RexControl(ws, welcome)
}

/** Handshake message types of a data connection. */
const DATA_HELLO = 0x01
const DATA_RESUME = 0x02
const DATA_WELCOME = 0x81
const DATA_REJECT = 0x82

/** Why the server refused a data handshake, by REJECT reason byte. */
export const DATA_REJECT_REASONS = {
  1: 'unknown, expired or used ticket',
  2: 'this client already streams that block',
  3: 'the stream is not available',
  4: 'too many streams',
  5: 'malformed or late handshake',
  6: 'the server failed',
  7: 'wrong subprotocol'
}

/**
 * Builds a HELLO (17 bytes) from a base64url ticket.
 * @param {string} ticket
 */
export function dataHello(ticket) {
  const bytes = Buffer.from(ticket, 'base64url')
  if (bytes.length !== 16) throw new RexError('bad_request', 'a data ticket must be 16 bytes')
  return Buffer.concat([Buffer.from([DATA_HELLO]), bytes])
}

/**
 * Builds a RESUME (25 bytes).
 * @param {Buffer} token 16 bytes from the latest WELCOME
 * @param {bigint} received stream bytes used so far
 */
export function dataResume(token, received) {
  const out = Buffer.alloc(25)
  out[0] = DATA_RESUME
  token.copy(out, 1, 0, 16)
  out.writeBigUInt64LE(received, 17)
  return out
}

/**
 * Parses a handshake answer: a WELCOME or a REJECT.
 * @param {Buffer} message
 * @returns {{ kind: 'welcome', token: Buffer, keepMs: number, nonce: bigint } | { kind: 'reject', reason: number }}
 */
export function parseDataHandshake(message) {
  if (message[0] === DATA_WELCOME && message.length >= 32) {
    return {
      kind: 'welcome',
      token: Buffer.from(message.subarray(1, 17)),
      keepMs: message.readUInt32LE(20),
      nonce: message.readBigUInt64LE(24)
    }
  }
  if (message[0] === DATA_REJECT && message.length >= 2) return { kind: 'reject', reason: message[1] }
  throw new RexError('protocol', 'unexpected data handshake message')
}

/**
 * An open terminal stream. Bytes that arrive before `onData` is set (even in the same read as
 * the WELCOME) are kept and handed over first, so none are lost.
 */
export class DataStream {
  /** @param {import('./ws.mjs').WebSocketConnection} ws @param {{ token: Buffer, keepMs: number, nonce: bigint }} welcome */
  constructor(ws, welcome) {
    this.ws = ws
    this.welcome = welcome
    /** @type {Buffer[]} */
    this.early = []
    /** @type {((chunk: Buffer) => void) | null} */
    this.handler = null
    /** @type {{ code: number, reason: string } | null} */
    this.closedWith = null
    /** @type {((code: number, reason: string) => void) | null} */
    this.closeHandler = null
    ws.on('binary', (chunk) => (this.handler ? this.handler(chunk) : this.early.push(chunk)))
    ws.on('error', () => {})
    ws.on('close', (code, reason) => {
      this.closedWith = { code, reason }
      this.closeHandler?.(code, reason)
    })
  }

  /** @param {(chunk: Buffer) => void} handler @param {(code: number, reason: string) => void} onClose */
  start(handler, onClose) {
    this.handler = handler
    this.closeHandler = onClose
    for (const chunk of this.early.splice(0)) handler(chunk)
    if (this.closedWith) onClose(this.closedWith.code, this.closedWith.reason)
  }
}

/**
 * Opens a data connection with a HELLO (ticket) or a RESUME (token + count) and waits for the
 * WELCOME.
 * @param {{ socketPath: string, hello?: Buffer, resume?: Buffer, timeoutMs?: number }} options
 * @returns {Promise<DataStream>}
 */
export async function openDataStream({ socketPath, hello, resume, timeoutMs = 5000 }) {
  const ws = await connectWebSocket({ socketPath, path: '/api/data', protocol: 'rex.data.terminal.v1', timeoutMs })
  return new Promise((resolve, reject) => {
    let answered = false
    const timer = setTimeout(() => {
      ws.destroy()
      reject(new RexError('timeout', 'the Rex server did not answer the data handshake'))
    }, timeoutMs)
    /** @param {Buffer} message */
    const onHandshake = (message) => {
      answered = true
      clearTimeout(timer)
      ws.off('binary', onHandshake)
      ws.off('close', onEarlyClose)
      try {
        const answer = parseDataHandshake(message)
        if (answer.kind === 'reject') {
          ws.destroy()
          const why = DATA_REJECT_REASONS[/** @type {keyof typeof DATA_REJECT_REASONS} */ (answer.reason)] ?? `reason ${answer.reason}`
          reject(new RexError('rejected', `the Rex server refused the terminal stream: ${why}`, answer.reason))
          return
        }
        // Installed synchronously, before any stream frame of the same read is emitted.
        resolve(new DataStream(ws, answer))
      } catch (error) {
        ws.destroy()
        reject(error)
      }
    }
    /** @param {number} code @param {string} reason */
    const onEarlyClose = (code, reason) => {
      if (answered) return
      clearTimeout(timer)
      reject(new RexError('refused', `the terminal stream closed during its handshake: ${code} ${reason}`.trim()))
    }
    ws.on('binary', onHandshake)
    ws.on('close', onEarlyClose)
    ws.sendBinary(/** @type {Buffer} */ (hello ?? resume))
  })
}

/**
 * True when a Rex server answers on `socketPath`.
 * @param {string} socketPath
 */
export function socketExists(socketPath) {
  try {
    return fs.statSync(socketPath).isSocket()
  } catch {
    return false
  }
}

/**
 * @typedef {{ socketPath: string | null, version?: string, apiRevision?: number, started?: boolean }} RexServerInfo
 */

/**
 * Reads the socket path and version from `rex server status --json` or `rex server start --json`.
 * @param {any} json
 * @returns {RexServerInfo}
 */
export function parseServerInfo(json) {
  /** @type {string | null} */
  let socketPath = null
  const listeners = Array.isArray(json?.listeners) ? json.listeners : []
  const unix = listeners.find((/** @type {any} */ l) => l?.transport === 'unix' && l?.primary) ?? listeners.find((/** @type {any} */ l) => l?.transport === 'unix')
  if (unix && Array.isArray(unix.addresses) && typeof unix.addresses[0] === 'string') socketPath = unix.addresses[0]
  if (!socketPath && typeof json?.endpoint === 'string') socketPath = socketPathFromAddress(json.endpoint)
  return {
    socketPath,
    version: typeof json?.rex_version === 'string' ? json.rex_version : undefined,
    apiRevision: typeof json?.api_revision === 'number' ? json.api_revision : undefined,
    started: json?.started === true
  }
}

/**
 * Asks the rex command where its server listens. With `start`, starts the server when it isn't
 * running (`rex server start`); otherwise only looks (`rex server status`, never starting one).
 * Resolves null when there is no server or rex fails.
 * @param {string} rexPath
 * @param {{ start?: boolean, env?: NodeJS.ProcessEnv, timeoutMs?: number }} [options]
 * @returns {Promise<RexServerInfo | null>}
 */
export function rexServerInfo(rexPath, { start = false, env = process.env, timeoutMs = 8000 } = {}) {
  const args = start ? ['server', 'start', '--json'] : ['server', 'status', '--json', '--autostart=false']
  return new Promise((resolve) => {
    execFile(rexPath, args, { env: { ...env, ELECTRON_RUN_AS_NODE: undefined }, timeout: timeoutMs, maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error) return resolve(null)
      try {
        resolve(parseServerInfo(JSON.parse(String(stdout))))
      } catch {
        resolve(null)
      }
    })
  })
}
