// The comparator parity check. @vitest/browser 5.1.2 compares with `diff`
// from @blazediff/core 1.10.0. This script compares the mismatched pixel
// count and the diff image of other implementations with it, with the
// Vitest default options, on:
// - the 66 real pairs (fixtures/match-bytes and fixtures/mismatch),
// - 40 synthetic RGBA pairs with semi-transparent pixels, noise, and 1-pixel
//   shifts. Screenshots are opaque, so they cannot show how an
//   implementation handles semi-transparent pixels.
//
//   pnpm run check:parity
//
// The result goes to results/parity.json. The patch uses
// algorithm: 'pixelmatch7'.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeSeries, checkFixtures, fixturesDir, requireFrom, resultsDir, writeJson } from './lib.mjs'

const require = requireFrom('.')
const { PNG } = require('pngjs')
const blaze1 = require('@blazediff/core').diff
const blaze2 = require('blazediff-core-2').diff
const pm = {
  6: (await import(require.resolve('pixelmatch-6'))).default,
  7: (await import(require.resolve('pixelmatch-7'))).default,
  8: (await import(require.resolve('pixelmatch-8'))).default,
}
const anyformat = require('@swc/anyformat-image')

// The defaults of Vitest (defaultOptions$1 in @vitest/browser 5.1.2).
const OPTIONS = {
  threshold: 0.1,
  includeAA: false,
  alpha: 0.1,
  aaColor: [255, 255, 0],
  diffColor: [255, 0, 0],
  diffColorAlt: undefined,
  diffMask: false,
}

// mulberry32
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function synthetic(seed) {
  const r = rng(seed)
  const width = 64 + Math.floor(r() * 300)
  const height = 48 + Math.floor(r() * 200)
  const a = new Uint8Array(width * height * 4)
  // Stripes, gradients, and semi-transparent areas.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      a[i] = (x * 3 + y) & 255
      a[i + 1] = ((x >> 3) & 1) ? 230 : 20
      a[i + 2] = (y * 5) & 255
      a[i + 3] = x < width / 3 ? 255 : x < (2 * width) / 3 ? Math.floor((y / height) * 255) : (r() < 0.5 ? 0 : 128)
    }
  }
  const b = a.slice()
  for (let p = 0; p < width * height; p++) {
    const i = p * 4
    const roll = r()
    if (roll < 0.05) {
      b[i] = Math.floor(r() * 256)
      b[i + 1] = Math.floor(r() * 256)
      b[i + 2] = Math.floor(r() * 256)
    } else if (roll < 0.1) {
      b[i + 3] = Math.floor(r() * 256)
    } else if (roll < 0.3) {
      b[i] = Math.max(0, b[i] - 3)
    }
  }
  // Move a band one pixel to the right, which makes anti-aliasing candidates.
  const y0 = Math.floor(height / 2)
  for (let y = y0; y < y0 + 6; y++) {
    const row = y * width * 4
    b.copyWithin(row + 4, row, row + (width - 1) * 4)
  }
  return { name: `synthetic-${seed}`, width, height, a, b }
}

function* realPairs() {
  for (const dir of readdirSync(join(fixturesDir, 'match-bytes')).sort()) {
    for (const file of readdirSync(join(fixturesDir, 'match-bytes', dir)).sort()) {
      const a = PNG.sync.read(readFileSync(join(fixturesDir, 'match-bytes', dir, file)))
      const b = PNG.sync.read(readFileSync(join(fixturesDir, 'mismatch', dir, file)))
      yield { name: file, width: a.width, height: a.height, a: a.data, b: b.data }
    }
  }
}

const implementations = {
  'anyformat 0.2.0 pixelmatch7': null,
  'pixelmatch 7.2.0': (p, out) => pm[7](p.a, p.b, out, p.width, p.height, OPTIONS),
  // @blazediff/core 2.x (not used by Vitest 5.1.2) has another API.
  '@blazediff/core 2.0.3 (metric yiq)': (p, out) => blaze2(
    { width: p.width, height: p.height, data: p.a },
    { width: p.width, height: p.height, data: p.b },
    {
      threshold: OPTIONS.threshold,
      antialiasing: !OPTIONS.includeAA,
      metric: 'yiq',
      output: { width: p.width, height: p.height, data: out },
      render: { alpha: OPTIONS.alpha, diffColor: OPTIONS.diffColor, aaColor: OPTIONS.aaColor },
    },
  ).count,
  'anyformat 0.2.0 pixelmatch6': null,
  'pixelmatch 6.0.0': (p, out) => pm[6](p.a, p.b, out, p.width, p.height, OPTIONS),
  'anyformat 0.2.0 pixelmatch8': null,
  'pixelmatch 8.0.0': (p, out) => pm[8](p.a, p.b, out, p.width, p.height, OPTIONS),
}
for (const algorithm of ['pixelmatch6', 'pixelmatch7', 'pixelmatch8']) {
  implementations[`anyformat 0.2.0 ${algorithm}`] = (p, out) => {
    const result = anyformat.compareImagesSync(
      { width: p.width, height: p.height, data: p.a },
      { width: p.width, height: p.height, data: p.b },
      { ...OPTIONS, algorithm, diff: 'raw' },
    )
    out.set(result.diffImage.data)
    return result.diffPixels
  }
}

checkFixtures()
await beforeSeries('parity')
const stats = {}
for (const name of Object.keys(implementations)) {
  stats[name] = { pairs: 0, sameCount: 0, sameDiffImage: 0, firstDifference: null }
}
const pairs = [...realPairs()]
const realCount = pairs.length
for (let seed = 1; seed <= 40; seed++) {
  pairs.push(synthetic(seed))
}
let differentPixels = 0
for (const pair of pairs) {
  const expectedImage = new Uint8Array(pair.a.length)
  const expected = blaze1(pair.a, pair.b, expectedImage, pair.width, pair.height, OPTIONS)
  differentPixels += expected
  for (const [name, run] of Object.entries(implementations)) {
    const image = new Uint8Array(pair.a.length)
    const count = run(pair, image)
    const s = stats[name]
    s.pairs++
    const sameImage = Buffer.compare(image, expectedImage) === 0
    if (count === expected) {
      s.sameCount++
    }
    if (sameImage) {
      s.sameDiffImage++
    }
    if ((count !== expected || !sameImage) && s.firstDifference === null) {
      s.firstDifference = `${pair.name}: count ${count} vs ${expected}${sameImage ? '' : ', other diff image'}`
    }
  }
}
const doc = {
  reference: '@blazediff/core 1.10.0 (the comparator of @vitest/browser 5.1.2)',
  options: OPTIONS,
  pairs: pairs.length,
  realPairs: realCount,
  syntheticPairs: pairs.length - realCount,
  differentPixels,
  implementations: Object.entries(stats).map(([name, s]) => ({ name, ...s })),
}
writeJson(join(resultsDir, 'parity.json'), doc)
console.log(`Reference: ${doc.reference}, Vitest default options`)
console.log(`${doc.pairs} pairs (${doc.realPairs} real, ${doc.syntheticPairs} synthetic), ${differentPixels} different pixels in total`)
console.table(Object.fromEntries(doc.implementations.map((s) => [s.name, {
  'same count': `${s.sameCount}/${s.pairs}`,
  'same diff image': `${s.sameDiffImage}/${s.pairs}`,
  'first difference': s.firstDifference ?? '',
}])))
const pm7 = stats['anyformat 0.2.0 pixelmatch7']
process.exitCode = pm7.sameCount === pm7.pairs && pm7.sameDiffImage === pm7.pairs ? 0 : 1
