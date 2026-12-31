import { learn } from 'kit/language'
import { speakRich } from 'kit/rich'
import { az } from './az'
import { de } from './de'
import { en } from './en'
import sentences from './said.json'

export const { say, rich } = speakRich(en, { de, az })
learn(sentences)
