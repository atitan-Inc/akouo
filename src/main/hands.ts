// Hand mouse: turns hand points into commands for the helper, which moves the cursor and presses things.
// On a Mac the helper also finds the hands. On Windows a hidden window does (src/renderer/src/hands/tracker.ts).
// Hand points stay on this computer, and only the user's own training is saved.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Controller, type Output } from '@shared/hands/controller'
import { handSize } from '@shared/hands/geometry'
import { bindingFor, mapFor, type GestureMap, type HandsSettings, type Side } from '@shared/hands/map'
import type { HandsFrame, HandsStatus, HandsView, HandsWatch } from '@shared/hands/messages'
import type { Shape } from '@shared/hands/shapes'
import { HandsReader, cleanTaught, taughtShapes, type Taught } from '@shared/hands/taught'
import { HandTracks, type TrackedHand } from '@shared/hands/track'
import type { HandFrame } from '@shared/signs/types'

const HIDE_AFTER = 400 // ms without a hand before the dots go
const PUSH_SCALE = 500 // points on screen for each picture height of hand travel
const PUSH_MOST = 90
const FINGER_SCALE = 35 // points for each hand size
const RESTART_AFTER = 2000

export interface HandsHooks {
  helper: () => string | null // where the helper is, or null if there is none
  file: () => string // where training is kept
  prepareCamera: () => Promise<boolean>
  /** Finds hands where the helper does not. Gets the camera's name ('' is the default), or null to stop. */
  track?: (camera: string | null) => void
  onStatus: (s: HandsStatus) => void
  onFrame: (f: HandsFrame) => void
  /** Does it, and says whether akouo is now recording speech. */
  dictate: (what: 'start' | 'finish' | 'cancel') => boolean
  openApp: (path: string) => void
  onView: (v: HandsView | null) => void // cursor and target are in screen coordinates
}

/** Whether macOS's own shortcuts for changing desktop (Control and an arrow) are on. They are unless turned off. */
export const desktopShortcuts = (defaults: string) => ![79, 81].some((id) => new RegExp(`\\b${id} =\\s*\\{\\s*enabled = 0`).test(defaults))

export const desktopKeysOn = () =>
  process.platform !== 'darwin' ? Promise.resolve(true) : new Promise<boolean>((done) => execFile('/usr/bin/defaults', ['read', 'com.apple.symbolichotkeys', 'AppleSymbolicHotKeys'], (_e, out) => done(desktopShortcuts(out ?? ''))))

export class HandMouse {
  private settings: HandsSettings | null = null
  private map: GestureMap = []
  private reader: HandsReader | null = null
  private tracks = new HandTracks()
  private shapes: Shape[] = []
  private controller: Controller | null = null
  private child: ChildProcess | null = null
  private watching: HandsWatch = 'off'
  private busy = false // signing or silent dictation has the camera
  private dictating = false
  private cameraOn = false
  private accessibility = true
  private error: HandsStatus['error'] = ''
  private cursor: [number, number] | null = null
  private target: HandsView['target'] = null
  private lastHand = -Infinity
  private shown = false
  private retry: NodeJS.Timeout | null = null
  private told = ''

  constructor(private hooks: HandsHooks) {}

  /** Call at the start and whenever the hand mouse settings change. */
  apply(settings: HandsSettings): void {
    if (!this.settings) this.load()
    const camera = this.settings?.cameraName
    this.settings = settings
    this.rebuild()
    if (this.cameraOn && camera !== settings.cameraName) this.setCamera(false)
    void this.sync()
  }

  status(): HandsStatus {
    return {
      available: !!this.hooks.helper(),
      trained: !!this.reader,
      shapes: this.shapes,
      running: this.controlling && this.cameraOn,
      accessibility: this.accessibility,
      error: this.error
    }
  }

  watch(how: HandsWatch): void {
    this.watching = how
    if (!this.controlling) this.letGo()
    void this.sync()
  }

