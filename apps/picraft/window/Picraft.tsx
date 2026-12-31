import { useEffect, useState } from 'preact/hooks'
import { pi, toPiError, type ServiceState } from 'kit'
import { CopyButton, Icon } from 'kit/parts'
import { best, isNamed } from './address'
import { say } from './texts'

export function Picraft() {
  const [is, setIs] = useState<ServiceState | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const read = async () => { try { setIs(await pi.service.state()); setWrong(null) } catch (e) { setWrong(toPiError(e).message) } }
  useEffect(() => { const ends = [pi.every(15, read), pi.onFront(() => void read())]; return () => ends.forEach((end) => end()) }, [])
  const turn = async () => {
    setBusy(true)
    try { setIs(await (is!.running ? pi.service.stop() : pi.service.start())); setWrong(null) } catch (e) { setWrong(toPiError(e).message) } finally { setBusy(false) }
  }
  const on = !!is?.running
  const why = wrong ?? (on ? null : is?.problem)
  return (
    <main>
      <img className="land" src="files/land.webp" alt="" />
      {pi.device.phone && <header className="bar"><div className="bar-title"><h1>Picraft</h1></div></header>}
      {!is ? <div className="middle">{why ? <><p className="wrong" role="alert">{why}</p><button className="plain" onClick={read}>{say('lookAgain')}</button></> : <i className="spinner" aria-label={say('looks')} />}</div> : (
        <div className="page">
          <header className="head"><div><h1>{say(on ? 'on' : 'off')}</h1><p>{say(on ? 'on.text' : 'off.text')}</p></div>
            <button className={on ? 'plain' : 'go'} disabled={busy} onClick={turn}>{busy ? <i className="spinner" /> : <Icon name={on ? 'stop' : 'play'} />}{say(on ? 'stop' : 'start')}</button></header>
          {why && <p className="wrong" role="alert">{why}</p>}
          {on && <Play addresses={is.addresses} />}
          <p className="note">{on && `${say('note.stop')} `}{say('note.remove')}</p>
        </div>
      )}
    </main>
  )
}

function Play({ addresses }: { addresses: string[] }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const address = best(addresses, chosen)
  const named = addresses.some(isNamed)
  const more = async (e: MouseEvent) => {
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu(addresses.map((label) => ({ label, on: label === address })), { x: at.left, y: at.bottom + 6, title: say('address') })
    if (n !== null) setChosen(addresses[n]!)
  }
  const give = () => { pi.service.address().catch((e) => pi.tell(toPiError(e).message, { bad: true })) }
  return (
    <section>
      <h2>{say('play')}</h2><p>{say('play.text')}</p>
      <div className="address">{addresses.length > 1 && <button className="more" aria-label={say('address.others')} title={say('address.others')} onClick={more}><Icon name="link" size={18} /></button>}<code>{address.replace(/^http:\/\//, '')}</code><CopyButton text={address} name="plain" /></div>
      <div className="easy"><button className="plain" onClick={give}><Icon name="plus" size={16} />{say(named ? 'address.another' : 'address.easy')}</button>{!named && <small>{say('address.easyText')}</small>}</div>
    </section>
  )
}
