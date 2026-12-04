# ConLang Studio — V1 Spec

Scope source: the V1 project plan. This document only records the decisions that are expensive to
change later: IDs, storage layout, asset handling, the transliteration contract, and staleness.

## Locked decisions

| # | Decision | Consequence |
|---|----------|-------------|
| 1 | One record per entity, not one document per app | Editing an entry never rewrites images or other projects |
| 2 | Assets are content-addressed and stored once, globally | Copying an entry to another project clones metadata, not bytes |
| 3 | IDs are opaque and never reused; deleted entries are tombstoned | Samples and ancestry can always resolve their targets |
| 4 | Samples and ancestry pin the `revision` they were written against | Edits are surfaced as "changed since", never applied silently |
| 5 | Tags are `{ dimension?: string; label: string }` | Flat UI now, no migration when dimensions settle |
| 6 | Rules carry `applied: false` in V1, literally | The automation boundary is visible in the type system, not just in prose |
| 7 | Export bundle carries `formatVersion` from day one | Import can refuse or migrate rather than half-load |
| 8 | The canvas takes typing (through the tokenizer) *and* palette taps (bypassing it) | Two inputs with different, predictable contracts |
| 9 | Samples render **current** glyphs and flag what changed | No silent rewrite, no snapshot cache |
| 10 | Composer is free move/scale/rotate plus starting layouts; weight thickens drawn strokes only | Imported images keep their own line |
| 11 | Samples have meaning only, no title; label falls back to notes, then `Sample #NN` | An undeciphered sample can be notes-only |
| 12 | Unmapped and ambiguous tokens are always visible; the transliteration toggle hides nothing | Flags are not a display mode |
| 13 | Word breaks are tokens, not styling | Spacing survives export and re-rendering |
| 14 | Staleness shows on the sample list and on the token, with a "Mark reviewed" action | Triage and precision, and a one-click clear |
| 15 | Dictionary filtering lives in the Library; Reference is its own rail view | No second view of the same data |
| 16 | A rule is a structured header plus a freeform body and example pairs | Filterable and linkable without pretending to execute it |
| 17 | Rule ↔ symbol links are two-way: `entryIds` on the rule, a Rules section on the entry | Discoverable from either end |
| 18 | Print is a stylesheet, not an export pipeline; drawn strokes invert to dark ink | White paper, real PDF, no second renderer |

## Data model

```ts
type ID = string;                     // opaque, stable, never reused

interface Project {
  id: ID;
  name: string;
  kind: 'invented' | 'documented';    // label + UI defaults only, no behaviour fork
  brief?: string;
  seedDimensions: string[];           // ['Subject','Purpose','Grammar','Tone'] by default
  nextGlyphNumber: number;            // display counter, monotonic
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

interface Tag { dimension?: string; label: string }   // dimension is free text

interface ComponentRef {
  entryId: ID;
  revision: number;                   // pinned
  x: number; y: number;               // em-square units, 0..1
  scale: number;
  rotation: number;                   // degrees
  z: number;
}

type Visual =
  | { kind: 'image'; assetId: ID }
  | { kind: 'stroke'; assetId: ID }                     // freehand render, PNG
  | {
      kind: 'composite'
      components: ComponentRef[]
      /** 1 = as drawn. Thickens stroke layers only; image layers are never touched. */
      strokeWeight?: number
    };

interface Entry {
  id: ID;
  projectId: ID;
  glyphNumber: number;                // display only, e.g. "Glyph #014"
  visual: Visual;                     // what renders
  ancestry?: ComponentRef[];          // where it came from — survives redrawing
  derivedFrom?: ID[];                 // sequence entries, if built from one
  name?: string;
  meaning?: string;
  pronunciation?: string;
  notes?: string;
  status: 'known' | 'unknown';
  tags: Tag[];
  keys?: string[];                    // transliteration keys: ['sh','S']
  revision: number;                   // bumped on visual/name/meaning change
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

type SampleToken =
  | { kind: 'entry'; entryId: ID; revision: number }
  | { kind: 'unmapped'; text: string }
  | { kind: 'ambiguous'; text: string; entryIds: ID[] }
  | { kind: 'break' }                  // word break: spacing is content, not CSS;

interface Sample {
  id: ID; projectId: ID;
  number: number;                     // display only, e.g. "Sample #03"
  meaning?: string;                   // optional: an undeciphered sample may have notes only
  notes?: string;
  tokens: SampleToken[];
  createdAt: string; updatedAt: string; deletedAt?: string;
}

interface Rule {
  id: ID; projectId: ID;
  title: string;
  kind?: string;                      // structured header: word order, marker, tense…
  summary?: string;                   // one-line statement
  body?: string;                      // freeform notes
  examples: { text: string; gloss?: string }[];
  entryIds: ID[];                     // the two-way link to symbols
  applied: false;                     // V1 records rules, never executes them
  createdAt: string; updatedAt: string;
}

interface Asset {
  hash: string;                       // sha256 of bytes, also the key
  mime: string; bytes: number; width: number; height: number;
  blob: Blob; createdAt: string;
}
```