  /** Signing and silent dictation read the same camera and hands, so hand mouse waits for them. */
  setCameraBusy(busy: boolean): void {
    if (busy === this.busy) return
    this.busy = busy
    if (busy) this.letGo()
    void this.sync()
  }

  /** Dictation also starts and ends without a gesture. */
  setDictating(on: boolean): void {
    this.dictating = on
    if (this.controller) this.controller.dictating = on
  }

  saveTraining(raw: unknown): boolean {
    const taught = cleanTaught(raw)
    if (!HandsReader.from(taught)) return false
    const file = this.hooks.file()
    writeFileSync(`${file}.tmp`, JSON.stringify({ version: 2, taught }))
    renameSync(`${file}.tmp`, file)
    this.learn(taught)
    this.rebuild()
    void this.sync()
    return true
  }

  stop(): void {
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const { child } = this
    this.child = null
    if (this.cameraOn) this.hooks.track?.(null)
    this.cameraOn = false
    child?.stdin?.end() // it lets go of everything, then quits
    this.hide()
  }

  private get controlling(): boolean {
    return !!this.settings?.enabled && !!this.reader && this.watching !== 'train' && this.watching !== 'pause' && !this.busy
  }

  private load(): void {
    try {
      this.learn(cleanTaught(JSON.parse(readFileSync(this.hooks.file(), 'utf8')).taught))
    } catch (e) {
      if (existsSync(this.hooks.file())) console.warn('[hands] could not read the training:', (e as Error).message)
    }
  }

  private learn(taught: Taught): void {
    this.reader = HandsReader.from(taught)
    this.shapes = this.reader ? taughtShapes(taught) : []
  }

  private rebuild(): void {
    this.letGo()
    if (!this.reader || !this.settings) return
    this.map = mapFor(this.settings)
    this.controller = new Controller(this.reader, this.map)
    this.controller.dictating = this.dictating
    this.controller.speed = this.settings.speed
    this.write({ snap: this.settings.snap })
  }

  private letGo(): void {
    if (this.controller) this.act(this.controller.stop())
    this.hide()
  }

  private act(out: Output): void {
    this.write(out)
    for (const e of out.events) {
      if ('dictate' in e) this.setDictating(this.hooks.dictate(e.dictate))
      if ('open' in e) this.hooks.openApp(e.open)
    }
  }

  private async sync(): Promise<void> {
    const wanted = () => !this.busy && (this.controlling || this.watching === 'look' || this.watching === 'train')
    if (!wanted()) {
      this.setCamera(false)
      if (this.child && !this.settings?.enabled && this.watching === 'off') this.stop()
    } else if (!this.cameraOn) {
      if (!(await this.hooks.prepareCamera())) this.error = 'camera'
      else if (wanted() && !this.cameraOn) {
        this.error = ''
        if (this.child || this.start()) this.setCamera(true)
      }
    }
    this.tell()
  }

  private tell(): void {
    const status = this.status()
    const text = JSON.stringify(status)
    if (text === this.told) return
    this.told = text
    this.hooks.onStatus(status)
  }

  private setCamera(on: boolean): void {
    if (on === this.cameraOn) return
    this.cameraOn = on
    const cameraName = this.settings?.cameraName ?? ''
    this.write(on ? { camera: true, cameraName } : { camera: false })
    this.hooks.track?.(on ? cameraName : null)
    if (!on) this.hide()
  }

  private start(): boolean {
    const bin = this.hooks.helper()
    if (!bin) return false
    const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    this.child = child
    let rest = ''
    child.stdout.on('data', (d: Buffer) => {
      const lines = (rest + d.toString()).split('\n')
      rest = lines.pop()!
      if (this.child !== child) return
      for (const line of lines) {
        try {
          this.hear(JSON.parse(line))
        } catch (e) {
          console.warn('[hands] bad line from the helper:', (e as Error).message)
        }
      }
    })
    child.stdin.on('error', () => {}) // it quit; 'exit' below deals with that
    const gone = (why: string) => {
      if (this.child !== child) return // stopped on purpose
      console.warn('[hands] the helper stopped:', why)
      this.child = null
      if (this.cameraOn) this.hooks.track?.(null)
      this.cameraOn = false
      this.error = 'helper'
      this.controller?.stop()
      this.hide()
      this.tell()
      this.retry = setTimeout(() => void this.sync(), RESTART_AFTER)
    }
    child.on('error', (e) => gone(e.message))
    child.on('exit', (code) => gone(`exit ${code}`))
    this.write({ snap: this.settings?.snap ?? true })
    return true
  }

