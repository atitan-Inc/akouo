// Types shared by every part of signing to type.

// Points are in square units: y is 0..1 of the picture's height, and x and z are measured in that
// same unit (so x runs 0..1.78 on a wide picture). The tracker does this, so shapes keep their form.
export type Point = [number, number, number] // x across, y down, z relative depth
export interface HandFrame { side: 'left' | 'right'; points: Point[] } // 21 points, MediaPipe order
export interface Frame { t: number; hands: HandFrame[] } // t in ms
export interface Example { frames: number[][] } // STEPS rows of FEATURES numbers
export interface Sign { id: string; text: string; kind: 'sign' | 'letter'; examples: Example[]; createdAt: number; lastUsedAt?: number }
export interface Library { version: 1; signs: Sign[] }
