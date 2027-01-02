// The animated hand that shows akouo's gestures: on the website, in training and in the gesture editor.
// Drawn from a small 3D skeleton, as the user sees their own hand in a mirror. Plain JavaScript, because
// the website has no build step. The app imports this same file (types: hand.d.ts).

// ---------- Skeleton. 1 = wrist to middle knuckle, x right, y up, z towards the viewer. Right hand, palm showing.
const KNUCKLES = [[-0.33, 0.95], [-0.11, 1], [0.11, 0.96], [0.31, 0.85]]
const BONES = [[0.38, 0.23, 0.16], [0.42, 0.26, 0.17], [0.39, 0.24, 0.17], [0.3, 0.18, 0.14]]
const BEND = [78, 104, 62] // degrees at each joint of a curled finger
const FAN = [-9, -1, 7, 16] // degrees each finger leans when the hand is open
const THUMB = [[-0.2, 0.2, 0.08], 0.36, 0.33, 0.27] // where it starts, then its bones
const rad = (d) => (d * Math.PI) / 180
const mix = (a, b, k) => a + (b - a) * k
const mix3 = (a, b, k) => a.map((v, i) => mix(v, b[i], k))
const clamp = (v) => Math.max(0, Math.min(1, v))

function finger(i, curl, fan) {
  const at = [[...KNUCKLES[i], 0]]
  const lean = rad(FAN[i] * fan)
  let bend = 0
  BONES[i].forEach((length, j) => {
    bend += rad(BEND[j]) * curl
    const [x, y, z] = at[j]
    const up = Math.cos(bend) * length
    at.push([x + Math.sin(lean) * up, y + Math.cos(lean) * up, z + Math.sin(bend) * length])
  })
  return at
}

/** Bends the thumb so that its tip reaches the target. */
function thumb(target) {
  const [base, ...lengths] = THUMB
  const at = [base, [-0.42, 0.45, 0.12], [-0.58, 0.72, 0.14], target]
  const pull = (from, to, length) => {
    const d = Math.hypot(...to.map((v, i) => v - from[i])) || 1
    return from.map((v, i) => v + ((to[i] - v) * length) / d)
  }
  for (let n = 0; n < 14; n++) {
    at[3] = target
    for (let i = 2; i >= 0; i--) at[i] = pull(at[i + 1], at[i], lengths[i])
    at[0] = base
    for (let i = 0; i < 3; i++) at[i + 1] = pull(at[i], at[i + 1], lengths[i])
  }
  return at
}

/** The 21 joints, in the order hand trackers use: wrist, thumb, index, middle, ring, little. */
export function joints(pose) {
  const fingers = pose.curl.map((c, i) => finger(i, c, pose.fan ?? 0.6))
  let target = pose.thumb
  if (pose.touch !== undefined) target = mix3(target, fingers[pose.touch][3], pose.touching ?? 1)
  return [[0, 0, 0], ...thumb(target), ...fingers.flat()]
}

// ---------- Poses
const OUT = [-1.02, 0.78, 0.1]
const LEVEL = [-1.12, 0.42, 0.1]
const IN = [0.02, 0.6, 0.42]
export const POSES = {
  point: { curl: [0, 1, 1, 1], thumb: OUT, show: [0, 1] },
  pinchIndex: { curl: [0.5, 0.24, 0.16, 0.1], thumb: [-0.85, 0.85, 0.3], touch: 0, show: [0, 1] },
  pinchMiddle: { curl: [0, 0.52, 0.26, 0.16], thumb: [-0.8, 0.8, 0.3], touch: 1, show: [0, 2] },
  twoFingers: { curl: [0, 0, 1, 1], fan: 1.2, thumb: IN, show: [1, 2] },
  fist: { curl: [1, 1, 1, 1], thumb: IN, show: [] },
  palm: { curl: [0, 0, 0, 0], fan: 1.3, thumb: OUT, show: [0, 1, 2, 3, 4] },
  one: { curl: [0, 1, 1, 1], thumb: IN, show: [1] },
  three: { curl: [0, 0, 0, 0.9], fan: 1.1, thumb: [0.12, 0.66, 0.42], show: [1, 2, 3] },
  four: { curl: [0, 0, 0, 0], fan: 0.9, thumb: [0.14, 0.52, 0.34], show: [1, 2, 3, 4] },
  thumb: { curl: [1, 1, 1, 1], thumb: LEVEL, show: [0] },
  pinky: { curl: [1, 1, 1, 0], fan: 1.2, thumb: IN, show: [4] }
}

