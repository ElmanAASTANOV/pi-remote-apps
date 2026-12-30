import { expect, test } from 'vitest'
import { adding, changing, emptyBoard, moving, readBoard, removing, tidy, writeBoard, type Status, type Task } from './tickets'

const FILE = `# Tasks

## To do

- [ ] Put a fan on the Pi @lena
  It reaches 71 °C.

  - 30 mm
    - 5 V
- [ ] Back up the photos

## In progress

- [ ] Move File Sync @"Anna Maria"

## Done

- [x] Turn on the firewall @pi
`
const short = (tasks: Task[]) => tasks.map((t) => `${t.status}: ${t.title}${t.who && ` (${t.who})`}`)
const task = (title: string, more: Partial<Task> = {}): Task => ({ id: 900, title, text: '', status: 'todo', who: '', ...more })

test('reads a board and writes the same file again', () => {
  const doc = readBoard(FILE)
  expect(short(doc.tasks)).toEqual(['todo: Put a fan on the Pi (lena)', 'todo: Back up the photos', 'doing: Move File Sync (Anna Maria)', 'done: Turn on the firewall (pi)'])
  expect(doc.tasks[0]!.text).toBe('It reaches 71 °C.\n\n- 30 mm\n  - 5 V')
  expect(writeBoard(doc)).toBe(FILE)
  expect(writeBoard(readBoard(FILE.replaceAll('\n', '\r\n')))).toBe(FILE.replaceAll('\n', '\r\n'))
})

test('keeps all it does not understand', () => {
  const file = `---\ntags: home\n---\n# My board\nRead me first.\n\n## Ideas\n- [ ] not a task of ours\n  as it is\n\n### More\n\n## Todo\nCall the shop first.\n* [ ] one\n+ [X] two, ticked by hand\n- three\n\n\tits text\n\n## DONE\n- [ ] cleared by hand\n- four\n\n# Later\ntext\n`
  const doc = readBoard(file)
  expect(short(doc.tasks)).toEqual(['todo: one', 'done: two, ticked by hand', 'todo: three', 'todo: cleared by hand', 'done: four'])
  expect(doc.tasks[2]!.text).toBe('its text')
  const out = writeBoard(doc)
  for (const part of ['---\ntags: home\n---\n# My board\nRead me first.\n', '## Ideas\n- [ ] not a task of ours\n  as it is\n\n### More\n', '## Todo\n\nCall the shop first.\n', '# Later\ntext\n']) expect(out).toContain(part)
  expect(out.indexOf('## Todo')).toBeLessThan(out.indexOf('## In progress'))
  expect(out.indexOf('## In progress')).toBeLessThan(out.indexOf('## DONE'))
  expect(writeBoard(readBoard(out))).toBe(out)
})

test('an empty file, and one without our headings, get them', () => {
  const headings = '## To do\n\n## In progress\n\n## Done\n'
  expect(writeBoard(emptyBoard())).toBe(`# Tasks\n\n${headings}`)
  expect(writeBoard(readBoard(''))).toBe(headings)
  expect(writeBoard(readBoard('# Shopping\n- milk\n'))).toBe(`# Shopping\n- milk\n\n${headings}`)
})

test('every title, name and text comes back as it was', () => {
  const titles = ['Write to @lena', 'Write to \\@lena', '@lena', 'mail bob@example.org', 'Ask @lena.', 'Is it #1? [x] yes', '## Done', '- [ ] odd', 'a @"b c"', 'Ünïcode 🙂', 'back\\slash']
  const names = ['', 'pi', 'Anna Maria', 'Mr. X.', 'jürgen', 'a@b']
  const texts = ['', 'one', '## Done\n- [ ] no task\n\n\n    deep\nlast', '\ttab\nx'.trim(), '```\n# code\n```']
  for (const title of titles) for (const who of names) for (const text of texts) for (const status of ['todo', 'doing', 'done'] as Status[]) {
    const t = task(title, { who, text, status })
    const [back, ...others] = readBoard(writeBoard({ ...emptyBoard(), tasks: [t] })).tasks
    expect({ ...back, id: 900 }).toEqual(t)
    expect(others).toEqual([])
  }
  expect(tidy(task(' two\n lines ', { who: ' "Bob"\n', text: '\n a\r\nb \n' }))).toMatchObject({ title: 'two lines', who: 'Bob', text: 'a\nb' })
})

test('a change also fits a board that somebody else changed', () => {
  const mine = readBoard(FILE)
  const [fan, photos, , wall] = mine.tasks as [Task, Task, Task, Task]
  const theirs = readBoard(FILE.replace('- [ ] Back up the photos\n', '').replace('It reaches 71 °C.', 'It reaches 80 °C.').replace('## Done\n', '## Done\n\n- [x] New from them'), mine.tasks)
  expect(theirs.tasks.find((t) => t.title === fan.title)!.id).toBe(fan.id)
  const made = task('Mine')
  const after = [adding(made), moving(fan.id, 'done', wall.id), changing(photos, { text: 'All of them' }), removing(wall.id), moving(12345, 'done', null)].reduce((all, change) => change(all), theirs.tasks)
  expect(short(after)).toEqual(['todo: Back up the photos', 'todo: Mine', 'doing: Move File Sync (Anna Maria)', 'done: New from them', 'done: Put a fan on the Pi (lena)'])
  expect(after.find((t) => t.id === fan.id)!.text).toContain('80 °C')
})

test('moves inside a column and to its end', () => {
  const all = ['a', 'b', 'c'].map((title, i) => task(title, { id: i + 1 }))
  const order = (tasks: Task[]) => tasks.map((t) => t.title).join('')
  expect(order(moving(3, 'todo', 1)(all))).toBe('cab')
  expect(order(moving(1, 'todo', null)(all))).toBe('bca')
  expect(order(moving(1, 'todo', 3)(all))).toBe('bac')
})
