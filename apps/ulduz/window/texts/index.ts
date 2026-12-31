import { speak } from 'kit/language'
import { az } from './az'
import { de } from './de'
import { en } from './en'

export const { say } = speak(en, { de, az })
