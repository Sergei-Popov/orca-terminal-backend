// Splits a Rex terminal stream (`rex.data.terminal.v1`) into program output and Rex's own
// messages.
//
// The stream starts with a binary snapshot of the terminal (Ghostty's snapshot format), then
// carries the program's output with Rex messages placed where they are safe to apply. Each Rex
// message is `ESC _ rex1;<nonce>;<json> ESC \`, where <nonce> is the WELCOME's channel nonce in
// decimal; one `resize` message comes right after the snapshot. A plain terminal (Orca's) can't
// read the snapshot, so this parser drops everything before the first Rex message and lets the
// caller draw the screen another way (`com.superlogical.terminal.format` as VT).

const ESC = 0x1b
const ST = Buffer.from('\x1b\\')
/** Largest Rex message kept while waiting for its terminator; anything longer is passed on. */
const MAX_MESSAGE_BYTES = 1 << 20

export class TerminalStreamParser {
  /**
   * @param {bigint | string} nonce the WELCOME's channel nonce
   * @param {{ skipSnapshot?: boolean }} [options] false when resuming mid-stream
   */
  constructor(nonce, { skipSnapshot = true } = {}) {
    this.marker = Buffer.from(`\x1b_rex1;${String(nonce)};`, 'latin1')
    this.inSnapshot = skipSnapshot
    /** @type {Buffer} */
    this.carry = Buffer.alloc(0)
    /** Bytes of snapshot dropped so far. */
    this.snapshotBytes = 0
  }

  /**
   * @param {Buffer} chunk
   * @returns {{ output: Buffer[], messages: any[], snapshotEnded: boolean }}
   *   `output` is program output in order; `messages` are Rex messages in order;
   *   `snapshotEnded` is true for the chunk in which the snapshot ended.
   */
  push(chunk) {
    /** @type {Buffer[]} */
    const output = []
    /** @type {any[]} */
    const messages = []
    let snapshotEnded = false
    let data = this.carry.length ? Buffer.concat([this.carry, chunk]) : chunk
    this.carry = Buffer.alloc(0)

    if (this.inSnapshot) {
      const at = data.indexOf(this.marker)
      if (at < 0) {
        // Keep a tail that could be the start of the marker.
        const keep = partialPrefixLength(data, this.marker)
        this.snapshotBytes += data.length - keep
        this.carry = Buffer.from(data.subarray(data.length - keep))
        return { output, messages, snapshotEnded }
      }
      this.snapshotBytes += at
      data = data.subarray(at)
      this.inSnapshot = false
      snapshotEnded = true
    }

    let start = 0
    for (;;) {
      const at = data.indexOf(this.marker, start)
      if (at < 0) {
        const keep = partialPrefixLength(data.subarray(start), this.marker)
        const end = data.length - keep
        if (end > start) output.push(data.subarray(start, end))
        if (keep) this.carry = Buffer.from(data.subarray(end))
        break
      }
      if (at > start) output.push(data.subarray(start, at))
      const bodyStart = at + this.marker.length
      const stop = data.indexOf(ST, bodyStart)
      if (stop < 0) {
        if (data.length - at > MAX_MESSAGE_BYTES) {
          // Not a message of ours after all; let the terminal have it.
          output.push(data.subarray(at))
        } else this.carry = Buffer.from(data.subarray(at))
        break
      }
      const json = data.subarray(bodyStart, stop).toString('utf8')
      try {
        messages.push(JSON.parse(json))
      } catch {
        // A malformed message is skipped, as an unknown one would be.
      }
      start = stop + ST.length
    }
    return { output, messages, snapshotEnded }
  }
}

/**
 * Length of the longest suffix of `data` that is a proper prefix of `marker`.
 * @param {Buffer} data
 * @param {Buffer} marker
 */
export function partialPrefixLength(data, marker) {
  const max = Math.min(data.length, marker.length - 1)
  for (let len = max; len > 0; len--) {
    if (data[data.length - len] !== ESC) continue
    if (data.subarray(data.length - len).equals(marker.subarray(0, len))) return len
  }
  return 0
}
