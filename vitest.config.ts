import path from 'node:path'
import { defineConfig } from 'vitest/config'

const kit = (file: string) => path.join(import.meta.dirname, 'kit', file)
export default defineConfig({
  resolve: { alias: [{ find: /^kit$/, replacement: kit('kit.ts') }, { find: /^kit\/language$/, replacement: kit('language.ts') }, { find: /^kit\/rich$/, replacement: kit('rich.ts') }, { find: /^kit\/parts$/, replacement: kit('parts.tsx') }] },
})
