// A note in one file on the Pi. It shows the way each app should save: with the version it read, and never over the changes
// of somebody else.
const PATH = '~/starter.txt'

// Each text in each language of Pi Remote. The user chooses the language there, and `say` gives the texts in it.
const { say } = pi.speak({
  reading: 'Reading…', saving: 'Saving…', saved: 'Saved', none: 'Nothing written yet', only: 'You may only read it', yours: 'Your text',
  changed: 'Somebody else changed it. Copy your text, then open this window again',
}, {
  de: {
    reading: 'Liest …', saving: 'Sichert …', saved: 'Gesichert', none: 'Noch nichts geschrieben', only: 'Du darfst es nur lesen', yours: 'Dein Text',
    changed: 'Jemand anders hat es geändert. Kopier deinen Text und öffne dieses Fenster dann neu',
  },
  az: {
    reading: 'Oxunur…', saving: 'Saxlanılır…', saved: 'Saxlanılıb', none: 'Hələ heç nə yazılmayıb', only: 'Bunu yalnız oxuya bilərsiniz', yours: 'Mətniniz',
    changed: 'Başqa biri onu dəyişib. Mətninizi kopyalayın, sonra bu pəncərəni yenidən açın',
  },
})
const text = document.querySelector('#text')
const state = document.querySelector('#state')
let version = null // null while there is no file yet
let timer
text.setAttribute('aria-label', say('yours'))
state.textContent = say('reading')

async function read() {
  if (timer) return // what you type counts more
  try {
    const file = await pi.files.read(PATH)
    version = file.version
    text.value = file.text
    text.readOnly = !file.writable
    state.textContent = say(file.writable ? 'saved' : 'only')
  } catch (error) {
    if (error.kind !== 'missing') return void (state.textContent = error.message)
    version = null
    state.textContent = say('none')
  }
  text.disabled = false
}

async function save() {
  timer = undefined
  try {
    const saved = version === null ? await pi.files.create(PATH, text.value) : await pi.files.write(PATH, text.value, version)
    version = saved.version
    state.textContent = say('saved')
  } catch (error) {
    // A real app puts the change on top of the new text. See apps/tasks/window/board.ts.
    state.textContent = error.kind === 'changed' ? say('changed') : error.message
  }
  pi.unsaved(false)
}

text.addEventListener('input', () => {
  pi.unsaved(true)
  state.textContent = say('saving')
  clearTimeout(timer)
  timer = setTimeout(save, 800)
})
pi.onFront(read)
read()
