/** Runs the program of an app on this computer, for ./try. `sample.mjs` of the app may make files for it, say what is in its environment, or send it something. */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { readApp, ROOT } from '../scripts/app.mjs'

const HOME = '/home/pi'
export class Program {
  constructor(id) {
    this.app = readApp(id)
    this.from = path.join(ROOT, 'apps', id)
    this.room = path.join(ROOT, 'dist/try', id)
    this.home = path.join(this.room, 'home')
    this.data = path.join(this.room, 'data')
    for (const folder of [this.home, this.data]) fs.mkdirSync(folder, { recursive: true })
    console.log('Builds the program…')
    const rust = ['/opt/homebrew/opt/rustup/bin', '/usr/local/opt/rustup/bin'].filter(fs.existsSync)
    execFileSync('cargo', ['build', '--locked', '--quiet'], { cwd: path.join(this.from, 'pi'), stdio: 'inherit', env: { ...process.env, PATH: [...rust, process.env.PATH].join(':') } })
    this.file = path.join(this.from, 'pi/target/debug', id)
    const sample = path.join(this.from, 'sample.mjs')
    this.sample = fs.existsSync(sample) ? import(sample) : Promise.resolve({})
    this.ready = this.sample.then(async (s) => { await s.files?.(this.home); Object.assign(this.env, s.env) })
    this.env = { PATH: process.env.PATH, DATA: this.data, PORT: String(this.app.service?.port ?? ''), OWNER: String(process.getuid?.() ?? '') }
    process.on('exit', () => this.child?.kill())
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0))
  }

  start({ name, data = {}, file }) {
    const args = this.app.type === 'service' ? ['window'] : file ? [path.join(this.home, path.relative(HOME, file))] : []
    const child = spawn(this.file, args, { env: this.env, stdio: ['pipe', 'pipe', 'pipe'] })
    child.stderr.on('data', (d) => process.stderr.write(d))
    child.stdin.on('error', () => {})
    child.stdin.write(`${JSON.stringify({ ...data, do: name })}\n`)
    return child
  }

  get state() {
    return { running: !!this.child, problem: null, addresses: [`http://127.0.0.1:${this.app.service?.port}`], ...(this.app.service?.copies && { instances: { up: this.child ? 1 : 0, all: 1 } }) }
  }

  async answer(what, request, response) {
    await this.ready
    if (what.startsWith('take?')) {
      const name = path.basename(new URLSearchParams(what.slice(5)).get('name') ?? '').replace(/^\.+/, '') || 'file'
      await pipeline(request, fs.createWriteStream(path.join(this.home, name)))
      response.writeHead(200, { 'Content-Type': 'application/json' })
      return void response.end(JSON.stringify({ path: `${HOME}/${name}` }))
    }
    let text = ''
    for await (const part of request) text += part
    const wish = text ? JSON.parse(text) : {}
    const send = (value) => { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)) }
    if (what.startsWith('text?')) {
      const file = path.join(this.home, path.basename(new URLSearchParams(what.slice(5)).get('name') ?? ''))
      return send(fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(file, 'utf8') : null) // it may be a folder
    }
    if (what === 'files') return send(fs.readdirSync(this.home).filter((f) => !/-(wal|shm|journal)$/.test(f)).sort().map((f) => `${HOME}/${f}`))
    if (what === 'ask') {
      const child = this.start(wish)
      if (this.app.type !== 'service') child.stdin.end()
      let says = ''
      for await (const part of child.stdout) says += part
      return send(says ? JSON.parse(says) : { error: { kind: 'other', message: 'The program gave no answer' } })
    }
    if (what === 'save') {
      const child = this.start(wish)
      child.stdin.end()
      const [out, why] = [[], []]
      child.stdout.on('data', (d) => out.push(d))
      child.stderr?.on('data', (d) => why.push(d))
      const code = await new Promise((done) => child.on('close', done))
      if (code === 0) { response.writeHead(200, { 'Content-Type': 'text/csv' }); return void response.end(Buffer.concat(out)) }
      response.writeHead(400, { 'Content-Type': 'application/json' })
      return void response.end(Buffer.concat(why))
    }
    if (what === 'follow') {
      const child = this.start(wish)
      response.writeHead(200, { 'Content-Type': 'text/plain' })
      response.on('close', () => child.stdin.end())
      return void child.stdout.pipe(response)
    }
    if (what === 'service') {
      if (wish.to === 'start' && !this.child) {
        const child = (this.child = spawn(this.file, [], { env: this.env, stdio: 'inherit' }))
        child.on('exit', () => { if (this.child === child) this.child = null })
        await new Promise((done) => setTimeout(done, 400))
      }
      if (wish.to === 'stop') { this.child?.kill(); this.child = null }
      return send({ ok: this.state })
    }
    if (what === 'sample') {
      const { secret } = this.child ? await new Promise((done) => { const c = this.start({ name: 'state' }); let t = ''; c.stdout.on('data', (d) => (t += d)); c.on('close', () => done(JSON.parse(t).ok)) }) : {}
      if (secret) await (await this.sample).send?.(`${this.state.addresses[0]}/${secret}`)
      return send({ ok: null })
    }
    response.writeHead(404).end()
  }
}
