import { speakRich } from 'kit/rich'
import { az } from './az'
import { de } from './de'
import { en } from './en'

export const { say, rich } = speakRich(en, { de, az })
