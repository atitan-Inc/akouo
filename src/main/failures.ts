// What Auto has just seen fail. A service and model that failed (an error, too slow, a cut-off or odd
// reply) is left out of Auto's choices for ten minutes, so the next dictations don't wait on it again.
// Kept in memory only; the person's usual service is never left out.
import { fullName, type Skip } from '@shared/auto'

export const SKIP_MS = 10 * 60_000

const failedAt = new Map<string, { skip: Skip; at: number }>()

export function noteFailure(skip: Skip, now = Date.now()): void {
  failedAt.set(`${skip.provider}\n${fullName(skip.provider, skip.model)}`, { skip: { provider: skip.provider, model: skip.model }, at: now })
}

// The services and models Auto leaves out right now.
export function failedJustNow(now = Date.now()): Skip[] {
  for (const [key, { at }] of failedAt) if (now - at >= SKIP_MS) failedAt.delete(key)
  return [...failedAt.values()].map((f) => f.skip)
}

// A key or an address was changed, so everything gets a fresh try.
export function forgetFailures(): void {
  failedAt.clear()
}
