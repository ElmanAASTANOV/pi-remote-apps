/** Builds apps into dist: node scripts/build.mjs [id …]. The same source always gives the same bytes. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { build, context } from 'esbuild'
import { allApps, harmless, hasProgram, LIMITS, readApp, ROOT } from './app.mjs'

export const DIST = path.join(ROOT, 'dist')
const PLAIN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/
const KINDS = ['.html', '.js', '.css', '.json', '.svg', '.png', '.jpg', '.webp', '.woff2']
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Puts main.ts or main.tsx and all it brings into main.js and main.css. Everything else is taken as it is. */
export function bundle(from, to, watch) {
  const main = ['main.tsx', 'main.ts'].map((f) => path.join(from, f)).find(fs.existsSync)
  if (!main) return null
  const how = {
    entryPoints: { main }, outdir: to, bundle: true, minify: !watch, format: 'iife', target: ['es2022', 'safari16', 'chrome96'], charset: 'utf8', legalComments: 'none', logLevel: 'warning',
    alias: { kit: path.join(ROOT, 'kit/kit.ts'), 'kit/language': path.join(ROOT, 'kit/language.ts'), 'kit/rich': path.join(ROOT, 'kit/rich.ts'), 'kit/kit.css': path.join(ROOT, 'kit/kit.css'), 'kit/parts': path.join(ROOT, 'kit/parts.tsx'), 'kit/parts.css': path.join(ROOT, 'kit/parts.css'), react: 'preact/compat', 'react-dom': 'preact/compat' }, nodePaths: [path.join(ROOT, 'node_modules')], jsx: 'automatic', jsxImportSource: 'preact',
  }
  return watch ? context(how) : build(how)
}

/**
 * Takes what is for a dark screen into a file of its own, dark.css. The user can choose dark in Pi Remote alone, and then the
 * page has to be dark although the system is not. So the kit says when that file counts.
 */
export function takeDark(files) {
  const START = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{/g
  let dark = ''
  for (const [name, bytes] of files) {
    if (!name.endsWith('.css')) continue
    let css = bytes.toString('utf8'), rest = '', from = 0
    for (let m; (START.lastIndex = from, (m = START.exec(css))); ) {
      let at = m.index + m[0].length, deep = 1, quote = ''
      for (; deep && at < css.length; at++) {
        const c = css[at]
        if (quote) { if (c === '\\') at++; else if (c === quote) quote = '' }
        else if (c === '"' || c === "'") quote = c
        else if (c === '/' && css[at + 1] === '*') at = css.indexOf('*/', at + 2) + 1
        else deep += c === '{' ? 1 : c === '}' ? -1 : 0
      }
      rest += css.slice(from, m.index)
      dark += css.slice(m.index + m[0].length, at - 1) + '\n'
      from = at
    }
    if (from) files.set(name, Buffer.from(rest + css.slice(from)))
  }
  files.set('dark.css', Buffer.from(dark))
}

/** All files of a window, by their name below it. */
export async function windowFiles(from, watch = false) {
  const to = fs.mkdtempSync(path.join(fs.mkdirSync(DIST, { recursive: true }) ?? DIST, '.window-'))
  try {
    const files = new Map()
    const add = (folder, below = '') => {
      for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
        const name = below + e.name
        if (e.isDirectory()) add(path.join(folder, e.name), `${name}/`)
        else if (KINDS.includes(path.extname(e.name))) files.set(name, fs.readFileSync(path.join(folder, e.name)))
      }
    }
    const made = await bundle(from, to, false)
    if (made) {
      // What went into main.js and main.css is not needed a second time.
      const html = fs.readFileSync(path.join(from, 'index.html'))
      files.set('index.html', html)
      if (fs.existsSync(path.join(from, 'files'))) add(path.join(from, 'files'), 'files/')
      add(to)
    } else {
      add(from)
      const kit = await build({ stdin: { contents: "import { pi } from 'kit'; window.pi = pi", resolveDir: ROOT }, bundle: true, minify: !watch, write: false, format: 'iife', target: ['es2022', 'safari16', 'chrome96'], alias: { kit: path.join(ROOT, 'kit/kit.ts') } })
      files.set('kit.js', Buffer.from(kit.outputFiles[0].contents))
      files.set('kit.css', fs.readFileSync(path.join(ROOT, 'kit/kit.css')))
    }
    takeDark(files)
    return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)))
  } finally {
    fs.rmSync(to, { recursive: true })
  }
}

/** Belongs to exactly these files. Pi Remote counts it in the same way, see src-tauri/src/store.rs there. */
export function sumOf(files) {
  const all = createHash('sha256')
  for (const [name, bytes] of files) all.update(`${name}\n${bytes.length}\n`).update(bytes)
  return all.digest('hex')
}

/** The one file that the Pi may run. */
export const PROGRAM = 'program'

