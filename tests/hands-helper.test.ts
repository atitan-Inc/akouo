// Runs the real helper without letting it touch anything: it prints what it would do. The Mac's and
// Windows' must do the same. Build it with `npm run setup:apple` or `setup:windows`; without it these are skipped.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const BIN = join(__dirname, '../bin', process.platform === 'win32' ? 'akouo-hands.exe' : 'akouo-hands')

describe.skipIf(!existsSync(BIN))('the hand mouse helper', () => {
  let helper: ChildProcessWithoutNullStreams
  let lines: Record<string, unknown>[] = []
  const start = () => {
    lines = []
    helper = spawn(BIN, { env: { ...process.env, AKOUO_HANDS_DRY: '1' } })
    let rest = ''
    helper.stdout.on('data', (d: Buffer) => {
      const parts = (rest + d).split('\n')
      rest = parts.pop()!
      lines.push(...parts.map((l) => JSON.parse(l)))
    })
    return until(() => lines.some((l) => l.ready))
  }
  const until = async (ok: () => boolean, ms = 4000) => {
    const end = Date.now() + ms
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out; got ${JSON.stringify(lines)}`)
      await new Promise((r) => setTimeout(r, 10))
    }
  }
  const send = (command: object) => helper.stdin.write(`${JSON.stringify(command)}\n`)
  const did = () => lines.flatMap((l) => (l.did ? [l.did] : []))
  const [LEFT_DOWN, LEFT_UP] = ['mouse 1 clicks 1', 'mouse 2 clicks 1']

  afterEach(() => void helper?.kill('SIGKILL'))

  it('passes its own checks', () => {
    const run = spawnSync(BIN, ['--self-test'])
    expect(`${run.stdout}`.trim()).toBe('ok')
  })
  it('clicks, and counts a double click', async () => {
    await start()
    for (const down of [true, false, true, false]) send({ events: [{ button: 'left', down }] })
    await until(() => did().length === 4)
    expect(did()).toEqual([LEFT_DOWN, LEFT_UP, 'mouse 1 clicks 2', 'mouse 2 clicks 2'])
  })
  it('keeps moving between pictures, then stops when akouo goes quiet', async () => {
    await start()
    send({ steer: [600, 0], pointing: true })
    await new Promise((r) => setTimeout(r, 700))
    const xs = lines.flatMap((l) => (l.cursor ? [(l.cursor as number[])[0]] : []))
    expect(xs.length).toBeGreaterThan(4)
    const moved = xs.at(-1)! - 500
    expect(moved).toBeGreaterThan(100)
    expect(moved).toBeLessThan(260) // 600 a second for about 0.3 s, not for all 0.7
  })
  it('lets go of buttons and keys when akouo goes quiet', async () => {
    await start()
    send({ events: [{ button: 'left', down: true }, { keys: 'Shift', down: true }] })
    await until(() => did().length === 4, 1500)
    expect(did().slice(0, 2)).toEqual([LEFT_DOWN, 'keys Shift down'])
    expect(did()).toContain(LEFT_UP)
    expect(did()).toContain('keys Shift up')
  })
  it('lets go and quits when akouo crashes mid-drag', async () => {
    await start()
    send({ events: [{ button: 'left', down: true }] })
    await until(() => did().length === 1)
    const quit = new Promise((r) => helper.on('close', r))
    helper.stdin.end()
    expect(await quit).toBe(0)
    expect(did()).toEqual([LEFT_DOWN, LEFT_UP])
  })
  it('presses a shortcut once, and survives keys and lines it does not know', async () => {
    await start()
    helper.stdin.write('nonsense\n')
    send({ events: [{ keys: 'Banana' }, { keys: 'Control+Right' }] })
    await until(() => did().length === 2)
    expect(did()).toEqual(['keys Control+Right down', 'keys Control+Right up'])
    expect(lines.filter((l) => l.error)).toHaveLength(2)
  })

  it('moves and resizes the window from where it was grabbed', async () => {
    await start()
    const drag = (window?: number[]) => send({ steer: [0, 0], scroll: 0, pointing: false, events: [], window })
    drag([0, 0, 0, 0])
    drag([50, 20, 100, 0])
    await until(() => did().includes('window 100 120 900 600'))
    drag([0, 0, -5000, -5000]) // never smaller than this
    await until(() => did().includes('window 380 320 240 160'))
    drag() // let go, then take hold again
    drag([10, 0, 0, 0])
    await until(() => did().includes('window 110 100 800 600'))
  })

  it('closes the front window', async () => {
    await start()
    send({ events: [{ close: true }, { open: '/Applications/Notes.app' }] })
    await until(() => did().includes('close window'))
  })
})
