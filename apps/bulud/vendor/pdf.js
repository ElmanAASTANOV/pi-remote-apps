/** Shows PDF files, and writes, draws and marks on them. */
import * as core from 'pdfjs-dist/build/pdf.mjs'
import 'pdfjs-dist/web/pdf_viewer.css'

// the second part expects the first one to be there already
globalThis.pdfjsLib = core
export { core }
export const parts = () => import('pdfjs-dist/web/pdf_viewer.mjs')
