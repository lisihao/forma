import type { SeatDefinition } from '../../src/motion/contracts'
// World-authored furniture. Positions are the support centres in deck metres.
export const seating: SeatDefinition[] = [
  {
    ref: { objectId: 'window-chair', partId: 'cushion', slot: 'center' },
    title: '窗边椅',
    origin: [1.55, 0.462, -1.65],
    ground: 0,
    yaw: 0.16,
    size: [0.53, 0.46],
    finish: 0x37706c,
  },
  {
    ref: { objectId: 'bay-chair', partId: 'cushion', slot: 'center' },
    title: '观海椅',
    origin: [3.89, 0.493, -1.86],
    ground: 0,
    yaw: -0.61,
    size: [0.57, 0.47],
    finish: 0xac5b3c,
  },
]