function blend(a, b, k) {
  return { ...b, curl: a.curl.map((c, i) => mix(c, b.curl[i], k)), fan: mix(a.fan ?? 0.6, b.fan ?? 0.6, k), thumb: mix3(a.thumb, b.thumb, k), touching: b.touch === undefined ? 0 : k * (b.touching ?? 1), glow: k }
}

// ---------- Drawing
/** Rounds the corners of a path. */
function soften(path, closed, times = 3) {
  for (; times; times--) {
    const next = closed ? [] : [path[0]]
    for (let i = 0; i < path.length - (closed ? 0 : 1); i++) {
      const [p, q] = [path[i], path[(i + 1) % path.length]]
      next.push(mix3(p, q, 0.25), mix3(p, q, 0.75))
    }
    if (!closed) next.push(path.at(-1))
    path = next
  }
  return path
}

const PALM = [[-0.105, -0.25, 0], [-0.13, -0.05, 0], [-0.2, 0.1, 0], [-0.27, 0.32, 0.03], [-0.3, 0.6, 0.02], [-0.32, 0.93, 0], [-0.1, 0.98, 0], [0.11, 0.95, 0], [0.3, 0.83, 0], [0.29, 0.5, 0], [0.2, 0.2, 0], [0.13, -0.02, 0], [0.105, -0.25, 0]]
const ARM = [[0, 0.1, 0], [0, -1.6, 0]]
const WIDTHS = [[0.3, 0.2], [0.225, 0.175], [0.23, 0.18], [0.225, 0.175], [0.2, 0.155]] // of each finger, at its base and tip
const ROOT = 0.16 // how far into the palm a finger starts, so that it grows out of it

