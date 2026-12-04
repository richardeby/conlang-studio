import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { publicSite } from './public-site/plugin'

/** One id per build: written into the precache manifest and into the app, so the app can tell a newer build exists. */
const BUILD_ID = Date.now().toString(36)

/**
 * Emit the exact list of built files so the service worker can precache everything.
 * Without this, an offline cold launch loads index.html and then fails on the hashed JS/CSS.
 */
function precacheManifest(): Plugin {
  const STATIC = [
    '/',
    '/index.html',
    '/manifest.webmanifest',
    '/icons/icon-192.png',
    '/icons/icon-512.png',
    '/icons/icon-maskable-512.png',
    '/icons/apple-touch-icon.png',
  ]
  return {
    name: 'precache-manifest',
    apply: 'build',
    generateBundle(_options, bundle) {
      const emitted = Object.keys(bundle)
        .filter((file) => !file.endsWith('.map'))
        .map((file) => `/${file}`)
      const files = [...new Set([...STATIC, ...emitted])]
      this.emitFile({
        type: 'asset',
        fileName: 'precache-manifest.json',
        source: JSON.stringify({ version: BUILD_ID, files }, null, 2),
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  /**
   * The public build, the one at conlang.thecodingrecruiter.com: `vite build --mode public` into dist-public/, base /,
   * with no sync, no Update chip, no service worker and no precache (public-site/plugin.ts adds its own files).
   * Every other mode (dev, the self-hosted build, dist-test) builds the app with sync: __PUBLIC__ is false there.
   *
   * The live copy is built with Help: `npm run build:public:help` (mode public-help, __PUBLIC_HELP__ true).
   * `npm run build:public` is the same public build with Help left out.
   */
  const isPublic = mode === 'public' || mode === 'public-help'
  const publicHelp = mode === 'public-help'
  return {
    plugins: [react(), isPublic ? publicSite() : precacheManifest()],
    define: {
      __BUILD_ID__: JSON.stringify(BUILD_ID),
      __PUBLIC__: JSON.stringify(isPublic),
      __PUBLIC_HELP__: JSON.stringify(publicHelp),
    },
    // Its own subdomain, so the root. No public/ folder: sw.js must never ship there, and the plugin writes the rest.
    ...(isPublic ? { base: '/', publicDir: false as const } : {}),
    server: {
      host: true,
      port: 5174,
      strictPort: true,
      // Vite answers localhost and IP addresses. To reach the dev server by another host name, list it in allowedHosts.
      // Sync is off in dev unless VITE_SYNC=1. Then /api goes to a TEST sync server (default 5185),
      // never the live one on 5175, so development can not touch real data.
      proxy: {
        '/api': { target: process.env.CONLANG_SYNC_TARGET ?? 'http://127.0.0.1:5185', changeOrigin: false },
      },
      // Polling: in a cloud-synced folder on Windows, native watchers can hit EBUSY on temp files.
      watch: {
        usePolling: true,
        interval: 400,
        ignored: ['**/node_modules/**', '**/.git/**', '**/*.tmp', '**/.*.tmpdir/**'],
      },
    },
    preview: {
      host: true,
      port: 4174,
      strictPort: true,
    },
    // Source maps stay off in the public copy: only the built app goes out.
    build: isPublic
      ? { target: 'es2020', outDir: 'dist-public', emptyOutDir: true, sourcemap: false }
      : { target: 'es2020' },
  }
})
