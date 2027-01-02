/**
 * What has to be built and signed. A version that is out never changes.
 *
 *   node scripts/versions.mjs plan <old list>          prints the apps whose version is not out yet
 *   node scripts/versions.mjs join <old list>          takes over the entries of all others into dist/apps.json
 *   node scripts/versions.mjs raised <commit> <commit> fails if an app changed but its version did not
 *
 * The old list is the catalog.json of the Store. It may be missing.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { allApps, hasProgram, hasWindow, isOlder, readApp, ROOT } from './app.mjs'

const [what, ...args] = process.argv.slice(2)
const out = () => (fs.existsSync(args[0]) ? JSON.parse(JSON.parse(fs.readFileSync(args[0], 'utf8')).list).apps : [])

if (what === 'plan' || what === 'join') {
  const old = new Map(out().map((a) => [a.id, a]))
  const now = allApps().map((id) => ({ id, version: readApp(id).version }))
  for (const { id, version } of now) if (old.has(id) && isOlder(version, old.get(id).version)) throw new Error(`${id} ${old.get(id).version} is out already, so ${version} would be a step back`)
  const fresh = now.filter(({ id, version }) => old.get(id)?.version !== version).map((a) => a.id)
  if (what === 'plan') console.log(fresh.join(' '))
  else {
    const file = path.join(ROOT, 'dist/apps.json')
    const built = new Map((fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []).map((a) => [a.id, a]))
    const all = now.map(({ id }) => {
      const app = fresh.includes(id) ? built.get(id) : old.get(id)
      if (!app) throw new Error(`${id} was not built`)
      // Both are told only to the Store, so an app can move to another category or learn a language without a new version.
      const { category, texts } = readApp(id)
      return { ...app, category, texts }
    })
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(all))
    console.log(all.map((a) => `${a.id} ${a.version}${fresh.includes(a.id) ? ', new' : ''}`).join('\n'))
  }
}

if (what === 'raised') {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
  const [from, to] = args
  const changed = git('diff', '--name-only', '--no-renames', from, to).split('\n')
  const tomlAt = (commit, id) => { try { return git('show', `${commit}:apps/${id}/app.toml`) } catch { return '' } }
  const versionAt = (commit, id) => /^version = "(.*)"$/m.exec(tomlAt(commit, id))?.[1]
  // Nor do the category and the translations for the Store, see above.
  const besidesCategory = (commit, id) => tomlAt(commit, id).replace(/^category = .*\n/m, '')
  const [kit, build] = [changed.some((f) => f.startsWith('kit/')), changed.includes('scripts/build.mjs')]
  /** What the build of that commit makes of an app without a program. */
  const builtAt = (commit, id) => {
    const at = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-apps-'))
    try {
      git('worktree', 'add', '--quiet', '--detach', at, commit)
      fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(at, 'node_modules'))
      execFileSync('node', ['scripts/build.mjs', id], { cwd: at, stdio: ['ignore', 'ignore', 'inherit'] })
      return JSON.parse(fs.readFileSync(path.join(at, 'dist/apps.json'), 'utf8'))[0].files.all.sha256
    } finally { git('worktree', 'remove', '--force', at) }
  }
  // Another build may still make the same files. Without a program that is quick to find out.
  const comesOutNew = (id) => hasProgram(readApp(id)) || builtAt(from, id) !== builtAt(to, id)
  let bad = false
  for (const id of allApps()) {
    // Texts, tests and the app for phones don't reach the Pi.
    const mine = changed.filter((f) => f.startsWith(`apps/${id}/`) && !/\.(md|test\.tsx?)$|\/texts\.toml$|\/pi\/tests\/|^apps\/[^/]+\/android\//.test(f) && !(f === `apps/${id}/app.toml` && besidesCategory(from, id) === besidesCategory(to, id)))
    const before = versionAt(from, id)
    if (!before || before !== versionAt(to, id)) continue
    if (mine.length || (hasWindow(readApp(id)) && (kit || (build && comesOutNew(id))))) { bad = true; console.error(`${id} changed (${mine[0] ?? 'the kit or the build'}), but its version is still ${before}. Raise it in app.toml, and say in CHANGES.md what is new.`) }
  }
  process.exit(bad ? 1 : 0)
}
