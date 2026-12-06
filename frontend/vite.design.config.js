import { mergeConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import base from './vite.config.js'

// Only the separate design build uses a local session fixture.
export default mergeConfig(base, {
  define: { 'import.meta.env.VITE_DESIGN_PREVIEW': 'true' },
  resolve: {
    alias: [{
      find: /^\.\/strapiApi\.js$/,
      replacement: fileURLToPath(new URL('./preview/strapiApi.js', import.meta.url)),
    }],
  },
})
