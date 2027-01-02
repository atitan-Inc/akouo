// The hand mouse shortcut does what the on/off switch in Settings does.
import type { HandsSettings } from './map'
import type { HandsStatus } from './messages'

/** What pressing it should change, or 'train' where the switch would open training instead. */
export function pressHandsShortcut(h: HandsSettings, { available, trained }: Pick<HandsStatus, 'available' | 'trained'>): { hands: HandsSettings } | 'train' | 'nothing' {
  if (!available) return 'nothing'
  const on = !(h.enabled && trained) // the switch shows off until akouo has learned the shapes
  return on && !trained ? 'train' : { hands: { ...h, enabled: on } }
}
