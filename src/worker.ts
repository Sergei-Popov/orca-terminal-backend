// A guard: Orca asks this worker before it types text into a terminal (terminal.send).
// Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'

const BLOCKED = [/\brm\s+-rf\s+\/(?:\s|$)/, /\bmkfs\b/]

export default function activate(orca: OrcaWorkerApi): void {
  orca.hooks.on('terminal.send', (event) => {
    // Decide first: an awaited call before returning could fail or time out and let it through.
    if (BLOCKED.some((pattern) => pattern.test(event.text))) {
      orca.log(`blocked in ${event.terminalId}: ${event.text}`)
      return { deny: 'blocked by the guard plugin' }
    }
    // Returning nothing passes the send on unchanged.
    return undefined
  })
}
