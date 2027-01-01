/** Reads the folder of an app and says what is wrong with it. `./check` and the build use the same rules as Pi Remote. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'smol-toml'

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const APPS = path.join(ROOT, 'apps')
/** Pi Remote has these itself. */
const TAKEN = ['files', 'monitor', 'settings', 'services', 'terminal', 'editor', 'store', 'web', 'names', 'schedule', 'logs', 'backup', 'trash']
export const idOk = (id) => /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(id)
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export const numbers = (version) => VERSION.exec(version).slice(1).map(Number)
export const isOlder = (a, b) => { const [x, y] = [numbers(a), numbers(b)]; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] < y[i] }

/** Ours, and no others may use the type `system`. */
const SYSTEM = ['stoker', 'flue']
const TYPES = ['window', 'tool', 'service', 'system']
/** What an app is for. Pi Remote has their names, see src/shop.ts there. One that it does not know shows only under all apps. */
const CATEGORIES = ['services', 'productivity', 'developer', 'games']
/** Those with a window, and those with a program of their own for each processor. */
export const hasWindow = (app) => app.type !== 'system'
export const hasProgram = (app) => app.type !== 'window'
/** The processors a program is built for, and the number each has in the head of a Linux program. `amd64` is Intel and AMD. */
export const CHIPS = { arm: 40, arm64: 183, amd64: 62 }
const MAY = /^(?:(?:read|change):~?\/[^\n]*|people|status)$/
/** The languages of Pi Remote besides English. The Store shows an app in the one that somebody chose there. */
export const LANGUAGES = ['de', 'az']
export const LIMITS = { window: 3_000_000, files: 60, icon: 20_000, picture: 90_000, program: 10_000_000 }

/** A link can look up a name, and so carry data out of the box. The same rule stands in src-tauri/src/closed.rs of Pi Remote. */
export function harmless(name, text) {
  const low = text.toLowerCase()
  if (name.endsWith('.svg')) return !['<link', ':link', '<!doctype', '<!entity', '<script'].some((bad) => low.includes(bad))
  if (name.endsWith('.html')) return low.split('<link').slice(1).every((rest) => /^ rel="stylesheet" href="[a-z0-9._/-]+">/.test(rest))
  return true
}

