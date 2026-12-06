// One micro benchmark process: one project, one image set, some operations.
// scripts/micro.mjs starts it. The codec and the comparator are the exact
// code of the project's @vitest/browser (see variant-codec.mjs). Node.js
// only, no browser.
//
//   node scripts/micro-worker.mjs --variant V --set S --ops a,b --warmup W --passes N --out FILE
//
// One pass calls the operation once for every image of the set. The result of
// a pass is its time divided by the number of images (ms per image). The
// inputs are read and decoded before the timing.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETS, fixturesDir, parseFlags, stats, writeJson } from './lib.mjs'
import { loadVariant } from './variant-codec.mjs'

export const OPS = ['decode', 'compare', 'compare-diff', 'encode', 'vitest-match', 'vitest-mismatch']
const flags = parseFlags(process.argv.slice(2), { variant: '', set: '', ops: OPS.join(','), warmup: 2, passes: 10, out: '' })

const { codec, pixelmatch } = await loadVariant(flags.variant)
const set = SETS[flags.set]
if (!set) {
  throw new Error(`Unknown set ${flags.set}`)
}
const images = []
for (const name of readdirSync(join(fixturesDir, 'match-bytes', set.file)).sort()) {
  const read = (dir) => readFileSync(join(fixturesDir, dir, set.file, name))
  const image = { name, screenshot: read('match-bytes'), reference: read('match-pixels'), changed: read('mismatch') }
  image.screenshotImage = codec.decode(image.screenshot, {})
  image.referenceImage = codec.decode(image.reference, {})
  image.changedImage = codec.decode(image.changed, {})
  image.diffImage = {
    data: pixelmatch(image.changedImage, image.screenshotImage, { createDiff: true }).diff,
    metadata: image.changedImage.metadata,
  }
  images.push(image)
}

let sink = 0
// What each operation does for one image.
const work = {
  // Decode three files: the screenshot, the equal reference, the changed reference.
  'decode': (im) => {
    sink += codec.decode(im.screenshot, {}).data.length
    sink += codec.decode(im.reference, {}).data.length
    sink += codec.decode(im.changed, {}).data.length
  },
  // Compare two equal images, without a diff image.
  'compare': (im) => {
    if (!pixelmatch(im.referenceImage, im.screenshotImage, { createDiff: false }).pass) {
      throw new Error(`${im.name}: the reference does not match`)
    }
  },
  // Compare two different images and make a diff image.
  'compare-diff': (im) => {
    const result = pixelmatch(im.changedImage, im.screenshotImage, { createDiff: true })
    if (result.pass) {
      throw new Error(`${im.name}: the changed reference matches`)
    }
    sink += result.diff.length
  },
  // Encode the diff image.
  'encode': (im) => {
    sink += codec.encode(im.diffImage, {}).length
  },
  // The codec work of A2: decode the reference and the screenshot, compare once.
  'vitest-match': (im) => {
    const reference = codec.decode(im.reference, {})
    const actual = codec.decode(im.screenshot, {})
    if (!pixelmatch(reference, actual, { createDiff: false }).pass) {
      throw new Error(`${im.name}: the reference does not match`)
    }
  },
  // The codec work of B: 3 decodes, 3 compares (the last with a diff image), 1 encode.
  'vitest-mismatch': (im) => {
    const reference = codec.decode(im.changed, {})
    const first = codec.decode(im.screenshot, {})
    pixelmatch(reference, first, { createDiff: false })
    const second = codec.decode(im.screenshot, {})
    pixelmatch(first, second, { createDiff: false })
    const result = pixelmatch(reference, second, { createDiff: true })
    sink += codec.encode({ data: result.diff, metadata: reference.metadata }, {}).length
  },
}

const results = []
for (const op of flags.ops.split(',')) {
  if (!work[op]) {
    throw new Error(`Unknown op ${op}`)
  }
  const samples = []
  for (let p = 0; p < flags.warmup + flags.passes; p++) {
    const start = process.hrtime.bigint()
    for (const im of images) {
      work[op](im)
    }
    const ms = Number(process.hrtime.bigint() - start) / 1e6
    if (p >= flags.warmup) {
      samples.push(ms / images.length)
    }
  }
  const s = stats(samples)
  results.push({ op, ...s, samples })
  console.error(`  ${flags.variant} threads=${process.env.RAYON_NUM_THREADS ?? 'default'} compression=${process.env.VITEST_ANYFORMAT_PNG_COMPRESSION ?? 'default'} ${flags.set} ${op}: median ${s.median.toFixed(3)} ms, p95 ${s.p95.toFixed(3)} ms, cv ${(s.cv * 100).toFixed(1)}%`)
}
let encodedDiffBytes = 0
for (const im of images) {
  encodedDiffBytes += codec.encode(im.diffImage, {}).length
}
writeJson(flags.out, {
  variant: flags.variant,
  rayonThreads: process.env.RAYON_NUM_THREADS ?? 'default',
  compression: process.env.VITEST_ANYFORMAT_PNG_COMPRESSION ?? 'default',
  set: flags.set,
  images: images.length,
  warmup: flags.warmup,
  passes: flags.passes,
  unit: 'ms per image (one pass calls the operation once for every image of the set)',
  encodedDiffBytes,
  results,
  sink,
})
