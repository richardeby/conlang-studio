# Glyph Pad's engine (copied, not edited)

These `.mjs` files are the drawing engine of Glyph Pad, an earlier drawing app of mine, copied
unchanged on 2026-11-21. Their SHA-256 hashes (as committed here, with LF line endings) are in
`tools/glyph-engine-tests/engine-source-hashes.txt`.

- **They're kept exactly as Glyph Pad has them.** `npm run test:glyph` runs Glyph Pad's own 673
  engine tests against this copy.
- The `.d.mts` files are ConLang's: they only describe the engine to TypeScript.
- `edit-display.mjs` is Glyph Pad's DOM-bound display code. The app does not use it; one engine test
  imports it. ConLang's version of the same marks is `paintEditMarks` in `src/components/GlyphEditor.tsx`.
- Not copied: `app.mjs`, `pwa.mjs` and `index.html` (Glyph Pad's own page), and Glyph Pad's tests that
  drive that page.
