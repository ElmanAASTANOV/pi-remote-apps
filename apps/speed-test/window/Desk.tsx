import { useState } from 'preact/hooks'
import { Icon } from 'kit/parts'
import { Choices, diskOf, FEW, headlineOf, Lanes, mbits, mbs, moreOf, Note, Privacy, StartButton, Trouble, useSpeed, whenOf, type Speed } from './Parts'
import { say } from './texts'

export function Desk() {
  const s = useSpeed()
  return (
    <div className="page">
      <header className="top">
        <div className="head"><h1 aria-live="polite">{headlineOf(s)}</h1>{s.shown ? <p className="when"><span>{whenOf(s.shown)}</span><Note key={s.shown.at} test={s.shown} /></p> : <p>{say(s.running ? 'running' : 'first.text')}</p>}</div>
        <StartButton s={s} />
      </header>
      <Trouble s={s} />
      <div className="body">
        <Choices s={s} />
        <Privacy s={s} />
        <Lanes s={s} />
        <Earlier s={s} />
      </div>
    </div>
  )
}
function Earlier({ s }: { s: Speed }) {
  const [all, setAll] = useState(false)
  if (!s.ready) return s.trouble ? null : <p className="none">{say('reading')}</p>
  if (!s.tests.length) return <p className="none">{say('none')}</p>
  const some = all ? s.tests : s.tests.slice(0, FEW)
  return (
    <section className="earlier">
      <h2>{say('earlier')}</h2>
      <table>
        <thead><tr><th>{say('when')}</th><th>{say('download')}</th><th>{say('upload')}</th><th>{say('home')}</th><th>{say('write')}</th><th>{say('read')}</th><th /></tr></thead>
        <tbody>{some.map((t) => {
          const disk = diskOf(t)
          return (
            <tr key={t.at} className={t.at === s.shown?.at ? 'on' : ''} onContextMenu={(e) => void moreOf(t, e)}>
              <th scope="row"><button aria-current={t.at === s.shown?.at} disabled={s.running} onClick={() => s.choose(t.at)}><b>{whenOf(t)}</b>{t.note && <small>{t.note}</small>}</button></th>
              <td>{t.internet ? mbits(t.internet.download) : '–'}</td><td>{t.internet ? mbits(t.internet.upload) : '–'}</td><td>{t.home ? mbits(t.home.speed) : '–'}</td><td>{disk ? mbs(disk.write) : '–'}</td><td>{disk ? mbs(disk.read) : '–'}</td>
              <td className="end"><button className="dots" aria-label={say('more', { when: whenOf(t) })} onClick={(e) => void moreOf(t, e)}><Icon name="dots" size={16} /></button></td>
            </tr>
          )
        })}</tbody>
      </table>
      {some.length < s.tests.length && <button className="quiet" onClick={() => setAll(true)}>{say('showAll', { n: s.tests.length - some.length })}</button>}
    </section>
  )
}
