/** Opens a Word file for editing. Gives `save`, which makes the bytes of the file, and `close`. */
import { createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { DocxEditor } from '@eigenpal/docx-editor-react'
import { setGoogleFontsEnabled } from '@eigenpal/docx-editor-core/utils'
import { de, en } from '@eigenpal/docx-editor-i18n'

// nothing here asks anybody outside for anything
setGoogleFontsEnabled(false)
export async function open(bytes, box, { language, author, dark, readOnly, onChange, onError }) {
  const phone = innerWidth < 760, ref = createRef(), root = createRoot(box)
  let bad = null, begun = false
  root.render(createElement(DocxEditor, {
    ref, documentBuffer: bytes, mode: readOnly ? 'viewing' : 'editing', readOnly, author, i18n: language === 'de' ? de : en, colorMode: dark ? 'dark' : 'light',
    showFileOpen: false, showHelpMenu: false, showOutlineButton: !phone, showRuler: false, initialZoom: phone ? Math.max(0.42, (innerWidth - 24) / 816) : 1,
    onChange, onError: (e) => { bad = e; if (begun) onError(e) },
  }))
  for (let n = 0; !ref.current?.getDocument() && !bad && n < 1200; n++) await new Promise((ok) => setTimeout(ok, 25))
  if (!ref.current?.getDocument()) { root.unmount(); throw bad ?? new Error('not readable') }
  begun = true
  return { save: async () => { const out = await ref.current.save(); if (!out) throw new Error('nothing to save'); return new Blob([out]) }, close: () => root.unmount() }
}
