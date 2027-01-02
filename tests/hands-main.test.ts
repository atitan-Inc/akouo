// The background side of hand mouse, with a stand-in for the Mac helper that answers over the same pipes.
import { EventEmitter } from 'node:events'
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toRow } from '../src/shared/hands/taught'
import type { HandsSettings } from '../src/shared/hands/map'
import type { HandsFrame, HandsView } from '../src/shared/hands/messages'
import { DEFAULT_SETTINGS, withDefaults } from '../src/shared/defaults'
import type { HandFrame } from '../src/shared/signs/types'
import { makeHand } from './hands-helpers'

type Fake = EventEmitter & { stdin: EventEmitter & { writable: boolean; write: (s: string) => void; end: () => void }; stdout: EventEmitter; got: Record<string, any>[]; ended: boolean }
const spawned = vi.hoisted(() => [] as unknown[])
vi.mock('node:child_process', () => ({
  spawn: () => {
    const child = new EventEmitter() as Fake
    child.got = []
    child.ended = false
    child.stdout = new EventEmitter()
    child.stdin = Object.assign(new EventEmitter(), { writable: true, write: (s: string) => void child.got.push(JSON.parse(s)), end: () => void (child.ended = true) })
    spawned.push(child)
    return child
  }
}))
const { HandMouse, desktopShortcuts } = await import('../src/main/hands')

const POINT = { out: ['index' as const], thumb: [1.1, -1.2] as [number, number] }
const PINCH = { out: ['index' as const, 'middle' as const, 'ring' as const, 'little' as const], thumb: [0.3, -1.95] as [number, number] }
const PALM = { out: ['index' as const, 'middle' as const, 'ring' as const, 'little' as const], thumb: [1.3, -0.9] as [number, number] }
const rows = (o: Parameters<typeof makeHand>[0]) => Array.from({ length: 30 }, () => toRow(makeHand(o)))
const SAMPLES = { point: rows(POINT), pinchIndex: rows(PINCH) }
const ON: HandsSettings = { ...DEFAULT_SETTINGS.hands, enabled: true }

let file = ''
let views: (HandsView | null)[] = []
let frames: HandsFrame[] = []
let allowed = true
let canRecord = true
let said: string[] = []
const settled = () => new Promise((r) => setTimeout(r, 0))
function make(track?: (camera: string | null) => void) {
  return new HandMouse({
    track,
    helper: () => '/helper', file: () => file, prepareCamera: async () => allowed,
    onStatus: () => {}, onFrame: (f) => frames.push(f), onView: (v) => views.push(v),
    openApp: (path) => said.push(path),
    dictate: (what) => (said.push(what), what === 'start' && canRecord)
  })
}
const helper = () => spawned.at(-1) as Fake
const say = (m: object) => helper().stdout.emit('data', Buffer.from(`${JSON.stringify(m)}\n`))
let t = 0
function show(ms: number, ...hands: HandFrame[]) {
  for (const end = t + ms; t < end; t += 1000 / 30) say({ t, hands })
}
const camera = () => helper().got.filter((c) => 'camera' in c).at(-1)?.camera
const buttons = () => helper().got.flatMap((c) => c.events ?? []).filter((e) => e.button)

beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'akouo-hands-')), 'hands.json')
  spawned.length = views.length = frames.length = 0
  allowed = canRecord = true
  said = []
  t = 0
})
async function running() {
  writeFileSync(file, JSON.stringify({ version: 2, taught: { right: SAMPLES } }))
  const mouse = make()
  mouse.apply(ON)
  await settled()
  return mouse
}