function tar(files) {
  const parts = []
  for (const [name, bytes] of files) {
    const head = Buffer.alloc(512)
    head.write(name, 0, 100)
    const put = (n, at, length) => head.write(`${n.toString(8).padStart(length - 1, '0')}\0`, at, length)
    put(name === PROGRAM ? 0o755 : 0o644, 100, 8); put(0, 108, 8); put(0, 116, 8); put(bytes.length, 124, 12); put(0, 136, 12)
    head.write('        ', 148); head.write('0', 156); head.write('ustar\x0000', 257, 'latin1')
    head.write(`${head.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148, 8)
    parts.push(head, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512))
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)])
}

function keep(name, bytes, end = '') {
  const file = `${name}-${sha(bytes).slice(0, 8)}${end}`
  fs.writeFileSync(path.join(DIST, file), bytes)
  return { name: file, size: bytes.length, sha256: sha(bytes) }
}

/** The program of an app for one kind of Pi, as scripts/build-pi made it. */
function programOf(id, from, chip) {
  const file = path.join(from, `pi/dist/${id}-${chip}`)
  if (!fs.existsSync(file)) throw new Error(`${id}: ${path.relative(ROOT, file)} is not built. Run scripts/build-pi ${id}`)
  const bytes = fs.readFileSync(file)
  if (bytes.length > LIMITS.program) throw new Error(`${id}: ${chip} is larger than ${LIMITS.program / 1e6} MB`)
  if (bytes.readUInt16LE(18) !== (chip === 'arm' ? 40 : 183)) throw new Error(`${id}: ${chip} is built for another chip`)
  return bytes
}
const CHIPS = ['arm', 'arm64']

/** Gives what the list says about the app. */
export async function buildApp(id) {
  const { from, wrong, changes, texts, pictures, ...app } = readApp(id)
  if (wrong.length) throw new Error(`${id}: ${wrong.join('; ')}`)
  const entry = { id, name: app.name, about: app.about, version: app.version, type: app.type, 'pi-remote': app['pi-remote'], needs: app.needs, may: app.may, ...(app.window && { window: app.window }), ...(app.opens && { opens: app.opens }), ...(app.service && { service: app.service }), icon: app.icon }
  // Only the Store needs these, so they are not on the Pi. Pi Remote gets a picture when somebody looks at the app.
  const shown = { color: app.color, points: app.points, pictures: Object.fromEntries(Object.entries(pictures).map(([look, bytes]) => [look, keep(`${id}-${app.version}-${look}`, bytes, '.webp')])) }
  if (app.type === 'system') {
    const files = Object.fromEntries(CHIPS.map((chip) => [chip, keep(`${id}-${app.version}-${chip}`, programOf(id, from, chip))]))
    return { ...entry, ...shown, changes, texts, files }
  }
  const files = await windowFiles(path.join(from, 'window'))
  for (const [name, bytes] of files) {
    if (!name.split('/').every((part) => PLAIN.test(part)) || name.length > 90) throw new Error(`${id}: ${name} has to have a plainer name`)
    if (!harmless(name, bytes.toString('utf8'))) throw new Error(`${id}: ${name} may link only to stylesheets, written as <link rel="stylesheet" href="main.css">`)
  }
  const size = [...files.values()].reduce((sum, b) => sum + b.length, 0)
  if (size > LIMITS.window) throw new Error(`${id}: the window has ${(size / 1e6).toFixed(1)} MB, and ${LIMITS.window / 1e6} is the most`)
  if (files.size > LIMITS.files) throw new Error(`${id}: the window has ${files.size} files, and ${LIMITS.files} is the most`)
  const sum = sumOf(files)
  // One line, so that the Pi can say with `cat` what is installed.
  const about = Buffer.from(`${JSON.stringify({ ...entry, sum })}\n`)
  const all = new Map([['app.json', about], ...[...files].map(([name, bytes]) => [`window/${name}`, bytes])])
  const pack = (name, files) => keep(name, gzipSync(tar(files), { level: 9 }), '.tar.gz')
  const packed = hasProgram(app)
    ? Object.fromEntries(CHIPS.map((chip) => [chip, pack(`${id}-${app.version}-${chip}`, new Map([...all, [PROGRAM, programOf(id, from, chip)]]))]))
    : { all: pack(`${id}-${app.version}`, all) }
  return { ...entry, ...shown, sum, changes, texts, files: packed }
}

if (process.argv[1] === import.meta.filename) {
  fs.mkdirSync(DIST, { recursive: true })
  const wanted = process.argv.slice(2)
  // `try` holds the samples of ./try, which may be running.
  for (const f of fs.readdirSync(DIST)) if (f !== 'try' && (!wanted.length || f.startsWith('.window-'))) fs.rmSync(path.join(DIST, f), { recursive: true })
  const apps = []
  for (const id of wanted.length ? wanted : allApps()) {
    const app = await buildApp(id)
    apps.push(app)
    console.log(`${id} ${app.version}  ${Object.values(app.files).map((f) => `${f.name} (${Math.round(f.size / 1000)} kB)`).join(', ')}`)
  }
  fs.writeFileSync(path.join(DIST, 'apps.json'), JSON.stringify(apps, null, 1))
}
