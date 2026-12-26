import { defineConfig } from 'vitest/config'
import type { PreviewServer, ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'

// Vite's static server can answer conditional requests before attaching
// server.headers. WebKit requires COEP on revalidated worker scripts too.
function isolationHeaders(server: PreviewServer | ViteDevServer) {
  server.middlewares.use((_request, response, next) => {
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    next()
  })
}
export default defineConfig({
  base: './',
  server: {
    watch: { ignored: ['**/.tmp/**', '**/.impeccable/**', '**/test-results/**', '**/playwright-report/**'] },
  },
  // Vite's HTML crawl misses imports that are only reachable inside
  // workers. Discovering them on the first file drop reloads the page.
  optimizeDeps: {
    entries: ['index.html', 'src/import/worker.ts', 'src/**/*.worker.ts'],
    include: ['occt-import-js', 'rhino3dm', 'saxes'],
  },
  plugins: [
    react(),
    {
      name: 'strata-worker-headers',
      configureServer: isolationHeaders,
      configurePreviewServer: isolationHeaders,
    },
  ],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules\/three\// }],
        },
      },
    },
  },
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 2, testTimeout: 30000, hookTimeout: 30000 },
})