/** at: the middle of the palm. turn: degrees clockwise. flip: degrees around the forearm; 180 shows the back. */
function drawHand(c, pose, { at, size, side = 'right', turn = 0, flip = 0, line = Math.max(1.5, size * 0.035), ink, skin, soft }) {
  const mirror = side === 'left' ? -1 : 1
  const [s, k] = [Math.sin(rad(turn)), Math.cos(rad(turn))]
  const [fs, fk] = [Math.sin(rad(flip)), Math.cos(rad(flip))]
  const place = ([x0, y0, z0]) => {
    const [x, y, z] = [x0 * fk + z0 * fs, y0 - 0.55, z0 * fk - x0 * fs]
    return [at[0] + mirror * (x * k + y * s) * size, at[1] - (y * k - x * s) * size, z]
  }
  const stroke = (path, width, color, closed) => {
    c.beginPath()
    path.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
    if (closed) c.closePath()
    c.lineWidth = width
    c.strokeStyle = c.fillStyle = color
    c.stroke()
    if (closed) c.fill()
  }
  c.lineCap = c.lineJoin = 'round'

  const all = joints(pose)
  const fingers = WIDTHS.map(([wide, narrow], f) => {
    const bones = f ? all.slice(f * 4 + 1, f * 4 + 5) : all.slice(1, 5)
    if (f) bones.unshift([bones[0][0] * 0.94, bones[0][1] - ROOT, 0])
    const path = soften(bones).map(place)
    const far = [0] // along the finger, as it is seen
    for (let i = 1; i < path.length; i++) far.push(far[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]))
    const width = (i) => mix(wide, narrow, i / (path.length - 1)) * size
    const start = (f ? ROOT + 0.04 : 0.34) * size // the palm's outline takes care of it up to here
    // Folded behind the palm, not just pointing away past its edge.
    const [x, y, z] = bones.at(-1)
    const hidden = y < 1 && Math.abs(x * fk + z * fs) < 0.3 * Math.abs(fk) + 0.1 && path.reduce((sum, p) => sum + p[2], 0) / path.length < -0.1
    return { f, path, far, width, start, hidden }
  })
  /**
   * Paints a finger from its base to its tip, each bit over the last. A line then shows only where
   * the finger passes over something, itself included, and never across it at a joint.
   */
  const paint = ({ f, path, far, width, start }) => {
    for (let i = 1; i < path.length; i++) {
      if (far[i] <= start) continue // painted with the palm; again would wipe out the next finger's line
      const w = width(i)
      stroke(path.slice(i - 1, i + 1), w + line * 2, ink)
      let from = i - 1
      while (from > 0 && far[i - 1] - far[from] < w / 2 + line * 1.5) from--
      stroke(path.slice(from, i + 1), w, skin)
    }
    // A soft pad marks the fingertips that make the gesture. They cannot be seen from behind.
    if (!pose.show?.includes(f) || size < 45 || fk < 0) return
    const [x, y] = path.at(-1)
    c.beginPath()
    c.arc(x, y, width(path.length - 1) * 0.3, 0, Math.PI * 2)
    c.fillStyle = soft
    c.globalAlpha = pose.glow ?? 1
    c.fill()
    c.globalAlpha = 1
  }
  // A steady order, so lines do not flicker as fingers move: the more folded a finger, the nearer. The
  // thumb is under the fingers unless it is folded over them.
  const thumbOver = all[4][2] > 0.31 && (pose.touch === undefined || pose.touching < 0.3)
  const near = ({ f }) => (f ? pose.curl[f - 1] * 0.4 * fk - KNUCKLES[f - 1][0] * fs : (thumbOver ? 9 : -9) * Math.sign(fk))
  const order = [...fingers].sort((a, b) => near(a) - near(b))
  for (const o of order) if (o.hidden) paint(o)
  const palm = soften(PALM, true).map(place)
  const arm = ARM.map(place)
  // The palm, the forearm and the roots of the fingers share one outline.
  for (const [extra, color] of [[line * 2, ink], [0, skin]]) {
    stroke(arm, 0.42 * size + extra, color)
    stroke(palm, 0.21 * size + extra, color, true)
    for (const { f, path, far, width, start, hidden } of order) {
      if (hidden && !f) continue
      for (let i = 1; i < path.length && far[i - 1] < start; i++) stroke(path.slice(i - 1, i + 1), width(i) + extra, color)
    }
  }
  for (const o of order) if (!o.hidden) paint(o)
}

// ---------- Movement. p runs from 0 to 1 and starts over; `on` is how far the gesture is made.
const ease = (v) => v * v * (3 - 2 * v)
const ramp = (p, from, to) => ease(clamp((p - from) / (to - from)))
const during = (p, from, to, soft = 0.07) => ramp(p, from, from + soft) - ramp(p, to - soft, to)
const wave = (p, n = 1) => Math.sin(p * Math.PI * 2 * n)
// Every gesture starts from a fist and goes back to one.
const ASIDE = -52 // pinches are seen a little from the thumb's side, which shows the ring
const made = (name, on, from = POSES.fist) => ({ pose: blend(from, POSES[name], on), on, flip: POSES[name].touch === undefined ? 0 : ASIDE * on })
const held = (name) => (p) => made(name, during(p, 0.14, 0.86, 0.1), name === 'fist' ? RELAXED : POSES.fist)
const RELAXED = { curl: [0.12, 0.14, 0.17, 0.2], fan: 0.9, thumb: [-0.9, 0.8, 0.2] }
/** How far a moving gesture is made, and how much of its movement is done. */
const moving = (p) => [during(p, 0.02, 0.98, 0.1), clamp((p - 0.12) / 0.76)]

