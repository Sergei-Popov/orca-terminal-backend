// A small WebSocket client (RFC 6455) over a Unix socket, with no dependencies.
// Rex serves its control and data APIs as WebSockets on the server's Unix socket.
import net from 'node:net'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'

const OP_CONTINUATION = 0x0
const OP_TEXT = 0x1
const OP_BINARY = 0x2
const OP_CLOSE = 0x8
const OP_PING = 0x9
const OP_PONG = 0xa

/**
 * Encodes one client frame. Client frames are always masked.
 * @param {number} opcode
 * @param {Uint8Array} payload
 * @param {Uint8Array} [mask] four bytes; random when left out (tests pass a fixed one)
 * @returns {Buffer}
 */
export function encodeFrame(opcode, payload, mask = crypto.randomBytes(4)) {
  const len = payload.length
  let header
  if (len < 126) {
    header = Buffer.alloc(2)
    header[1] = 0x80 | len
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[1] = 0x80 | 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[1] = 0x80 | 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  header[0] = 0x80 | opcode
  const body = Buffer.alloc(len)
  for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i & 3]
  return Buffer.concat([header, Buffer.from(mask), body])
}

/**
 * Incremental decoder for server frames: push bytes, get whole messages back.
 * Fragmented messages are joined; control frames are reported separately.
 */
export class FrameDecoder {
  constructor() {
    /** @type {Buffer} */
    this.buf = Buffer.alloc(0)
    /** @type {Buffer[]} */
    this.fragments = []
    this.fragmentOpcode = 0
  }

  /**
   * @param {Buffer} chunk
   * @returns {{ opcode: number, payload: Buffer }[]} whole messages and control frames, in order
   */
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    /** @type {{ opcode: number, payload: Buffer }[]} */
    const out = []
    for (;;) {
      const buf = this.buf
      if (buf.length < 2) break
      const fin = (buf[0] & 0x80) !== 0
      const opcode = buf[0] & 0x0f
      const masked = (buf[1] & 0x80) !== 0
      let len = buf[1] & 0x7f
      let offset = 2
      if (len === 126) {
        if (buf.length < 4) break
        len = buf.readUInt16BE(2)
        offset = 4
      } else if (len === 127) {
        if (buf.length < 10) break
        len = Number(buf.readBigUInt64BE(2))
        offset = 10
      }
      let mask = null
      if (masked) {
        if (buf.length < offset + 4) break
        mask = buf.subarray(offset, offset + 4)
        offset += 4
      }
      if (buf.length < offset + len) break
      let payload = Buffer.from(buf.subarray(offset, offset + len))
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      this.buf = buf.subarray(offset + len)
      if (opcode >= 0x8) {
        out.push({ opcode, payload })
        continue
      }
      if (opcode !== OP_CONTINUATION) {
        this.fragmentOpcode = opcode
        this.fragments = []
      }
      this.fragments.push(payload)
      if (fin) {
        const whole = this.fragments.length === 1 ? this.fragments[0] : Buffer.concat(this.fragments)
        out.push({ opcode: this.fragmentOpcode, payload: whole })
        this.fragments = []
      }
    }
    return out
  }
}

/**
 * An open WebSocket. Events: 'text' (string), 'binary' (Buffer), 'close' (code, reason),
 * 'error' (Error). 'close' fires once, also when the socket drops without a close frame
 * (code 1006).
 */
export class WebSocketConnection extends EventEmitter {
  /** @param {net.Socket} socket */
  constructor(socket) {
    super()
    this.socket = socket
    this.decoder = new FrameDecoder()
    this.closed = false
    this.closeSent = false
    socket.on('data', (chunk) => this.receive(chunk))
    socket.on('error', (error) => this.emit('error', error))
    socket.on('close', () => this.finish(1006, 'connection dropped'))
  }