`visual` and `ancestry` are deliberately separate: you can redraw a combined glyph by hand and still
keep the ka + ta record. Ancestry is history, not rendering.

## Storage

IndexedDB database `conlang-studio`, version 1:

| Store | Key | Index |
|-------|-----|-------|
| `projects` | `id` | — |
| `entries` | `id` | `projectId`, `projectId+deletedAt` |
| `samples` | `id` | `projectId` |
| `rules` | `id` | `projectId` |
| `assets` | `hash` | — |
| `meta` | `key` | — |

- Writes start immediately and are serialised per entry. There is no debounce and no
  whole-document autosave, so a reload cannot outrun a save and a photo is never rewritten.
- `meta` holds `formatVersion`, `schemaVersion`, and the active project id.
- Deleting an **entry** is a tombstone (`deletedAt`), because samples and ancestry may still
  point at it. Deleting a **project** is a cascade: its entries, samples, and rules are removed,
  then assets are swept. Assets referenced by no remaining record are deleted.
- Assets are global; project isolation is enforced at the entity level, not the blob level. Two
  projects referencing the same photo is invisible and harmless.

## Transliteration contract

Build a table from `entry.keys` (case-insensitive for V1):

1. **Longest match wins.** Try the longest key first, so `sh` beats `s`.
2. **Forced break.** A space or `|` always ends a token.
3. **Ambiguity is reported, never resolved.** If two live entries in the project claim the same key,
   the token is `ambiguous` — not first-wins.
4. **No silent guessing.** Unmatched input becomes `{ kind: 'unmapped', text }`.

Tokeniser output carries status per token: `mapped | ambiguous | unmapped`. The canvas renders
`mapped` normally, `ambiguous` with a warning mark, and `unmapped` as `[? text]`.

## Staleness contract

- A sample renders **current** glyph visuals. Its stored `meaning` is never derived from entries, so
  it cannot drift on its own.
- Each `entry` token carries the `revision` it was written against. If `entry.revision` is greater,
  the sample shows "N symbols have changed since this was written" with a **Review** action.
  Reviewing clears the flag — it does not rewrite history.
- Same rule for `ComponentRef.revision` inside `ancestry`: a changed component is flagged, not
  silently re-embedded.
- If a token's entry is tombstoned, the sample keeps the token and renders it as `[? removed]` until
  the creator replaces it. Nothing is deleted out from under a sample.

## Sample contract

- A sample stores **tokens**, not the text that produced them. Typing is tokenised once, at commit
  time, so a later change to a key or a glyph cannot silently rewrite what was written.
- Typing goes through the tokenizer (longest match first). Ambiguity and missing keys are preserved
  as token kinds rather than resolved.
- Palette taps insert a specific entry and bypass the tokenizer entirely.
- `unmapped` and `ambiguous` tokens always render as `[? text]`, in both rendering modes. The
  Literal / Transliterated toggle only adds key captions; it never hides a flag.
- Space commits the typed buffer and inserts a `break` token; Enter commits without one. A word
  break is content, so it survives export, import, and any future rendering.
- A sample whose glyph changed since it was written is flagged twice: a review badge on the sample
  list, and a marker on the exact token. **Mark reviewed** re-pins the tokens to current revisions
  and clears both.
- `meaning` and `notes` are both optional. The list label is the meaning, then the first line of the
  notes, then `Sample #NN`.
- A sample record is created on the first meaningful edit and autosaves from then on, with the same
  synchronous journal safety net as entries.
- Selecting a run of glyphs can combine them (the composer opens with those layers) or replace them
  with an existing symbol. The replacement token pins the new entry's revision.

## Composition contract
- A combined symbol is an ordinary entry whose `visual` is a list of `ComponentRef`s. Every
  reference pins the component's `revision` at the moment it was added.
