import type { Same } from 'kit/language'
import type { en } from './en'

export const de: Same<typeof en> = {
  looks: 'Schaut nach Picraft',
  lookAgain: 'Noch einmal nachsehen',
  on: 'Picraft läuft',
  'on.text': 'Alle in deinem Netzwerk können jetzt spielen.',
  off: 'Picraft ist aus',
  'off.text': 'Starte es und spiel im Browser. Deine Welten bleiben erhalten.',
  start: 'Starten',
  stop: 'Stoppen',
  play: 'Im Browser spielen',
  'play.text': 'Öffne diese Adresse an einem Computer mit Maus. Am Telefon geht es noch nicht.',
  address: 'Adresse',
  'address.others': 'Andere Adressen',
  'address.easy': 'Eine einfache Adresse geben',
  'address.another': 'Noch eine Adresse geben',
  'address.easyText': 'Zum Beispiel picraft.local. Dafür braucht es Flue.',
  'note.stop': 'Beim Stoppen wird alles gespeichert. Wer gerade spielt, muss warten, bis du es wieder startest.',
  'note.remove': 'Wenn du Picraft entfernst, gehen auch seine Welten.',
}
