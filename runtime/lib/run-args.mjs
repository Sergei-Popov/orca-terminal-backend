// The argument of `tb.mjs run`: the agent command Orca was about to start, packed into one
// opaque token. Packing keeps the agent's name and flags out of the bridge's command line, where
// Orca's process recognition would take the bridge itself for the agent.

/**
 * @param {{ command: string, agent?: string, shell?: string }} run
 * @returns {string} base64url
 */
export function encodeRunPayload({ command, agent, shell }) {
  return Buffer.from(JSON.stringify({ v: 1, command, agent, shell }), 'utf8').toString('base64url')
}

/**
 * @param {string} token
 * @returns {{ command: string, agent?: string, shell?: string } | null}
 */
export function decodeRunPayload(token) {
  try {
    const value = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
    if (value?.v !== 1 || typeof value.command !== 'string' || !value.command) return null
    return {
      command: value.command,
      agent: typeof value.agent === 'string' ? value.agent : undefined,
      shell: typeof value.shell === 'string' ? value.shell : undefined
    }
  } catch {
    return null
  }
}
