// Types shared by every part of signing to type.

export type Point = [number, number, number] // x, y in 0..1 of the picture, z relative depth
export interface HandFrame { side: 'left' | 'right'; points: Point[] } // 21 points, MediaPipe order
export interface Frame { t: number; hands: HandFrame[] } // t in ms
export interface Example { frames: number[][] } // STEPS rows of FEATURES numbers
export interface Sign { id: string; text: string; kind: 'sign' | 'letter'; examples: Example[]; createdAt: number; lastUsedAt?: number }
export interface Library { version: 1; signs: Sign[] }
