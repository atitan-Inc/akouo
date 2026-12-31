// Puts the hand tracker's files where the app can load them without the internet:
// src/renderer/public/mediapipe/ (copied into the built app). Run by `npm install`.
// A failed download only warns, so installing still works; run it again with `npm run setup:hands`.
// With --strict (release builds) a missing file is an error.
//
// @mediapipe/tasks-vision is pinned to exactly 0.10.35 in package.json: versions from 1.0.0 on send
// usage metrics to Google, and signing must not send anything. Check that before changing it.
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'src/renderer/public/mediapipe')
const model = join(out, 'hand_landmarker.task')
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'
// What the app loads: one pair for most computers, one for those without SIMD. The package's
// vision_wasm_module_internal files are for another way of loading it, which akouo doesn't use.
const PROGRAM = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']

try {
  const wasm = join(root, 'node_modules/@mediapipe/tasks-vision/wasm')
  mkdirSync(join(out, 'wasm'), { recursive: true })
  for (const name of PROGRAM) copyFileSync(join(wasm, name), join(out, 'wasm', name))
  // copied by earlier versions of this script
  for (const ext of ['js', 'wasm']) rmSync(join(out, 'wasm', `vision_wasm_module_internal.${ext}`), { force: true })

  if (!existsSync(model)) {
    const res = await fetch(MODEL_URL, { signal: AbortSignal.timeout(120_000) })
    if (!res.ok) throw new Error(`the download answered ${res.status}`)
    // Written under another name first, so a half-written file is never taken for the model.
    writeFileSync(`${model}.part`, Buffer.from(await res.arrayBuffer()))
    renameSync(`${model}.part`, model)
  }
} catch (e) {
  console.warn(`Hand tracker not set up (${e.message}). Signing won't work until you run: npm run setup:hands`)
}

if (process.argv.includes('--strict')) {
  const needed = [model, ...PROGRAM.map((name) => join(out, 'wasm', name))]
  const missing = needed.filter((file) => !existsSync(file))
  if (missing.length) {
    console.error(`Hand tracker files are missing:\n  ${missing.join('\n  ')}`)
    process.exit(1)
  }
}
