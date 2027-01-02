#!/usr/bin/env node
/** Packs the libraries of others that open PDF, Word and Excel files, into pi/web/vendor. Bulud loads each only when somebody
 * opens such a file, and all of them run in the browser. Run it after a change here: npm ci && node pack.mjs */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const here = import.meta.dirname
const to = path.join(here, '../pi/web/vendor')
const from = (name) => path.join(here, 'node_modules', name)
fs.rmSync(to, { recursive: true, force: true })
fs.mkdirSync(to, { recursive: true })
const pack = (name) => build({
  entryPoints: [path.join(here, `${name}.js`)], outfile: path.join(to, `${name}.js`), bundle: true, minify: true, format: 'esm', platform: 'browser', target: ['chrome109', 'safari16', 'firefox115'],
  // the settings of this repository put Preact in the place of React, for the windows of the apps
  tsconfigRaw: '{}',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '"file:///"' }, loader: { '.woff2': 'empty', '.svg': 'dataurl', '.gif': 'dataurl', '.png': 'dataurl' }, legalComments: 'none', logLevel: 'error',
})
await Promise.all(['word', 'sheet', 'pdf', 'pdf-change'].map(pack))
fs.copyFileSync(from('@eigenpal/docx-editor-react/dist/styles.css'), path.join(to, 'word.css'))
fs.copyFileSync(from('@ironcalc/wasm-xlsx/wasm_bg.wasm'), path.join(to, 'sheet.wasm'))
// Of a file that comes in parts, pdf.js reads the beginning of every page before it shows the first one. On a slow network that takes
// as long as the whole file. If an update of pdf.js moves these places, this stops, so that nobody loses the change unseen.
let worker = fs.readFileSync(from('pdfjs-dist/legacy/build/pdf.worker.mjs'), 'utf8')
for (const [old, now] of [
  ['await this.ensureDoc("checkLastPage", [recoveryMode]);', 'if (!this.streamManager || recoveryMode) await this.ensureDoc("checkLastPage", [recoveryMode]);'],
  ['if (currentNode === this.toplevelPagesDict && lastKid instanceof Ref', 'if (!this.pdfManager.streamManager && currentNode === this.toplevelPagesDict && lastKid instanceof Ref'],
]) {
  if (worker.split(old).length !== 2) throw new Error(`pdf.js is different now, look at this change again: ${old}`)
  worker = worker.replace(old, () => now)
}
await build({ stdin: { contents: worker, resolveDir: from('pdfjs-dist/legacy/build'), sourcefile: 'pdf.worker.mjs' }, outfile: path.join(to, 'pdf-worker.js'), bundle: true, minify: true, format: 'esm', target: ['chrome109', 'safari16', 'firefox115'], external: ['module', 'fs', 'url'], legalComments: 'none', logLevel: 'error' })
// for scanned pages, and for the fonts that a file only names
for (const n of ['jbig2', 'openjpeg', 'qcms_bg']) fs.copyFileSync(from(`pdfjs-dist/wasm/${n}.wasm`), path.join(to, `${n}.wasm`))
for (const n of fs.readdirSync(from('pdfjs-dist/standard_fonts'))) if (/\.(pfb|ttf)$/.test(n)) fs.copyFileSync(from(`pdfjs-dist/standard_fonts/${n}`), path.join(to, n))

// whose they are
const own = ['@eigenpal/docx-editor-react', '@eigenpal/docx-editor-core', '@eigenpal/docx-editor-i18n', '@ironcalc/wasm-xlsx', 'pdfjs-dist', '@cantoo/pdf-lib', 'react', 'react-dom']
const texts = own.map((name) => {
  const { version, license } = JSON.parse(fs.readFileSync(from(`${name}/package.json`), 'utf8'))
  const files = fs.readdirSync(from(name)).filter((f) => /^(licen[cs]e|notice)/i.test(f) && !/apache/i.test(f))
  const changed = name === 'pdfjs-dist' ? 'Changed for Bulud: of a file that comes in parts, the worker does not read every page before it shows the first one.\n\n' : ''
  return `==== ${name} ${version}, ${license}\n\n${changed}${files.map((f) => fs.readFileSync(from(`${name}/${f}`), 'utf8').trim()).join('\n\n')}\n`
})
const fonts = fs.readdirSync(from('pdfjs-dist/standard_fonts')).filter((f) => f.startsWith('LICENSE')).concat().map((f) => `==== fonts of pdfjs-dist, ${f}\n\n${fs.readFileSync(from(`pdfjs-dist/standard_fonts/${f}`), 'utf8').trim()}\n`)
const wasm = fs.readdirSync(from('pdfjs-dist/wasm')).filter((f) => /^LICENSE_(JBIG2|OPENJPEG|QCMS|PDFJS_(JBIG2|OPENJPEG|QCMS))$/.test(f)).map((f) => `==== pdfjs-dist/wasm, ${f}\n\n${fs.readFileSync(from(`pdfjs-dist/wasm/${f}`), 'utf8').trim()}\n`)
fs.writeFileSync(path.join(to, 'LICENSES.md'), [...texts, ...fonts, ...wasm].join('\n'))
fs.copyFileSync(from('@ironcalc/wasm-xlsx/THIRD-PARTY-NOTICES.md'), path.join(to, 'LICENSES-sheet.md'))
const zlib = createRequire(import.meta.url)('node:zlib')
let all = 0
for (const f of fs.readdirSync(to).sort()) { const b = fs.readFileSync(path.join(to, f)); const z = zlib.gzipSync(b, { level: 9 }).length; if (!f.endsWith('.md')) all += z; console.log(f.padEnd(32), String(b.length).padStart(9), String(z).padStart(9)) }
console.log('packed together', all)