- `ancestry` holds the same references as history. Redrawing the combined glyph later leaves the
  ancestry intact; `derivedFrom` lists the source entry ids.
- Side-by-Side, Stack, and Overlay only set transforms once. Every layer stays freely movable,
  scalable, and rotatable afterwards.
- Dragging snaps to the em centre, the em edges, and other layer centres within 2.2% of the stage,
  and the snap line is drawn while it holds.
- `strokeWeight` dilates drawn stroke rasters at render time, cached per asset and weight. It is
  disabled when the composition has no drawn layers, and imported image layers never enter that
  path: a photograph's line weight belongs to the photograph.
- Rendering is recursive, capped at three levels of nesting.
- Import remaps component ids together with ancestry, so a combined symbol still resolves its
  layers after a bundle round-trip.

## Grammar contract

- A rule is recorded, never applied. `applied` is the literal `false`, and the UI badges every rule
  as **Reference only**.
- The header is structured (`title` required; `kind` and `summary` optional and creator-defined) so
  rules stay filterable. The `body` is freeform, for exceptions and open questions.
- Examples are text/gloss pairs. They are deliberately *not* parsed or transliterated in V1.
- Linking is two-way: a rule lists `entryIds`, and an entry's inspector lists every rule that
  mentions it, both jumping to the same rule.
- Import remaps `entryIds` with the same id map as ancestry and sample tokens.

## Print contract

`@media print` turns Reference into paper: top bar, rail, inspector, badges, and buttons disappear;
the page becomes white with dark text; drawn strokes are inverted (`[data-visual="stroke"]`) so
white-on-transparent art reads as ink on paper, while imported photographs are left alone. Page
margins come from `@page`, and tiles avoid breaking across pages.

## Project bundle

One JSON file, `.conlang.json`, base64 assets inline (no zip dependency):

```json
{
  "formatVersion": 1,
  "kind": "conlang-project-bundle",
  "exportedAt": "2026-11-14T00:00:00.000Z",
  "project": { "...": "Project" },
  "entries": [], "samples": [], "rules": [],
  "assets": [{ "hash": "...", "mime": "image/png", "width": 0, "height": 0, "dataBase64": "..." }]
}
```

Import validates `formatVersion` first, verifies each asset against its hash, and aborts before
writing anything if either check fails. Importing into an existing database is always a *new*
project — never a merge.

## File layout

Built for slice 1 (marked ✓) and the shape the rest will take:

```
conlang-studio/
  index.html
  package.json
  vite.config.ts
  tsconfig.json
  server.mjs                     ✓ static server for the built app (port 5175)
  src/
    main.tsx                     ✓
    App.tsx                      ✓ shell, modals, image picking
    styles/
      tokens.css                 ✓ design tokens
      app.css                    ✓
    data/
      types.ts                   ✓
      db.ts                      ✓ open, stores, one transaction per write
      repo.ts                    ✓ typed reads, tombstone, cascade, asset sweep
      assets.ts                  ✓ sha-256 hash, content-addressed store, object URLs
      ids.ts                     ✓ opaque ids
    domain/
      tokenize.ts                ✓ longest-match table, ambiguity report
      bundle.ts                  ✓ export / import / hash verification / id remap
      composite.ts               ✓ starting layouts and snapping
      strokeWeight.ts            ✓ dilates drawn strokes only
      staleness.ts               ✓ token-level change detection
      samples.ts                 ✓ content test + derived label
    state/
      store.tsx                  ✓ immediate serialised autosave, actions
      journal.ts                 ✓ synchronous localStorage safety net
    domain/
      samples.ts                 ✓ content test + derived label
    screens/                       Dictionary, Grammar, Reference
    components/
      TopBar.tsx                 ✓
      Rail.tsx                   ✓ project switcher + view nav
      QuickAlphabet.tsx          ✓ 3 x N palette
      SymbolGrid.tsx             ✓ library
      Inspector.tsx              ✓ entry details, keys, tags, ancestry
      DrawModal.tsx              ✓ freehand + eraser
      FrameModal.tsx             ✓ crop one glyph out of a photo
      NewProjectModal.tsx        ✓
      Composer.tsx               ✓ layers, em stage, presets, weight
      GlyphView.tsx              ✓ image, stroke, and composite rendering
      CanvasScreen.tsx           ✓ line, typing, toggle, selection, combine
      SamplesPanel.tsx           ✓ saved samples with derived labels
      ReferenceScreen.tsx        ✓ alphabet, vocabulary, study mode, print
      GrammarScreen.tsx          ✓ rule cards
      RuleModal.tsx              ✓ structured header, body, examples, links
  docs/spec.md
  tools/
    verify-slice1.mjs            ✓ 30 end-to-end checks
    verify-slice2.mjs            ✓ 23 end-to-end checks
    verify-slice3.mjs            ✓ 25 end-to-end checks
    verify-slice4.mjs            ✓ 22 end-to-end checks
    verify-slice5.mjs            ✓ 23 end-to-end checks
  shots/                          screenshots, downloaded test bundles
  samples/                        demo bundles (later)
```

