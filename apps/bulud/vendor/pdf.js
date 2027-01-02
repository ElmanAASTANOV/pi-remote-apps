/** Shows PDF files, and writes, draws and marks on them. */
// the newest pdf.js needs browsers of this year. This build brings along what older ones lack
import * as core from 'pdfjs-dist/legacy/build/pdf.mjs'
import 'pdfjs-dist/legacy/web/pdf_viewer.css'

// the second part expects the first one to be there already
globalThis.pdfjsLib = core
export { core }
export const parts = () => import('pdfjs-dist/legacy/web/pdf_viewer.mjs')
