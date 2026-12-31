import { learn, speak } from 'kit/language'
import { az } from './az'
import { de } from './de'
import { en } from './en'
import sentences from './said.json'

export const { say } = speak(en, { de, az })
learn(sentences)