/** Pinches between each pair of times, with the fingers held ready in between. */
const pinch = (name, ...times) => (p) => {
  const ready = during(p, 0.05, 0.95, 0.12)
  const on = times.reduce((sum, [from, to]) => sum + during(p, from, to, 0.06), 0)
  const open = { ...POSES[name], curl: POSES[name].curl.map((v) => v * 0.45), touch: undefined }
  return { pose: { ...blend(POSES.fist, blend(open, POSES[name], on), ready), glow: ready }, on, flip: ASIDE * ready }
}
const slide = (way) => (p) => {
  const go = ramp(p, 0.34, 0.54)
  const back = ramp(p, 0.84, 1)
  return { ...made('pinky', during(p, 0.08, 0.84, 0.14)), move: [way * (go * 2 - 1) * 0.3 * (1 - back) - way * 0.3 * back, 0], go: go * (1 - back), way }
}
/** Thumb and index out. `swing` is how much the gap between them widens and narrows: 1 is all the way. */
const pointing = (q, swing) => ({ ...POSES.point, curl: [0.04, 1, 1, 1], thumb: mix3([-0.9, 0.98, 0.16], LEVEL, 0.5 + 0.5 * swing * wave(q, 2)) })
/** The cursor goes where the hand leans. */
const steering = (pose) => (p) => {
  const [on, q] = moving(p)
  return { pose: blend(POSES.fist, pose(q), on), on, move: [Math.cos(q * Math.PI * 2) * 0.22 * on, Math.cos(q * Math.PI * 4) * 0.16 * on], cursor: [wave(q), wave(q, 2)] }
}
const palmSteering = steering(() => POSES.palm)
const MOVES = {
  // Faster with a wider gap, as in the app.
  point: steering((q) => pointing(q, 0.2)),
  pinchIndex: pinch('pinchIndex', [0.26, 0.42], [0.54, 0.7]),
  pinchMiddle: pinch('pinchMiddle', [0.28, 0.5]),
  twoFingers: (p) => {
    const [on, q] = moving(p)
    return { ...made('twoFingers', on), move: [0, wave(q) * 0.16], page: -wave(q) }
  },
  fist: held('fist'),
  palm: held('palm'),
  wave: (p) => {
    const on = during(p, 0.16, 0.8, 0.1)
    return { ...made('palm', during(p, 0.02, 0.94, 0.1)), on, move: [wave(p, 3) * 0.24 * on, 0], turn: wave(p, 3) * 12 * on }
  },
  one: held('one'),
  three: held('three'),
  four: held('four'),
  thumbSide: (p) => {
    const [on, q] = moving(p)
    return { ...made('thumb', on), turn: wave(q) * 38, page: -Math.cos(q * Math.PI * 2) }
  },
  // Drawn with its folded fingers showing, the way everyone pictures it.
  thumbUp: (p) => ({ ...made('thumb', during(p, 0.2, 0.82, 0.12)), turn: 84, swap: true }),
  pinkyLeft: slide(-1),
  pinkyRight: slide(1),
  bothPinch: (p) => ({
    ...pinch('pinchIndex', [0.17, 0.88])(p),
    part: ramp(p, 0.5, 0.64) - ramp(p, 0.74, 0.86),
    move: [(ramp(p, 0.26, 0.44) - ramp(p, 0.74, 0.86)) * 0.26 - 0.13, 0]
  })
}
const LOOP = { point: 6000, thumb: 5200, wave: 4600, twoFingers: 4400, thumbSide: 5000, bothPinch: 5600, pinchIndex: 3600, pinchMiddle: 3600 }
const STILL = { point: 0.5, twoFingers: 0.5, pinchIndex: 0.34, pinchMiddle: 0.39, thumbSide: 0.5, pinkyLeft: 0.6, pinkyRight: 0.6, bothPinch: 0.69 }

