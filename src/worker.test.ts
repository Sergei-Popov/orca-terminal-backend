// Runs the hook as Orca would, with this worker as the only plugin in the chain.
import { assert, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const send = (text: string) => ({ terminalId: 't1', text, enter: true, inputKind: 'driving' as const })

test('refuses a dangerous command and passes everything else unchanged', async () => {
  const worker = await mountWorker(main)
  assert.deepEqual(await worker.hooks.fire('terminal.send', send('rm -rf /')), {
    kind: 'deny',
    reason: 'blocked by the guard plugin'
  })
  assert.deepEqual(await worker.hooks.fire('terminal.send', send('ls -la ')), {
    kind: 'continue',
    event: send('ls -la ')
  })
  await worker.deactivate()
})
