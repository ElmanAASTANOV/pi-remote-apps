import { say } from './texts'

/** The same rule as in pi/src/desk.rs, so that a wrong one is told at once. */
export const wrongWith = (password: string) => (password.length < 8 ? say('password.short') : password.length > 200 ? say('password.long') : null)

const WORDS = 'amber anchor apple autumn bamboo barley basil bridge butter candle canyon cedar cherry cloud clover cobalt comet copper coral cotton delta desert dragon ember falcon feather forest garden garnet ginger glacier granite harbor hazel honey indigo island ivory jasmine kettle ladder lagoon lantern lemon lilac linen magnet maple marble meadow mirror mountain nectar nutmeg oasis ocean olive orange orbit orchid paper pearl pepper piano pillow planet plum pocket prairie quartz rabbit raven ribbon river rocket saffron sailor salmon shadow silver sparrow spring summer sunset thunder tiger timber tulip valley velvet violet walnut willow window winter yellow zebra'.split(' ')
/** Five words are easy to type on a TV, and nobody guesses them. */
export function makePassword(): string {
  const random = crypto.getRandomValues(new Uint32Array(5))
  return [...random].map((n) => WORDS[n % WORDS.length]).join('-')
}
