import type { Quality } from './quality.ts'

/** Every model's pictures: how many, and their full size (written by tools/assets/props.mjs; a test compares it with the files). */
export const PROP_PICTURES = {
  barchair: [3, 1024],
  barrel: [3, 1024],
  bergere: [3, 1024],
  boombox: [5, 1024],
  brassvase: [3, 512],
  bust: [3, 512],
  cabinet: [7, 1024],
  candles: [14, 512],
  chandelier: [4, 1024],
  chess: [9, 512],
  chesterfield: [3, 1024],
  clock: [4, 1024],
  crate: [3, 1024],
  dartboard: [3, 1024],
  extinguisher: [9, 512],
  fan: [5, 512],
  lounge: [3, 1024],
  mantelclock: [4, 512],
  mirror: [3, 512],
  oildrum: [3, 1024],
  'painting-tall': [6, 1024],
  'painting-wide': [6, 1024],
  'plant-tall': [6, 1024],
  'plant-wide': [6, 1024],
  pubtable: [3, 1024],
  register: [5, 1024],
  stool: [3, 1024],
  tv: [3, 1024],
  walllamp: [7, 512],
  woodstool: [3, 512],
  worklamp: [5, 1024],
} as const
export type PropName = keyof typeof PROP_PICTURES

/** The models each room asks for, so their files can be fetched before the room is built (a test compares it with the rooms). */
export const ROOM_PROPS: Record<'club' | 'miami' | 'dive', readonly PropName[]> = {
  club: ['barchair', 'bergere', 'brassvase', 'bust', 'cabinet', 'candles', 'chandelier', 'chess', 'chesterfield', 'clock', 'mantelclock', 'mirror', 'painting-tall', 'painting-wide', 'plant-tall', 'pubtable'],
  miami: ['brassvase', 'lounge', 'plant-wide'],
  dive: ['barrel', 'boombox', 'crate', 'dartboard', 'extinguisher', 'fan', 'oildrum', 'register', 'stool', 'tv', 'walllamp', 'woodstool', 'worklamp'],
}
/** Only from the high level up (`heavy` in the rooms). */
export const HEAVY_PROPS: readonly PropName[] = ['barchair', 'plant-wide']

/** Medium (phones) takes the pictures at half their size. */
export const halfSize = (q: Quality): boolean => q === 'low' || q === 'medium'

/** The files of a model, paths relative to the page. */
export function propFiles(name: PropName, half: boolean): string[] {
  const [n, size] = PROP_PICTURES[name]
  const dir = `assets/prop/${name}/`
  return [`${dir}${name}.gltf`, `${dir}${name}.bin`, ...Array.from({ length: n }, (_, i) => `${dir}${i}-${half ? size / 2 : size}.webp`)]
}
