// Drops terminal replies that would reach the program twice.
//
// A program in a Rex terminal asks its terminal questions (where is the cursor, what are you,
// is this mode on). The Rex server's own terminal answers them. The same question also reaches
// Orca's terminal through the stream, and Orca answers too, into the bridge's stdin. Forwarding
// that second answer would type garbage into the program, so the bridge notes each question it
// passes on and drops one matching answer from the input. Questions Rex leaves unanswered
// (the default foreground and background colors, OSC 10/11/12) are not tracked: Orca's answer
// is the only one and goes through.

/**
 * @typedef {{ kind: string, query: RegExp, reply: RegExp, count?: (match: string) => number }} ReplyKind
 */

/** @type {ReplyKind[]} */
export const REPLY_KINDS = [
  { kind: 'da1', query: /\x1b\[0?c/g, reply: /\x1b\[\?[\d;]*c/ },
  { kind: 'da2', query: /\x1b\[>0?c/g, reply: /\x1b\[>[\d;]*c/ },
  { kind: 'da3', query: /\x1b\[=0?c/g, reply: /\x1bP!\|[0-9A-Fa-f]*\x1b\\/ },
  { kind: 'cpr', query: /\x1b\[6n/g, reply: /\x1b\[\d+;\d+R/ },
  { kind: 'xcpr', query: /\x1b\[\?6n/g, reply: /\x1b\[\?\d+;\d+(?:;\d+)?R/ },
  { kind: 'dsr', query: /\x1b\[5n/g, reply: /\x1b\[[03]n/ },
  { kind: 'xtversion', query: /\x1b\[>0?q/g, reply: /\x1bP>\|[^\x1b]*\x1b\\/ },
  { kind: 'kitty', query: /\x1b\[\?u/g, reply: /\x1b\[\?\d*u/ },
  { kind: 'decrqm', query: /\x1b\[\??\d+\$p/g, reply: /\x1b\[\??\d+;\d+\$y/ },
  { kind: 'decrqss', query: /\x1bP\$q[^\x1b]*\x1b\\/g, reply: /\x1bP[01]\$r[^\x1b]*\x1b\\/ },
  { kind: 'xtgettcap', query: /\x1bP\+q[^\x1b]*\x1b\\/g, reply: /\x1bP[01]\+r[^\x1b]*\x1b\\/ },
  { kind: 'winops', query: /\x1b\[1[3-9](?:;\d+)?t/g, reply: /\x1b\[\d+;\d+;\d+t/ },
  {
    kind: 'osc4',
    query: /\x1b\]4(?:;\d+;\?)+(?:\x07|\x1b\\)/g,
    reply: /\x1b\]4;\d+;rgb:[0-9A-Fa-f/]+(?:\x07|\x1b\\)/,
    count: (match) => (match.match(/;\?/g) ?? []).length
  }
]

/** Longest unfinished sequence kept between output chunks to find a split question. */
const MAX_CARRY = 256

export class ReplyFilter {
  /** @param {{ now?: () => number, ttlMs?: number }} [options] */
  constructor({ now = Date.now, ttlMs = 3000 } = {}) {
    this.now = now
    this.ttlMs = ttlMs
    /** @type {Map<string, number[]>} kind → times the questions were seen */
    this.pending = new Map()
    this.outputCarry = ''
  }

  /** True while a question waits for Orca's duplicate answer. */
  hasPending() {
    this.expire()
    for (const times of this.pending.values()) if (times.length) return true
    return false
  }

  expire() {
    const oldest = this.now() - this.ttlMs
    for (const [kind, times] of this.pending) {
      while (times.length && /** @type {number} */ (times[0]) < oldest) times.shift()
      if (!times.length) this.pending.delete(kind)
    }
  }

  /**
   * Notes the questions in a chunk of program output.
   * @param {Buffer | string} chunk
   */
  noteOutput(chunk) {
    const text = this.outputCarry + (typeof chunk === 'string' ? chunk : chunk.toString('latin1'))
    this.outputCarry = ''
    const lastEsc = text.lastIndexOf('\x1b')
    if (lastEsc < 0) return
    let coveredLastEsc = false
    const at = this.now()
    for (const { kind, query, count } of REPLY_KINDS) {
      query.lastIndex = 0
      for (const match of text.matchAll(query)) {
        const n = count ? count(match[0]) : 1
        const times = this.pending.get(kind) ?? []
        for (let i = 0; i < n; i++) times.push(at)
        this.pending.set(kind, times)
        const start = match.index ?? 0
        if (start <= lastEsc && lastEsc < start + match[0].length) coveredLastEsc = true
      }
    }
    if (!coveredLastEsc && text.length - lastEsc <= MAX_CARRY && !isFinishedSequence(text.slice(lastEsc))) {
      this.outputCarry = text.slice(lastEsc)
    }
  }

  /**
   * Removes Orca's duplicate answers from typed input.
   * @param {string} input
   * @returns {string} what to send to the program
   */
  filterInput(input) {
    if (!input.includes('\x1b')) return input
    this.expire()
    if (!this.pending.size) return input
    let out = input
    for (const { kind, reply } of REPLY_KINDS) {
      const times = this.pending.get(kind)
      while (times && times.length) {
        const match = reply.exec(out)
        if (!match) break
        out = out.slice(0, match.index) + out.slice(match.index + match[0].length)
        times.shift()
      }
      if (times && !times.length) this.pending.delete(kind)
    }
    return out
  }

  /**
   * Whether `input` ends inside an escape sequence that could still become an answer: the
   * caller holds it briefly before sending, so a split answer can be matched whole.
   * @param {string} input
   */
  endsInsideAnswer(input) {
    if (!this.hasPending()) return false
    const lastEsc = input.lastIndexOf('\x1b')
    if (lastEsc < 0) return false
    const tail = input.slice(lastEsc)
    return tail.length < MAX_CARRY && !isFinishedSequence(tail)
  }
}

/**
 * Whether an escape sequence starting at `seq[0] === ESC` is complete.
 * @param {string} seq
 */
export function isFinishedSequence(seq) {
  if (seq.length < 2) return false
  const kind = seq[1]
  if (kind === '[') return /^\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/.test(seq)
  if (kind === ']' || kind === 'P' || kind === '_' || kind === '^' || kind === 'X') {
    return /\x07|\x1b\\/.test(seq.slice(2))
  }
  return true
}