describe('hand mouse in the background', () => {
  it('leaves the camera alone while off or untrained', async () => {
    const mouse = make()
    mouse.apply(DEFAULT_SETTINGS.hands)
    mouse.apply(ON)
    await settled()
    expect(spawned).toHaveLength(0)
    expect(mouse.status()).toMatchObject({ trained: false, running: false })
  })

  it('steers, draws, and clicks with the other hand', async () => {
    await running()
    expect(camera()).toBe(true)
    say({ cursor: [100, 200], target: null })
    const right = (x: number) => makeHand({ ...POINT, at: [x, 0.7] })
    show(700, right(0.6))
    show(500, right(0.5)) // unmirrored picture: this is to the user's right
    expect(helper().got.at(-1)!.steer[0]).toBeGreaterThan(100)
    expect(views.at(-1)).toMatchObject({ cursor: [100, 200], doing: 'move' })
    expect(views.at(-1)!.push[0]).toBeGreaterThan(0)
    show(700, right(0.5), makeHand({ ...PINCH, side: 'left', at: [1.3, 0.7] }))
    expect(buttons()).toEqual([{ button: 'left', down: true }])
    expect(views.at(-1)!.doing).toBe('press')
  })

  it('takes hands from a hidden window where the helper does not find them', async () => {
    writeFileSync(file, JSON.stringify({ version: 2, taught: { right: SAMPLES } }))
    const cameras: (string | null)[] = []
    const mouse = make((camera) => cameras.push(camera))
    mouse.apply({ ...ON, cameraName: 'Desk camera' })
    await settled()
    expect(cameras).toEqual(['Desk camera'])
    for (const end = t + 700; t < end; t += 1000 / 30) mouse.hear({ t, hands: [makeHand({ ...POINT, at: [0.6, 0.7] })] })
    expect(helper().got.at(-1)!.pointing).toBe(true)
    mouse.hear({ error: 'no camera' })
    expect(mouse.status().error).toBe('camera')
    mouse.setCameraBusy(true)
    mouse.setCameraBusy(false)
    await settled()
    mouse.stop()
    expect(cameras).toEqual(['Desk camera', null, 'Desk camera', null])
  })

  it('lets go and gives up the camera while signing has it', async () => {
    const mouse = await running()
    show(700, makeHand({ ...PINCH, side: 'left' }))
    expect(buttons()).toEqual([{ button: 'left', down: true }])
    mouse.setCameraBusy(true)
    expect(buttons().at(-1)).toEqual({ button: 'left', down: false })
    await settled()
    expect(camera()).toBe(false)
    mouse.setCameraBusy(false)
    await settled()
    expect(camera()).toBe(true)
  })

  it('controls nothing while training, then uses what it learned', async () => {
    const mouse = make()
    mouse.apply(ON)
    mouse.watch('train')
    await settled()
    show(500, makeHand(POINT))
    expect(frames.length).toBeGreaterThan(10)
    expect(helper().got.some((c) => c.events)).toBe(false)
    expect(mouse.saveTraining({ right: { point: SAMPLES.point } })).toBe(false)
    expect(existsSync(file)).toBe(false)
    expect(mouse.saveTraining({ right: SAMPLES })).toBe(true)
    mouse.watch('off')
    await settled()
    expect(mouse.status()).toMatchObject({ trained: true, running: true, shapes: ['point', 'pinchIndex'] })
    expect(make().status().trained).toBe(false) // read from the file once settings are applied
  })

  it('turns the camera off while training is out of sight, and controls nothing', async () => {
    const mouse = await running()
    mouse.watch('train')
    mouse.watch('pause')
    await settled()
    expect(camera()).toBe(false)
    expect(mouse.status().running).toBe(false)
    mouse.watch('train')
    await settled()
    expect(camera()).toBe(true)
  })

  it('says so when the camera is refused', async () => {
    allowed = false
    const mouse = await running()
    expect(mouse.status()).toMatchObject({ running: false, error: 'camera' })
  })

  it('starts the helper again if it dies, and quits it when switched off', async () => {
    vi.useFakeTimers()
    try {
      writeFileSync(file, JSON.stringify({ version: 2, taught: { right: SAMPLES } }))
      const mouse = make()
      mouse.apply(ON)
      await vi.advanceTimersByTimeAsync(1)
      helper().emit('exit', 1)
      expect(mouse.status().error).toBe('helper')
      await vi.advanceTimersByTimeAsync(2100)
      expect(spawned).toHaveLength(2)
      expect(mouse.status()).toMatchObject({ running: true, error: '' })
      mouse.apply(DEFAULT_SETTINGS.hands)
      await vi.advanceTimersByTimeAsync(5000)
      expect(helper().ended).toBe(true)
      expect(spawned).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts dictation with the palm, and tries again if it was refused', async () => {
    const palm = makeHand({ ...PALM, side: 'left', at: [1.3, 0.7] })
    writeFileSync(file, JSON.stringify({ taught: { right: { ...SAMPLES, palm: rows(PALM) } } }))
    const mouse = make()
    mouse.apply(ON)
    await settled()
    canRecord = false
    show(1500, palm)
    expect(said).toEqual(['start'])
    canRecord = true
    show(700)
    show(1500, palm)
    expect(said).toEqual(['start', 'start'])
    show(700)
    show(1500, palm) // already recording
    expect(said).toEqual(['start', 'start'])
    mouse.setDictating(false) // ended with a key
    show(700)
    show(1500, palm)
    expect(said).toHaveLength(3)
  })

  it('notices when macOS has its desktop shortcuts off', () => {
    const keys = (n: number, on: number) => `    ${n} =     {\n        enabled = ${on};\n        value = { };\n    };\n`
    expect(desktopShortcuts(keys(79, 1) + keys(81, 1))).toBe(true)
    expect(desktopShortcuts(keys(79, 1) + keys(81, 0))).toBe(false)
    expect(desktopShortcuts(keys(179, 0) + keys(80, 0))).toBe(true)
    expect(desktopShortcuts('')).toBe(true)
  })

  it('ignores a damaged training file', async () => {
    writeFileSync(file, '{oops')
    const mouse = make()
    mouse.apply(ON)
    expect(mouse.status().trained).toBe(false)
  })

  it('keeps hand mouse settings from older versions of akouo off', () => {
    expect(withDefaults({}).hands).toEqual(DEFAULT_SETTINGS.hands)
    expect(DEFAULT_SETTINGS.hands.enabled).toBe(false)
  })
})
