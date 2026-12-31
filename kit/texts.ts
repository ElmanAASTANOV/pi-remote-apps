/** What the parts of the kit say. */
import type { Same } from './language'

export const en = {
  copy: 'Copy',
  copied: 'Copied',
  notCopied: 'This could not be copied. Mark it and copy it by hand.',
  items: { one: '{n} item', other: '{n} items' },
  fields: { one: '{n} field', other: '{n} fields' },
  more: 'and {n} more',
} as const
export const de: Same<typeof en> = {
  copy: 'Kopieren',
  copied: 'Kopiert',
  notCopied: 'Das ließ sich nicht kopieren. Markier es und kopier es von Hand.',
  items: { one: '{n} Element', other: '{n} Elemente' },
  fields: { one: '{n} Feld', other: '{n} Felder' },
  more: 'und {n} weitere',
}
export const az: Same<typeof en> = {
  copy: 'Kopyala',
  copied: 'Kopyalandı',
  notCopied: 'Bunu kopyalamaq alınmadı. Seçin və əl ilə kopyalayın.',
  items: '{n} element',
  fields: '{n} sahə',
  more: 'və daha {n}',
}
