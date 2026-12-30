import 'kit/kit.css'
import { render } from 'preact'
import { pi } from 'kit'
import { Desk } from './Desk'
import { Phone } from './Phone'

render(pi.device.phone ? <Phone /> : <Desk />, document.body)
