// The system's own idea of whether there is a network. Instant: nothing is sent to find out.
import { net } from 'electron'

export type IsOnline = () => boolean

export const systemOnline: IsOnline = () => {
  try {
    return net.isOnline()
  } catch {
    return true // outside Electron (tests) there is nothing to ask
  }
}
