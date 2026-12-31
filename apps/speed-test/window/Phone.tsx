import { useState } from 'preact/hooks'
import { pi } from 'kit'
import { Icon } from 'kit/parts'
import { Choices, device, diskOf, FEW, headlineOf, Lanes, mbits, mbs, moreOf, Note, Privacy, StartButton, Trouble, useSpeed, whenOf } from './Parts'
import { say } from './texts'

export function Phone() {
  const s = useSpeed()
  const [all, setAll] = useState(false)
  const some = all ? s.tests : s.tests.slice(0, FEW)
  const show = (at: string) => { pi.buzz(); s.choose(at); document.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'smooth' }) }
  return (
    <div className="page">
      <header className="bar"><div className="bar-title"><h1>Speed Test</h1><small>{device}</small></div></header>
      <div className="scroll">
        <h1 className="headline" aria-live="polite">{headlineOf(s)}</h1>
        {s.shown ? <><p className="when">{whenOf(s.shown)}</p><Note key={s.shown.at} test={s.shown} /></> : <p className="when">{say(s.running ? 'running' : 'first.text')}</p>}
        <Trouble s={s} />
        <Lanes s={s} />
        <Choices s={s} />
        <Privacy s={s} />
        {!s.ready ? !s.trouble && <p className="none">{say('reading')}</p> : !s.tests.length ? <p className="none">{say('none')}</p> : (
          <section className="earlier"><h2>{say('earlier')}</h2>
            <ul className="card">{some.map((t) => {
              const disk = diskOf(t)
              const facts = [t.internet && `↓ ${mbits(t.internet.download)}`, t.home && `${say('home')} ${mbits(t.home.speed)}`, disk && `${say('write')} ${mbs(disk.write)}`].filter(Boolean).join(' · ')
              return <li key={t.at} className={t.at === s.shown?.at ? 'on' : ''}><button className="item" aria-current={t.at === s.shown?.at} disabled={s.running} onClick={() => show(t.at)}><b>{t.note || whenOf(t)}</b>{t.note && <small>{whenOf(t)}</small>}<small>{facts}</small></button><button className="icon-button" aria-label={say('more', { when: whenOf(t) })} onClick={(e) => void moreOf(t, e)}><Icon name="dots" size={22} /></button></li>
            })}</ul>
            {some.length < s.tests.length && <button className="text-button" onClick={() => setAll(true)}>{say('showAll', { n: s.tests.length - some.length })}</button>}
          </section>
        )}
      </div>
      <div className="thumb"><StartButton s={s} wide /></div>
    </div>
  )
}
