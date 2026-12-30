// A note in one file on the Pi. It shows the way each app should save: with the version it read, and never over the changes
// of somebody else.
const PATH = '~/starter.txt'
const text = document.querySelector('#text')
const state = document.querySelector('#state')
let version = null // null while there is no file yet
let timer

async function read() {
  if (timer) return // what you type counts more
  try {
    const file = await pi.files.read(PATH)
    version = file.version
    text.value = file.text
    text.readOnly = !file.writable
    state.textContent = file.writable ? 'Saved' : 'You may only read it'
  } catch (error) {
    if (error.kind !== 'missing') return void (state.textContent = error.message)
    version = null
    state.textContent = 'Nothing written yet'
  }
  text.disabled = false
}

async function save() {
  timer = undefined
  try {
    const saved = version === null ? await pi.files.create(PATH, text.value) : await pi.files.write(PATH, text.value, version)
    version = saved.version
    state.textContent = 'Saved'
  } catch (error) {
    // A real app puts the change on top of the new text. See apps/tasks/window/board.ts.
    state.textContent = error.kind === 'changed' ? 'Somebody else changed it. Copy your text, then open this window again' : error.message
  }
  pi.unsaved(false)
}

text.addEventListener('input', () => {
  pi.unsaved(true)
  state.textContent = 'Saving…'
  clearTimeout(timer)
  timer = setTimeout(save, 800)
})
pi.onFront(read)
read()