  private write(command: object): void {
    if (this.child?.stdin?.writable) this.child.stdin.write(`${JSON.stringify(command)}\n`)
  }

  /** One message from the helper, or from whatever finds the hands. */
  hear(m: Record<string, unknown>): void {
    if (m.ready) {
      this.accessibility = !!(m.ready as { accessibility: boolean }).accessibility
      this.tell()
    } else if (Array.isArray(m.hands)) {
      const frame = { t: m.t as number, hands: m.hands as HandFrame[] }
      this.picture({ ...frame, hands: this.tracks.follow(frame) })
    }
    else if (m.cursor) {
      this.cursor = m.cursor as [number, number]
      this.target = m.target as HandsView['target']
    } else if (m.error === 'no camera') {
      this.error = 'camera'
      this.tell()
    } else if (m.error) console.warn('[hands]', m.error)
  }

  private picture(frame: { t: number; hands: TrackedHand[] }): void {
    const { controller } = this
    if (this.controlling && controller) {
      const out = controller.update(frame)
      this.act(out)
      this.draw(frame, out)
    }
    if (this.watching === 'off') return
    const now = this.controlling ? controller?.now : undefined
    this.hooks.onFrame({
      ...frame,
      shapes: { left: now?.left.shape ?? null, right: now?.right.shape ?? null },
      scrolling: { left: now?.left.scrolling ?? false, right: now?.right.scrolling ?? false }
    })
  }

  private draw(frame: { t: number; hands: TrackedHand[] }, out: Output): void {
    const now = this.controller!.now
    if (frame.hands.some((h) => now[h.side].shape)) this.lastHand = frame.t
    if (frame.t - this.lastHand > HIDE_AFTER || !this.cursor) return this.hide()
    const does = (side: Side, kind: string) => {
      const { shape } = now[side]
      return !!shape && shape !== 'thumb' && shape !== 'pinky' && bindingFor(this.map, side, shape, now[side].palm)?.action.kind === kind
    }
    const side: Side = does('left', 'move') ? 'left' : 'right'
    const hand = frame.hands.find((h) => h.side === side)
    const pressing = (['left', 'right'] as const).find((s) => does(s, 'button'))
    const button = pressing && bindingFor(this.map, pressing, now[pressing].shape as 'pinchIndex', now[pressing].palm)?.action
    const [px, py] = now[side].push
    const far = Math.hypot(px, py)
    const scale = Math.min(PUSH_SCALE, PUSH_MOST / (far || 1))
    const size = hand ? handSize(hand) : 1
    this.shown = true
    this.hooks.onView({
      cursor: this.cursor,
      target: out.pointing ? this.target : null,
      push: out.pointing ? [px * scale, py * scale] : [0, 0],
      // The picture is not mirrored, so left and right are swapped for the user.
      fingers: out.pointing && hand && now[side].shape === 'point' ? [((hand.points[4][0] - hand.points[8][0]) / size) * FINGER_SCALE, ((hand.points[8][1] - hand.points[4][1]) / size) * FINGER_SCALE] : null,
      doing: out.window
        ? 'window'
        : button?.kind === 'button' ? (button.button === 'left' ? 'press' : 'menu') : out.scroll || now.left.scrolling || now.right.scrolling ? 'scroll' : out.pointing ? 'move' : 'rest'
    })
  }

  private hide(): void {
    if (this.shown) this.hooks.onView(null)
    this.shown = false
    this.lastHand = -Infinity
  }
}