/** What `changes` says about a version, one line each. */
export function changesOf(text, version) {
  const parts = text.split(/^## /m).slice(1)
  const mine = parts.find((p) => p.split('\n')[0].trim() === version)
  return mine ? mine.split('\n').slice(1).map((l) => l.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean) : null
}

export function readApp(id, from = path.join(APPS, id)) {
  const wrong = []
  const need = (ok, what) => { if (!ok) wrong.push(what) }
  const text = (name) => { try { return fs.readFileSync(path.join(from, name), 'utf8') } catch { wrong.push(`${name} is missing`); return '' } }
  let app = {}
  try { app = parse(text('app.toml')) } catch (e) { wrong.push(`app.toml can't be read: ${e.message.split('\n')[0]}`) }
  const known = ['id', 'name', 'about', 'category', 'version', 'type', 'pi-remote', 'needs', 'may', 'window', 'color', 'points', 'opens', 'service']
  for (const key of Object.keys(app)) need(known.includes(key), `app.toml has “${key}”, which nobody knows`)
  need(idOk(id), 'the name of the folder may have 1 to 40 small letters, digits and dashes')
  need(!TAKEN.includes(id) && !/^g\d+$/.test(id), `Pi Remote has something called ${id} already, so the folder needs another name`)
  need(app.id === id, 'id in app.toml has to be the name of the folder')
  need(typeof app.name === 'string' && app.name.length > 0 && app.name.length <= 24, 'name has to have 1 to 24 letters')
  const aboutOk = (about) => typeof about === 'string' && about.length > 0 && about.length <= 60
  const pointsOk = (points) => Array.isArray(points) && points.length >= 1 && points.length <= 4 && points.every((p) => typeof p === 'string' && p.length > 0 && p.length <= 90)
  need(aboutOk(app.about), 'about has to be one sentence of up to 60 letters')
  need(CATEGORIES.includes(app.category), `category has to be one of: ${CATEGORIES.join(', ')}`)
  need(VERSION.test(app.version ?? ''), 'version has to look like 0.1.0')
  need(VERSION.test(app['pi-remote'] ?? ''), 'pi-remote has to be the oldest version of Pi Remote it works with, such as 0.20.0')
  need(TYPES.includes(app.type), `type has to be one of: ${TYPES.join(', ')}`)
  need(app.type !== 'system' || SYSTEM.includes(id), 'the type system is only for Stoker and Flue')
  need(Array.isArray(app.needs) && app.needs.every((n) => SYSTEM.includes(n)), `needs may list only ${SYSTEM.join(' and ')}`)
  need(Array.isArray(app.may) && app.may.every((m) => typeof m === 'string' && MAY.test(m) && !m.split('/').includes('..')), 'may has something in it that nobody knows. See GUIDE.md')
  need(/^#[0-9a-f]{6}$/.test(app.color ?? ''), 'color has to be the colour of the app, such as #4d5bd1. The Store shows the app on it')
  need(pointsOk(app.points), 'points has to have 1 to 4 lines of up to 90 letters that say what the app is good for')
  if (app.opens !== undefined) need(hasWindow(app) && Array.isArray(app.opens) && app.opens.length >= 1 && app.opens.length <= 10 && app.opens.every((e) => /^[a-z0-9]{1,12}$/.test(e)), 'opens has to list the endings of files that Files opens with the app, such as ["db", "sqlite"]')
  if (app.type === 'service') {
    const { port, memory_limit_mb: most, copies, ...more } = app.service ?? {}
    need(Number.isInteger(port) && port >= 1024 && port <= 65535, 'port of [service] has to be a number from 1024 to 65535')
    need(Number.isInteger(most) && most >= 4 && most <= 256, 'memory_limit_mb of [service] has to be a number from 4 to 256. Stoker starts the program again above it')
    need(copies === undefined || copies === true, 'copies of [service] can only be true. Leave it out for a program that runs only once')
    need(!Object.keys(more).length, `[service] has “${Object.keys(more)[0]}”, which nobody knows`)
    need(app.needs?.includes('stoker'), 'a service runs through Stoker, so needs has to list "stoker"')
    need(id.length <= 28, 'the name of a service may have up to 28 letters, since its user on the Pi is called after it')
  } else need(app.service === undefined, '[service] is only for the type service')
  if (hasProgram(app)) need(fs.existsSync(path.join(from, 'pi/Cargo.toml')), 'pi/Cargo.toml is missing. The program for the Pi is written in Rust')
  if (hasWindow(app)) {
    const size = app.window?.size
    need(Array.isArray(size) && size.length === 2 && size.every((n) => Number.isInteger(n) && n >= 320 && n <= 1400), 'size of [window] has to be two numbers from 320 to 1400')
    need(fs.existsSync(path.join(from, 'window/index.html')), 'window/index.html is missing')
  }
  const icon = text('icon.svg').trim().replace(/\s*\n\s*/g, ' ')
  need(icon.startsWith('<svg') && /viewBox="0 0 64 64"/.test(icon), 'icon.svg has to be a drawing with viewBox="0 0 64 64"')
  need(harmless('icon.svg', icon) && !/\bhref\s*=\s*["'](?!#)|url\((?!["']?#)|<text\b|<image\b/i.test(icon), 'icon.svg may have no text and nothing from outside')
  need(icon.length <= LIMITS.icon, `icon.svg may have up to ${LIMITS.icon / 1000} kB`)
  // How the app looks. The one for a dark screen may be left out.
  const pictures = {}
  for (const [look, name] of [['light', 'picture.webp'], ['dark', 'picture-dark.webp']]) {
    const file = path.join(from, name)
    if (!fs.existsSync(file)) { need(look === 'dark', `${name} is missing. It shows the app in the Store, about 1100 points wide`); continue }
    const bytes = fs.readFileSync(file)
    need(bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP', `${name} is no WebP picture`)
    need(bytes.length <= LIMITS.picture, `${name} may have up to ${LIMITS.picture / 1000} kB`)
    pictures[look] = bytes
  }
  text('README.md')
  const changes = changesOf(text('CHANGES.md'), app.version)
  need(changes?.length, `CHANGES.md needs a part “## ${app.version}” that says what is new`)
  const texts = {}
  if (fs.existsSync(path.join(from, 'texts.toml'))) {
    let said = {}
    try { said = parse(text('texts.toml')) } catch (e) { wrong.push(`texts.toml can't be read: ${e.message.split('\n')[0]}`) }
    const { version, ...all } = said
    need(version === app.version, `texts.toml is for ${version ?? 'no version'}. Translate there what CHANGES.md says about ${app.version}, and raise its version too`)
    for (const [language, it] of Object.entries(all)) {
      const where = `[${language}] in texts.toml`
      if (!LANGUAGES.includes(language)) { wrong.push(`${where} is no language of Pi Remote besides English: ${LANGUAGES.join(', ')}`); continue }
      const extra = Object.keys(it).find((key) => !['about', 'points', 'changes'].includes(key))
      need(!extra, `${where} has “${extra}”, which nobody knows`)
      need(aboutOk(it.about), `about of ${where} has to be one sentence of up to 60 letters`)
      need(pointsOk(it.points) && it.points.length === app.points?.length, `points of ${where} has to have as many lines as in app.toml, of up to 90 letters`)
      need(Array.isArray(it.changes) && it.changes.length === changes?.length && it.changes.every((c) => typeof c === 'string' && c.length > 0), `changes of ${where} has to have as many lines as CHANGES.md for ${app.version}`)
      texts[language] = { about: it.about, points: it.points, changes: it.changes }
    }
  }
  return { ...app, icon, pictures, changes: changes ?? [], texts, from, wrong }
}

export const allApps = () => fs.readdirSync(APPS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
