/** ./try keeps the files of Bulud away from your own home. */
import path from 'node:path'
import { ROOT } from '../../scripts/app.mjs'

export const env = { HOME: path.join(ROOT, 'dist/try/bulud/home') }