Stack: Vite + React + TypeScript, no UI or CSS libraries, hand-written CSS.
Cross-project copy is out of scope for V1; assets being shared by hash makes it cheap later.

## Slice 1 — acceptance

Covered by `node tools/verify-slice1.mjs` (30 checks, all passing):

1. Create, rename, and switch two projects; entries stay in their project.
2. Add a symbol by importing an image (framed/cropped) or drawing one; only the visual and
   `glyphNumber` are required.
3. Quick Alphabet renders 3 × N, scrollable, grows as symbols are added.
4. Assign a transliteration key to a symbol; it appears in the palette under that key.
5. Export the project bundle, clear the database, import it — entries, numbering, keys, and images
   are all identical.
6. Reload the tab mid-edit; nothing is lost, including a reload fired immediately after a keystroke.
7. Resize to a phone width; the palette, library, and inspector sheet remain usable.
8. A documented project defaults new symbols to Unknown, with name and meaning left empty.

## Slice 2 — composition

Covered by `node tools/verify-slice2.mjs` (23 checks, all passing):

1. Compose two or more existing symbols into a new entry.
2. Starting layouts place layers apart; free dragging still works afterwards.
3. Dragging snaps to the em centre and other layers, and shows the snap line.
4. Scale and rotation are per layer; stroke weight is global and only enabled when a drawn
   layer is present.
5. The saved entry records ancestry and derivedFrom with pinned revisions, visible in the
   inspector as "Built from".
6. Changing a component later flags it on the combined symbol instead of silently re-embedding.
7. The composite survives reload, and survives export → wipe → import with its layers intact.
8. The composer is usable at phone width without horizontal overflow.

## Slice 3 — writing canvas

Covered by `node tools/verify-slice3.mjs` (25 checks, all passing):

1. Typing maps through the project's keys, with space or Enter committing the line.
2. Unmapped text and duplicate keys are kept as flagged tokens and never guessed.
3. Palette taps insert a specific glyph without passing through the tokenizer.
4. Literal / Transliterated toggles key captions only; flags stay visible either way.
5. Select a run, combine it in the composer, and the run is replaced by the new symbol.
6. The sample autosaves, labels itself from its meaning, and survives an immediate reload.
7. Export → wipe → import restores samples, their tokens, and a composite token's layers.
8. The canvas is usable at phone width.

## Slice 4 — breaks, flags, filters, reference

Covered by `node tools/verify-slice4.mjs` (22 checks, all passing):

1. Space commits the typed buffer and inserts a word break; the break is not counted as a glyph.
2. Breaks never double up, and removing one is possible from the line.
3. Editing a glyph after a sample used it flags the sample in the list and the exact token.
4. "Mark reviewed" clears both flags and re-pins the tokens.
5. The Library filters by text and by dimension tags, with a live count and a clear action.
6. Reference shows the alphabet of deciphered symbols, a vocabulary table, and an Unread section.
7. Study mode hides unread names; "Show meanings" reveals them and "Hide meanings" restores study mode.
8. Reference is readable at phone width without horizontal overflow.

## Slice 5 — grammar and print

Covered by `node tools/verify-slice5.mjs` (23 checks, all passing):

1. A rule is created with a title, kind, summary, notes, an example pair, and a linked symbol.
2. The card shows the structured header, the **Reference only** badge, the example, and the link.
3. An entry's inspector lists the rules that mention it, and clicking one opens Grammar with that
   rule selected.
4. Rules can be edited, and the card reflects the change.
5. Export → wipe → import restores the rule, its header, its example, and its remapped link.
6. Print media hides the top bar and rail, turns the page white, keeps the vocabulary, and keeps
   the reference readable.
7. Grammar is usable at phone width.

## Non-goals for V1

Bézier path editing, automatic rule application, font export (`.ttf`/`.otf`), cross-project copy,
sync, accounts, and native mobile packaging.