  /** @param {Buffer} chunk */
  receive(chunk) {
    let frames
    try {
      frames = this.decoder.push(chunk)
    } catch (error) {
      this.emit('error', error)
      this.socket.destroy()
      return
    }
    for (const { opcode, payload } of frames) {
      if (opcode === OP_PING) this.send(OP_PONG, payload)
      else if (opcode === OP_PONG) this.emit('pong')
      else if (opcode === OP_CLOSE) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005
        const reason = payload.subarray(2).toString('utf8')
        if (!this.closeSent) this.send(OP_CLOSE, payload.subarray(0, 2))
        this.finish(code, reason)
        this.socket.end()
      } else if (opcode === OP_TEXT) this.emit('text', payload.toString('utf8'))
      else if (opcode === OP_BINARY) this.emit('binary', payload)
    }
  }

  /** @param {number} code @param {string} reason */
  finish(code, reason) {
    if (this.closed) return
    this.closed = true
    this.emit('close', code, reason)
  }

  /** @param {number} opcode @param {Uint8Array} payload */
  send(opcode, payload) {
    if (this.socket.destroyed || this.closeSent) return false
    if (opcode === OP_CLOSE) this.closeSent = true
    return this.socket.write(encodeFrame(opcode, payload))
  }

  /** @param {string} text */
  sendText(text) {
    return this.send(OP_TEXT, Buffer.from(text, 'utf8'))
  }

  /** @param {Uint8Array} bytes */
  sendBinary(bytes) {
    return this.send(OP_BINARY, bytes)
  }

  ping() {
    return this.send(OP_PING, Buffer.alloc(0))
  }

  /** Stops reading until resume(): backpressure for a slow consumer. */
  pause() {
    this.socket.pause()
  }

  resume() {
    this.socket.resume()
  }

  /** @param {number} [code] @param {string} [reason] */
  close(code = 1000, reason = '') {
    if (this.closed) return
    const payload = Buffer.alloc(2 + Buffer.byteLength(reason))
    payload.writeUInt16BE(code, 0)
    payload.write(reason, 2)
    this.send(OP_CLOSE, payload)
    const timer = setTimeout(() => this.socket.destroy(), 500)
    timer.unref?.()
    this.socket.once('close', () => clearTimeout(timer))
  }

  /** Drops the connection without a close frame, as a lost network would. */
  destroy() {
    this.socket.destroy()
  }
}

/**
 * Opens a WebSocket at `path` on the Unix socket `socketPath`.
 * @param {{ socketPath: string, path: string, protocol: string, timeoutMs?: number }} options
 * @returns {Promise<WebSocketConnection>}
 */
export function connectWebSocket({ socketPath, path, protocol, timeoutMs = 5000 }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ path: socketPath })
    const key = crypto.randomBytes(16).toString('base64')
    const expectedAccept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64')
    let head = Buffer.alloc(0)
    let settled = false
    const timer = setTimeout(() => fail(new Error(`timed out opening ${path}`)), timeoutMs)
    /** @param {Error} error */
    const fail = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      reject(error)
    }
    /** @param {Buffer} chunk */
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) {
        if (head.length > 16384) fail(new Error('oversized upgrade response'))
        return
      }
      const lines = head.subarray(0, end).toString('latin1').split('\r\n')
      const rest = head.subarray(end + 4)
      if (!/^HTTP\/1\.1 101\b/.test(lines[0] ?? '')) {
        const status = (lines[0] ?? '').replace(/^HTTP\/1\.1\s*/, '')
        fail(Object.assign(new Error(`the server refused ${path}: ${status}`), { status }))
        return
      }
      const headers = new Map(
        lines.slice(1).map((line) => {
          const i = line.indexOf(':')
          return [line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]
        })
      )
      if (headers.get('sec-websocket-accept') !== expectedAccept) {
        fail(new Error('bad Sec-WebSocket-Accept from the server'))
        return
      }
      settled = true
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', fail)
      const ws = new WebSocketConnection(socket)
      resolve(ws)
      if (rest.length) ws.receive(rest)
    }
    socket.on('data', onData)
    socket.on('error', fail)
    socket.on('connect', () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n` +
          `Sec-WebSocket-Protocol: ${protocol}\r\n\r\n`
      )
    })
  })
}
