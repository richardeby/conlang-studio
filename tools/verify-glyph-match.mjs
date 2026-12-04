/**
 * Matching Glyph Pad drawings to picture symbols (src/glyph/match.ts), in a real browser canvas.
 *   node tools/verify-glyph-match.mjs        (needs the dev server: npm run dev)
 *
 * The test set is built from near-twins, the hard case for matching: a diamond with and without a
 * dot or a flag, a caret with a flag or a ring, mirrored brackets, a circle. Pictures are made the
 * way Import image makes them from Glyph Pad's PNG, some framed at 1:1 and some zoomed and slid.
 */
import puppeteer from 'puppeteer-core'

import { CHROME } from './local.mjs'
const URL = process.env.CONLANG_URL ?? 'http://127.0.0.1:5174'
const results = []

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? ` — ${detail}` : ''}`)
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true })
try {
  const page = await browser.newPage()
  await page.goto(URL, { waitUntil: 'networkidle0' })
  const report = await page.evaluate(async () => {
    const match = await import('/src/glyph/match.ts')
    const { fitStroke } = await import('/src/glyph/engine/geometry.mjs')
    const { exportPNG } = await import('/src/glyph/engine/renderer.mjs')
    const { compactGlyph } = await import('/src/glyph/vector.ts')

    const width = { baseWidth: 8, preset: 'Even', cap: 'round' }
    // dense points along a polyline, like a Line-tool or careful finger stroke
    const along = (...corners) => {
      const out = []
      for (let i = 1; i < corners.length; i++) {
        const [ax, ay] = corners[i - 1]
        const [bx, by] = corners[i]
        const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 4))
        for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push({ x: ax + ((bx - ax) * k) / n, y: ay + ((by - ay) * k) / n })
      }
      return out
    }
    const ring = (cx, cy, r) => Array.from({ length: 73 }, (_, i) => ({ x: cx + Math.cos((i / 72) * Math.PI * 2) * r, y: cy + Math.sin((i / 72) * Math.PI * 2) * r }))
    const stroke = (points) => ({ ...fitStroke(points, { smoothing: 'Normal' }), width: { ...width } })
    const dot = (x, y) => ({ ...fitStroke([{ x, y }], { smoothing: 'Normal' }), width: { ...width } })
    const glyph = (...strokes) => compactGlyph({ colour: '#f1f1f5', strokes })

    const diamond = () => stroke(along([256, 70], [440, 256], [256, 440], [72, 256], [256, 70]))
    const caret = () => stroke(along([70, 450], [256, 62], [450, 450]))
    const set = {
      A: glyph(diamond()),
      B: glyph(diamond(), stroke(along([256, 70], [340, 70]))),
      C: glyph(stroke(along([310, 62], [125, 150], [125, 400], [310, 492]))),
      D: glyph(stroke(along([202, 62], [387, 150], [387, 400], [202, 492]))),
      E: glyph(caret()),
      F: glyph(caret(), stroke(along([256, 62], [350, 62]))),
      G: glyph(diamond(), dot(256, 256)),
      H: glyph(stroke(along([70, 450], [240, 100])), stroke(along([272, 100], [450, 450])), stroke(ring(256, 70, 26))),
      I: glyph(stroke(ring(256, 256, 170))),
    }
    const names = Object.keys(set)

    // The picture, made the way Import image makes it: Glyph Pad's PNG drawn into the square.
    const framed = async (vector, zoom, panX, panY) => {
      const png = await exportPNG(vector)
      const bitmap = await createImageBitmap(png)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 512
      const size = 512 * zoom
      canvas.getContext('2d').drawImage(bitmap, 256 + panX - size / 2, 256 + panY - size / 2, size, size)
      bitmap.close()
      return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    }
    // Zoomed or slid, but never so far that framing cuts the glyph off.
    const framing = { C: [1.08, 24, -20], G: [0.85, -30, 18], H: [1.06, 0, 8] }
    const pictures = []
    for (const name of names) {
      const [zoom, panX, panY] = framing[name] ?? [1, 0, 0]
      pictures.push({ id: name, mask: await match.pictureMask(await framed(set[name], zoom, panX, panY)), framing: { zoom, panX, panY } })
    }

    // The backup: every drawing (shuffled) plus one that is in no picture.
    const extra = glyph(stroke(along([60, 300], [160, 200], [260, 300], [360, 200], [460, 300])))
    const order = ['F', 'I', 'A', 'D', 'H', 'extra', 'B', 'G', 'C', 'E']
    const vectors = order.map((name) => (name === 'extra' ? extra : set[name]))
    const masks = vectors.map((vector) => match.curvesMask(vector))
    const pairs = match.pairUp(pictures, masks)
    const found = Object.fromEntries(pairs.map((pair) => [pair.pictureId, { glyph: order[pair.glyph], score: pair.score, place: pair.place }]))

    // How well the moved curves sit on each picture, and how near the true framing the placement is.
    const fit = {}
    for (const pair of pairs) {
      const placed = match.placeGlyph(vectors[pair.glyph], pair.place)
      const again = match.pairUp([pictures.find((p) => p.id === pair.pictureId)], [match.curvesMask(placed)], 0)
      const truth = pictures.find((p) => p.id === pair.pictureId).framing
      const scale = truth.zoom
      const dx = 256 + truth.panX - (512 * scale) / 2
      const dy = 256 + truth.panY - (512 * scale) / 2
      fit[pair.pictureId] = {
        after: again[0]?.score ?? 0,
        placeError: { scale: Math.abs(pair.place.scale - scale), dx: Math.abs(pair.place.dx - dx), dy: Math.abs(pair.place.dy - dy) },
        identity: match.isIdentity(pair.place),
      }
    }

    // Near-twin without its own drawing: picture A with no A in the backup.
    const withoutA = order.filter((name) => name !== 'A')
    const pairsWithoutA = match.pairUp(pictures, withoutA.map((name) => (name === 'extra' ? match.curvesMask(extra) : match.curvesMask(set[name]))))
    const orphanA = pairsWithoutA.find((pair) => pair.pictureId === 'A')

    // Cross scores: each picture against every other drawing.
    let cross = 0
    for (const picture of pictures) {
      for (const name of names) {
        if (name === picture.id) continue
        const p = match.pairUp([picture], [match.curvesMask(set[name])], 0)
        cross = Math.max(cross, p[0]?.score ?? 0)
      }
    }

    // Diagnostics: each picture against its own drawing and its nearest other drawing.
    const diagnostics = {}
    for (const picture of pictures) {
      const own = match.compare(picture.mask, match.curvesMask(set[picture.id]))
      let nearest = null
      for (const name of names) {
        if (name === picture.id) continue
        const other = match.compare(picture.mask, match.curvesMask(set[name]))
        if (other && (!nearest || other.score > nearest.score)) nearest = { name, ...other }
      }
      const round = (c) => c && { overlap: Math.round(c.overlap * 1000) / 1000, extra: c.extra, score: Math.round(c.score * 1000) / 1000, ...(c.name ? { name: c.name } : {}) }
      diagnostics[picture.id] = { own: round(own), nearest: round(nearest) }
    }

    // A glyph resized in Glyph Pad after its PNG was made: the picture is the smaller
    // drawing at the same pen width, the backup has the bigger one.
    const smallRing = glyph(stroke(ring(256, 256, 115)))
    const pictureSmall = await match.pictureMask(await framed(smallRing, 1, 0, 0))
    const resizedPair = match.pairUp([{ id: 'small', mask: pictureSmall }], [match.curvesMask(set.I)], 0)[0]
    const fittedSmall = match.fitToPicture(set.I, resizedPair.place, pictureSmall)
    const pictureC = pictures.find((p) => p.id === 'C')
    const pairC = pairs.find((p) => p.pictureId === 'C')
    const fittedC = match.fitToPicture(vectors[pairC.glyph], pairC.place, pictureC.mask)
    const resized = {
      scale: Math.round(resizedPair.place.scale * 1000) / 1000,
      width: fittedSmall.strokes[0].width.baseWidth,
      cover: Math.round(match.compare(pictureSmall, match.curvesMask(fittedSmall)).overlap * 1000) / 1000,
      zoomedWidth: fittedC.strokes[0].width.baseWidth,
      zoomedCover: Math.round(match.compare(pictureC.mask, match.curvesMask(fittedC)).overlap * 1000) / 1000,
    }

    return {
      resized,
      diagnostics,
      names,
      found,
      fit,
      orphanA: orphanA ? { glyph: withoutA[orphanA.glyph], score: orphanA.score } : null,
      cross,
      trust: match.TRUST_FROM,
      extraPaired: pairs.some((pair) => order[pair.glyph] === 'extra'),
    }
  })

  for (const [name, d] of Object.entries(report.diagnostics)) console.log(`  ${name}: own ${JSON.stringify(d.own)}  nearest ${JSON.stringify(d.nearest)}`)
  const wrong = report.names.filter((name) => report.found[name]?.glyph !== name)
  check('every picture finds its own drawing, near-twins included', wrong.length === 0, wrong.length ? `wrong: ${wrong.map((n) => `${n}->${report.found[n]?.glyph}`).join(' ')}` : '')
  const scores = report.names.map((name) => report.found[name]?.score ?? 0)
  check(`every true pair scores above the trust line (${report.trust})`, Math.min(...scores) >= report.trust, `lowest ${Math.min(...scores).toFixed(3)}`)
  check('no different drawing scores above the trust line', report.cross < report.trust, `highest cross ${report.cross.toFixed(3)}`)
  check('the drawing that is in no picture stays unpaired', !report.extraPaired)
  const oneToOne = report.names.filter((name) => ['C', 'G', 'H'].includes(name) === false).every((name) => report.fit[name]?.identity)
  check('pictures framed at 1:1 are matched in place (no nudge)', oneToOne)
  const framedOk = ['C', 'G', 'H'].every((name) => {
    const e = report.fit[name]?.placeError
    return e && e.scale < 0.03 && e.dx < 4 && e.dy < 4
  })
  check('zoomed or slid pictures: the curves are moved onto them', framedOk, JSON.stringify(Object.fromEntries(['C', 'G', 'H'].map((n) => [n, report.fit[n]?.placeError]))))
  const after = report.names.map((name) => report.fit[name]?.after ?? 0)
  check('after moving, every drawing covers its picture', Math.min(...after) >= 0.9, `lowest ${Math.min(...after).toFixed(3)}`)
  check(
    'a glyph resized in Glyph Pad keeps its pen width on the picture',
    report.resized.width === 8 && report.resized.cover >= 0.9,
    JSON.stringify({ scale: report.resized.scale, width: report.resized.width, cover: report.resized.cover }),
  )
  check(
    'a picture zoomed in Import image gets the zoomed line width',
    Math.abs(report.resized.zoomedWidth - 8 * 1.08) < 0.15 && report.resized.zoomedCover >= 0.9,
    JSON.stringify({ width: report.resized.zoomedWidth, cover: report.resized.zoomedCover }),
  )
  check(
    'a picture whose drawing is missing is never matched with confidence',
    !report.orphanA || report.orphanA.score < report.trust,
    report.orphanA ? `A -> ${report.orphanA.glyph} at ${report.orphanA.score.toFixed(3)}` : 'left unpaired',
  )
} catch (error) {
  check('run finished', false, error.stack ?? String(error))
} finally {
  await browser.close()
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
