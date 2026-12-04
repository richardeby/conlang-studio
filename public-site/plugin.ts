/**
 * The public build's own files (vite build --mode public, see vite.config.ts). Other builds never run this.
 *
 * - icons and a manifest with relative paths (the public build has no public/ folder, so no sw.js);
 * - index.html links made relative, plus a description;
 * - _headers (public-site/_headers): the CSP and the other headers Cloudflare serves with every file;
 * - licenses.txt: the licence of every package whose code is really in the built files.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'
import type { OutputBundle } from 'rollup'

const DESCRIPTION =
  'A free workshop for invented languages and undeciphered scripts. Your work stays in your browser.'

/** tiny-inflate 1.0.3 is copied inside opentype.js's own build (dist/opentype.mjs), so it has no package here. */
const TINY_INFLATE = `MIT License

Copyright (c) 2015-present Devon Govett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

interface Notice {
  name: string
  version: string
  note?: string
  text: string
}

/** The package a module id belongs to: the folder after the last node_modules (scoped names kept whole). */
function packageOf(id: string): string | null {
  const parts = id.replace(/\\/g, '/').split('/node_modules/')
  if (parts.length < 2) return null
  const rest = parts[parts.length - 1].split('/')
  return rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
}

function readNotice(root: string, name: string): Notice {
  const dir = join(root, 'node_modules', ...name.split('/'))
  const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string; license?: string }
  const file = readdirSync(dir).find((item) => /^licen[cs]e(\.md|\.txt)?$/i.test(item))
  if (!file) throw new Error(`public build: ${name} has no licence file to ship`)
  let text = readFileSync(join(dir, file), 'utf8')
  // Vite's file also lists the licences of Vite's own build tools, which are not in this page: keep its own part.
  const cut = text.indexOf('# Licenses of bundled dependencies')
  if (cut > 0) text = text.slice(0, cut)
  return { name, version: meta.version, text: text.trim() + '\n' }
}

/** Every package with code in the built chunks (code tree-shaken away entirely does not count). */
function licences(root: string, bundle: OutputBundle): string {
  const packages = new Set<string>()
  let viteHelper = false
  for (const file of Object.values(bundle)) {
    if (file.type !== 'chunk') continue
    for (const [id, info] of Object.entries(file.modules)) {
      if (!info.renderedLength) continue
      const name = packageOf(id)
      if (name) packages.add(name)
      else if (id.startsWith('\0vite/')) viteHelper = true
    }
  }
  const notices: Notice[] = [...packages].sort().map((name) => readNotice(root, name))
  if (packages.has('opentype.js')) {
    notices.push({ name: 'tiny-inflate', version: '1.0.3', note: 'copied inside opentype.js', text: TINY_INFLATE })
  }
  if (viteHelper) notices.push({ ...readNotice(root, 'vite'), note: 'its small module-loading helper' })

  const line = '='.repeat(72)
  return [
    'ConLang Studio (public copy): software by others in this page',
    '',
    'This page includes code from the packages below, each under the MIT License.',
    'Their copyright and permission notices follow, as each package ships them.',
    '',
    ...notices.map((item) => `- ${item.name} ${item.version}${item.note ? ` (${item.note})` : ''}`),
    '',
    ...notices.flatMap((item) => [line, `${item.name} ${item.version}${item.note ? ` (${item.note})` : ''}`, line, '', item.text]),
  ].join('\n')
}

export function publicSite(): Plugin {
  let root = process.cwd()
  return {
    name: 'conlang-public-site',
    apply: 'build',
    configResolved(config) {
      root = config.root
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const next = html
          .replace('href="/manifest.webmanifest"', 'href="manifest.webmanifest"')
          .replace('href="/icons/apple-touch-icon.png"', 'href="icons/apple-touch-icon.png"')
          .replace('<title>', `<meta name="description" content="${DESCRIPTION}" />\n    <title>`)
        if (next.includes('"/manifest.webmanifest"') || next.includes('"/icons/')) {
          throw new Error('public build: index.html still has a root path for the manifest or an icon')
        }
        return next
      },
    },
    generateBundle(_options, bundle) {
      const icons = join(root, 'public', 'icons')
      for (const name of readdirSync(icons).filter((item) => item.endsWith('.png'))) {
        this.emitFile({ type: 'asset', fileName: `icons/${name}`, source: readFileSync(join(icons, name)) })
      }

      // The same manifest, with every path relative to it, so nothing assumes where the copy is served.
      const manifest = JSON.parse(readFileSync(join(root, 'public', 'manifest.webmanifest'), 'utf8')) as {
        icons?: { src: string }[]
      } & Record<string, unknown>
      const relative = (path: string) => (path === '/' ? './' : path.replace(/^\//, ''))
      const out = {
        ...manifest,
        start_url: './',
        scope: './',
        icons: (manifest.icons ?? []).map((icon) => ({ ...icon, src: relative(icon.src) })),
      }
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: `${JSON.stringify(out, null, 2)}\n` })

      const headers = join(root, 'public-site', '_headers')
      if (!existsSync(headers)) throw new Error('public build: public-site/_headers is missing')
      this.emitFile({ type: 'asset', fileName: '_headers', source: readFileSync(headers, 'utf8') })

      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: licences(root, bundle) })
    },
  }
}
