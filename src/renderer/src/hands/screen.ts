// Draws the hand mouse over the screen: finger dots around the cursor and an outline on what it will snap to.
import type { HandsView } from '@shared/hands/messages'

const COLORS = { move: '#32ade6', press: '#34c759', menu: '#ff9500', scroll: '#af52de', window: '#ff2d55', rest: '#8e8e93' }
const canvas = document.querySelector('canvas')!
const ctx = canvas.getContext('2d')!
let view: HandsView | null = null
let waiting = false

function dot(x: number, y: number, r: number, color: string) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = 'rgb(255 255 255 / 0.9)' // shows on any background
  ctx.stroke()
}

function ring(x: number, y: number, r: number, color: string, width = 3) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.stroke()
}

function draw() {
  waiting = false
  const ratio = window.devicePixelRatio
  const [w, h] = [Math.round(innerWidth * ratio), Math.round(innerHeight * ratio)]
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, innerWidth, innerHeight)
  if (!view) return
  const { cursor: [x, y], target, push: [px, py], fingers, doing } = view
  const color = COLORS[doing]
  if (target) {
    ctx.beginPath()
    ctx.roundRect(target[0] - 4, target[1] - 4, target[2] + 8, target[3] + 8, 7)
    ctx.fillStyle = 'rgb(50 173 230 / 0.12)'
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = COLORS.move
    ctx.stroke()
  }
  if (fingers) {
    // The ring is the center: inside it the cursor is still. Light on dark, so both show on any background.
    for (const [width, color] of [[5, 'rgb(0 0 0 / 0.35)'], [2.5, 'rgb(255 255 255 / 0.85)']] as const) {
      ring(x, y, 12.5, color, width)
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + px, y + py)
      ctx.stroke()
    }
    dot(x + px + fingers[0], y + py + fingers[1], 6, color)
    dot(x + px - fingers[0], y + py - fingers[1], 6, color)
  }
  if (doing === 'press' || doing === 'menu') ring(x, y, 16, color)
  else if (doing === 'scroll') {
    dot(x, y - 16, 5, color)
    dot(x, y + 16, 5, color)
  } else if (doing === 'window') {
    ctx.beginPath()
    ctx.roundRect(x - 15, y - 11, 30, 22, 5)
    ctx.lineWidth = 3
    ctx.strokeStyle = color
    ctx.stroke()
  } else if (doing === 'rest') ring(x, y, 9, color)
}

window.akouo.hands.onView((v) => {
  view = v
  if (!waiting) requestAnimationFrame(draw)
  waiting = true
})
