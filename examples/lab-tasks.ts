import { clockCard, clockProblem, galleryCard, galleryProblem } from '../src/modeling'
import trailCard from './trail/verified.json'
import { trailProblem } from './trail/check'
export const tasks = {
  gallery: { problem: galleryProblem, card: galleryCard },
  clock: { problem: clockProblem, card: clockCard },
  trail: { problem: trailProblem, card: trailCard },
}