// ---------- The small screen beside the hand. Each effect draws what the gesture does.
function box(c, x, y, w, h, r, fill, line) {
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (line) {
    c.strokeStyle = line
    c.lineWidth = 1.5
    c.stroke()
  }
}
function cursor(c, x, y, col, ring = 0) {
  if (ring > 0) {
    c.beginPath()
    c.arc(x, y, 6 + 12 * ring, 0, Math.PI * 2)
    c.strokeStyle = col.ink
    c.globalAlpha = 1 - ring * 0.75
    c.lineWidth = 2
    c.stroke()
    c.globalAlpha = 1
  }
  c.beginPath()
  for (const [i, [a, b]] of [[0, 0], [0, 17], [4.4, 13], [7.6, 19.5], [10.6, 18], [7.6, 11.8], [13, 11.6]].entries()) i ? c.lineTo(x + a, y + b) : c.moveTo(x + a, y + b)
  c.closePath()
  c.fillStyle = col.ink
  c.strokeStyle = col.skin
  c.lineJoin = 'round'
  c.lineWidth = 2.5
  c.stroke()
  c.fill()
}
function windowAt(c, x, y, w, h, col) {
  box(c, x, y, w, h, 7, col.skin, col.ink)
  for (const i of [0, 1, 2]) {
    c.beginPath()
    c.arc(x + 9 + i * 7, y + 9, 2, 0, Math.PI * 2)
    c.fillStyle = col.soft
    c.fill()
  }
  for (let i = 0; 22 + i * 10 < h - 8; i++) box(c, x + 9, y + 20 + i * 10, (w - 18) * [0.9, 0.7, 0.82, 0.5][i % 4], 4, 2, col.soft)
}
function text(c, label, x, y, size, color, max) {
  c.font = `600 ${size}px 'DM Sans Variable','DM Sans',system-ui,sans-serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = color
  c.fillText(label, x, y, max)
}
/** The words typed so far, and the pill that shows akouo is listening. */
function dictation(c, w, h, col, p, words, listening) {
  ;[74, 88, 52].forEach((full, i) => {
    const length = clamp(words * 3 - i) * full
    if (length > 1) box(c, w / 2 - 44, 20 + i * 13, length, 5, 2.5, col.ink)
  })
  c.globalAlpha = clamp(listening)
  box(c, w / 2 - 36, h - 36, 72, 22, 11, col.ink)
  for (let i = 0; i < 11; i++) {
    const tall = 3 + clamp(listening) * 9 * Math.abs(Math.sin(i * 1.7 + p * 34))
    box(c, w / 2 - 26 + i * 5, h - 25 - tall / 2, 2, tall, 1, col.skin)
  }
  c.globalAlpha = 1
}
const EFFECTS = {
  move: (c, m, w, h, col) => cursor(c, w / 2 + (m.cursor?.[0] ?? 0) * w * 0.33, h / 2 - 8 - (m.cursor?.[1] ?? 0) * h * 0.25, col),
  left: (c, m, w, h, col) => {
    box(c, w / 2 - 36, h / 2 - 15 + m.on, 72, 30, 15, m.on > 0.5 ? col.ink : col.skin, col.ink)
    box(c, w / 2 - 16, h / 2 - 2 + m.on, 32, 4, 2, m.on > 0.5 ? col.skin : col.soft)
    cursor(c, w / 2 + 16, h / 2 + 5, col, m.on)
  },
  right: (c, m, w, h, col, p) => {
    const open = during(p, 0.3, 0.95, 0.06)
    c.globalAlpha = open
    box(c, w / 2 - 8, h / 2 - 22, 62, 56, 7, col.skin, col.ink)
    for (const i of [0, 1, 2]) box(c, w / 2 + 2, h / 2 - 12 + i * 15, [40, 30, 36][i], 4, 2, i ? col.soft : col.ink)
    c.globalAlpha = 1
    cursor(c, w / 2 - 14, h / 2 - 28, col, p < 0.5 ? m.on : 0)
  },
  // Two fingers drag the page along. A raised thumb scrolls up, so the page moves down.
  scroll: (c, m, w, h, col) => {
    const y = (m.page ?? 0) * 26
    for (let i = -6; i < 14; i++) box(c, w / 2 - 44, i * 14 + 2 + y, [88, 64, 76, 42][(i + 8) % 4], 5, 2.5, (i + 8) % 4 ? col.soft : col.ink)
    box(c, w - 9, h * 0.34 - y * 0.6, 4, h * 0.32, 2, col.ink)
  },
  dictate: (c, m, w, h, col, p) => dictation(c, w, h, col, p, ramp(p, 0.3, 0.8), m.on),
  finish: (c, m, w, h, col, p) => dictation(c, w, h, col, p, 0.45 + 0.55 * ramp(p, 0.3, 0.42) - 0.55 * ramp(p, 0.96, 1), 1 - during(p, 0.3, 1, 0.06)),
  cancel: (c, m, w, h, col, p) => dictation(c, w, h, col, p, 0.6 * (1 - during(p, 0.6, 1, 0.05)), 1 - during(p, 0.6, 1, 0.05)),
  keys: (c, m, w, h, col, p, label = '↩') => {
    const wide = Math.min(w - 20, Math.max(46, 24 + [...label].length * 11))
    box(c, w / 2 - wide / 2, h / 2 - 19, wide, 44, 10, col.ink)
    box(c, w / 2 - wide / 2, h / 2 - 23 + m.on * 4, wide, 42, 10, m.on > 0.5 ? col.ink : col.skin, col.ink)
    text(c, label, w / 2, h / 2 - 1 + m.on * 4, 17, m.on > 0.5 ? col.skin : col.ink, wide - 12)
  },
  desktop: (c, m, w, h, col) => {
    const way = m.way ?? -1
    const x = way * (m.go ?? m.on) * w
    windowAt(c, x + 18, 18, w * 0.5, h * 0.55, col)
    windowAt(c, x + w * 0.42, h * 0.4, w * 0.42, h * 0.44, col)
    const next = x - way * w
    box(c, next + 20, 20, w - 40, h - 40, 7, col.ink)
    for (const i of [0, 1, 2]) box(c, next + 32, 34 + i * 14, [70, 52, 62][i], 5, 2.5, col.skin)
  },
  app: (c, m, w, h, col, p, label = '') => {
    const open = during(p, 0.38, 0.95, 0.08)
    for (const i of [-1, 0, 1]) box(c, w / 2 - 8 + i * 22, h - 24 - (i ? 0 : m.on * 4), 16, 16, 5, i ? col.soft : col.ink)
    c.save()
    c.translate(w / 2, h - 26)
    c.scale(open, open)
    c.globalAlpha = open
    if (open > 0.01) {
      windowAt(c, -w * 0.36, -h + 38, w * 0.72, h - 46, col)
      if (label) {
        box(c, -w * 0.33, -h + 54, w * 0.66, h - 66, 4, col.skin)
        text(c, label, 0, -h / 2 + 22, 15, col.ink, w * 0.62)
      }
    }
    c.restore()
  },
  close: (c, m, w, h, col, p) => {
    const gone = ramp(p, 0.4, 0.52) - ramp(p, 0.93, 1)
    c.save()
    c.translate(w / 2, h / 2)
    c.scale(1 - gone * 0.25, 1 - gone * 0.25)
    c.globalAlpha = 1 - gone
    windowAt(c, -w * 0.36, -h * 0.34, w * 0.72, h * 0.68, col)
    c.restore()
  },
  window: (c, m, w, h, col) => {
    const grow = (m.part ?? 0) * 30
    const x = (m.move?.[0] ?? 0) * 150
    windowAt(c, w / 2 - 36 - grow / 2 + x, h / 2 - 25 - grow / 3, 72 + grow, 50 + grow * 0.66, col)
  },
  none: (c, m, w, h, col) => {
    cursor(c, w / 2 - 22, h / 2 - 10, col)
    c.globalAlpha = m.on
    for (const i of [0, 1]) box(c, w / 2 + 6 + i * 9, h / 2 - 8, 5, 18, 2, col.ink)
    c.globalAlpha = 1
  }
}
/** What each gesture does unless the user changes it. */
const USUAL = { point: 'move', pinchIndex: 'left', pinchMiddle: 'right', twoFingers: 'scroll', fist: 'none', palm: 'dictate', one: 'app', three: 'app', four: 'app', thumbSide: 'scroll', thumbUp: 'keys', pinkyLeft: 'desktop', pinkyRight: 'desktop', bothPinch: 'window', wave: 'cancel' }
/** In training a shape is held still, apart from what training asks to move. */
function taught(shape, turning, p) {
  if (turning) return { pose: POSES[shape], on: 1, turn: 22 * wave(p), flip: 180 * during(p, 0.3, 0.9, 0.22) }
  if (shape === 'point') return { pose: pointing(p, 1), on: 1 } // training asks for the whole gap
  if (shape === 'thumb') return { pose: POSES.thumb, on: 1, turn: wave(p) * 42 }
  return held(shape)(p)
}

/** One picture, `p` of the way through the movement. The options are described in hand.d.ts. */
export function draw(canvas, options, p) {
  const { gesture, shape, turning, icon, label, side = 'right', back = false, effect = USUAL[gesture] } = options
  const [W, H] = icon ? [100, 100] : [320, 200]
  const ratio = globalThis.devicePixelRatio || 1
  const [w, h] = [Math.round((canvas.clientWidth || W) * ratio), Math.round((canvas.clientHeight || H) * ratio)]
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
  const c = canvas.getContext('2d')
  const style = getComputedStyle(canvas)
  const ink = style.color
  const col = { ink, skin: style.getPropertyValue('--hand-fill').trim() || '#ffffff', soft: style.getPropertyValue('--hand-soft').trim() || '#d4d4d4' }
  const scale = Math.min(w / W, h / H)
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.clearRect(0, 0, w, h)
  c.setTransform(scale, 0, 0, scale, (w - W * scale) / 2, (h - H * scale) / 2)

  const m = shape ? taught(shape, turning, p) : gesture === 'palm' && effect === 'move' ? palmSteering(p) : MOVES[gesture](p)
  const hand = (which, x, y, size) => {
    const [dx, dy] = (!icon && m.move) || [0, 0]
    const part = (m.part ?? 0) * (which === 'left' ? -9 : 9)
    // A thumbs up from behind is the other hand's, seen from the back.
    const swap = m.swap && !back
    const [turn, flip] = m.swap && back ? [-m.turn, 180] : [m.turn ?? 0, (m.flip ?? 0) + (back ? 180 : 0)]
    drawHand(c, m.pose, { at: [x + dx * size + part, y - dy * size], size, side: swap ? (which === 'left' ? 'right' : 'left') : which, turn, flip, line: icon ? 2.8 : undefined, ...col })
  }
  const pair = (x, y, size) => {
    hand('left', x, y, size)
    hand('right', W - x, y, size)
  }
  const screen = (x, y, sw, sh) => {
    box(c, x, y, sw, sh, 12, col.skin)
    c.save()
    c.beginPath()
    c.roundRect(x, y, sw, sh, 12)
    c.clip()
    c.translate(x, y)
    EFFECTS[effect]?.(c, m, sw, sh, col, p, label)
    c.restore()
    box(c, x, y, sw, sh, 12, null, ink)
  }
  const both = gesture === 'bothPinch'
  if (shape) pair(80, 118, 62)
  else if (icon) both ? pair(27, 62, 31) : hand(side, 50, 66, 41)
  else if (both) {
    screen(W / 2 - 66, 34, 132, 100)
    pair(50, 122, 52)
  } else {
    const right = side === 'right'
    screen(right ? 12 : W - 148, 46, 136, 106)
    hand(side, right ? 246 : W - 246, 118, 64)
  }
}

/** Plays on a canvas until the returned function is called. Rests while it is out of sight. */
export function play(canvas, options) {
  const { gesture, shape, turning, icon } = options
  const loop = turning ? 5000 : LOOP[options.effect === 'move' ? 'point' : shape ?? gesture] ?? 3400
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const start = performance.now()
  let frame = 0
  let seen = false
  const step = (now) => {
    const still = icon || calm.matches
    draw(canvas, options, still ? (shape ? 0.5 : STILL[gesture] ?? 0.5) : (Math.max(0, now - start) / loop) % 1)
    frame = seen && !still ? requestAnimationFrame(step) : 0
  }
  const again = () => {
    if (!frame) frame = requestAnimationFrame(step)
  }
  const sight = new IntersectionObserver((entries) => {
    seen = entries.at(-1).isIntersecting
    if (seen) again()
  })
  const theme = new MutationObserver(again)
  sight.observe(canvas)
  theme.observe(document.documentElement, { attributeFilter: ['data-theme'] })
  calm.addEventListener('change', again)
  return () => {
    sight.disconnect()
    theme.disconnect()
    calm.removeEventListener('change', again)
    cancelAnimationFrame(frame)
  }
}
