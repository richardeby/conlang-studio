# ConLang Studio

Build a language, export a font

Invent a writing system, then type in it. I built ConLang Studio to design my own scripts, from the first letter to a working font. It holds a script's letters, numbers and punctuation, plus a dictionary of words and phrases built from them.

It runs entirely in the browser. The live copy is at https://conlang.thecodingrecruiter.com: it's free, it starts empty, and nothing you make there leaves your device.

## What it does

- **Draw your symbols.** Draw with a finger, a stylus or the mouse, and each stroke becomes smooth curves you can reshape later. Line, Shapes, Edit, Erase and Select sit beside it, and Break cuts a section out of a stroke. Or import a picture, such as a photo of a sketch, frame the one glyph you want, and trace over it with Redraw.
- **The Library.** Your symbols, in four tabs: Alphabet, Numbers, Punctuation and Dictionary. Compose layers symbols you have into a new one. Only a symbol's drawing and its number are required: its name, meaning, pronunciation, keys and notes can wait until you know them.
- **The Quick Alphabet.** Your letters at a glance, with rows of numbers and punctuation below, each tile showing its first key.
- **The Dictionary.** Words and phrases built from copies of your letters, so the letters stay as you drew them. You pick a word's letters in order, shape the copies and save it, and the word remembers what it was made from.
- **Typing.** Each symbol gets the keys you type it with, its transliteration keys. In the Canvas, typing goes through your keys, longest match first, and a whole word that matches a dictionary word's Typed as goes in as that word. Text with no key, or with a key two symbols share, shows as `[? text]` instead of a guess.
- **Numbers and Punctuation.** Digits and marks type like letters: give a number its digit in Typed as, and 25 types your 2 then your 5. You choose what goes between words: a space, nothing or one of your marks.
- **The Canvas.** It's where you write. Each line saves itself as a sample, and if a symbol changes after a sample used it, the sample is flagged for review instead of rewritten.
- **Reference.** A read-only overview: the alphabet, numbers, punctuation, a vocabulary table and the symbols still unread, with a study mode and a print layout.
- **Grammar.** Rule cards with notes, examples and the symbols they mention. The app files and links them but never applies them.
- **Font export.** Font turns the open language into an OpenType font (`.otf`) that types with your keys and words. Squares gives every symbol the same width, as the Canvas shows them, and Fitted makes each one as wide as its drawing, plus the gap you set. Every symbol also gets its own code in the Private Use Area: U+E000 plus its number.
- **Files.** Save to file keeps the open language, pictures included, in one `.conlang.json` file, and Save all projects keeps every language in one file. Open file brings either one back.

## Where your work is kept

The public build keeps everything in the browser you use it in, in IndexedDB. Nothing you make leaves the browser, and there are no accounts and no tracking. Browsers can clear what a site keeps, so Save to file is how you keep your work.

## Build and run it

I use Node.js 24. The Node tests load TypeScript files directly, which needs a Node.js that strips types by default (23.6 or newer).

```bash
npm install
npm run dev                  # the app at http://localhost:5174, with hot reload (it also answers on your network, for phones)
npm run build:public:help    # the public build, with its Help panel, into dist-public/ (the live copy is this build)
npm run build:public         # the same build without the Help panel
```

`dist-public/` is a static site, so any static file server can host it. `public-site/_headers` holds the headers the live copy is served with, its Content Security Policy among them, and `public-site/wrangler.template.jsonc` is its Cloudflare Workers config.

## Self-hosted, with sync (optional)

`npm run build` makes a second build in `dist/`: the same app, plus an offline service worker, an Update button and sync between your own devices. `npm start` runs `server.mjs`, which serves it at http://127.0.0.1:5175 together with the sync API in `sync-server.mjs`.

- The server keeps the master copy of every project in one folder: `CONLANG_DATA`, or `~/conlang-studio-data`. `PORT` and `HOST` change where it listens.
- Each device keeps its own working copy and syncs whenever it can reach the server. The latest edit wins, and the other version is kept in the folder's `history/`.
- I wrote it for one setup: the server on a laptop, which the app calls "the laptop", with phones reaching it over a private network such as Tailscale.
- This build also imports backups from Glyph Pad, the earlier drawing app the editor's engine comes from.
- The server has no sign-in. Keep it on 127.0.0.1 or behind a private network you trust, and never put it on the open internet.

## Tests

```bash
npm run test:glyph                    # Node: the drawing engine's own tests, curves, Select, Break, the dictionary, numbers and punctuation, font export
npm run test:sync                     # Node: the sync server's rules
npm run smoke:public -- --with-help   # Python and Playwright: drives dist-public/ at four screen sizes, under its real headers
```

`npm run build` and both public builds run the TypeScript check (`tsc --noEmit`) first.

The smoke test needs Python 3 with Playwright and its Chromium, installed for your user: `pip install --user playwright`, then `python -m playwright install chromium`. Without `--with-help`, it tests a build made with `npm run build:public`.

The browser checks in `tools/` drive Google Chrome through puppeteer-core. Set `CHROME` if yours isn't in the standard place. The first five need the dev server running on port 5174:

```bash
npm run verify               # the first five slices: projects and symbols, composing, the Canvas, flags and Reference, Grammar and print
npm run verify:glyph         # the drawing editor: touch at phone sizes, mouse and keys on a desktop
npm run verify:dictionary    # the Dictionary and Add letters
npm run verify:libraries     # Numbers and Punctuation
npm run verify:match         # Glyph Pad drawings matched to imported pictures
npm run verify:font-typing   # an exported font, typed in Chrome
npm run verify:sync          # builds dist-test/, then runs two devices against a throwaway sync server
npm run verify:update        # the self-hosted build's Update button, a slow link and starting offline
```

`tools/verify-pwa.mjs` checks an installed self-hosted copy (set `PWA_URL` to its address), and `tools/verify-sync-upgrade.mjs` checks the move from an older `dist/` build to a new one.

## Where things live

- `src/`: the app, in React and TypeScript.
  - `components/` holds the screens, `state/` the store, `data/` the storage in IndexedDB, `domain/` typing, the dictionary and the language files, `font/` the font writer and `sync/` the self-hosted build's sync.
  - `glyph/` has the drawing editor's helpers, and `glyph/engine/` the drawing engine itself.
  - `public/` has the public build's About and Help panels, its own yes/no dialog and its picture checks, plus the example placeholders every build shows.
- `public/`: the icons, the manifest and the self-hosted build's service worker.
- `public-site/`: the public build's extras: its headers, the build plugin that writes `licenses.txt`, and the Worker config.
- `server.mjs` and `sync-server.mjs`: the self-hosted server.
- `tools/`: the tests and the browser checks.
- `docs/spec.md`: the design decisions of the first version.

## License

My code and docs are in the public domain under the Unlicense: see `LICENSE`. The drawing engine in `src/glyph/engine/` comes from Glyph Pad, an earlier drawing app of mine, and it's under the same terms. The packages the app is built with keep their own licenses (React, opentype.js and the tiny-inflate code inside it are MIT), listed in `THIRD-PARTY-NOTICES`.
