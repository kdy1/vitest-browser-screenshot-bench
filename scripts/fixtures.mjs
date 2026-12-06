// Makes the reference images (fixtures/). They are not in the repository:
// they depend on the fonts and the Chromium build of the machine, so make
// them on the machine that runs the benchmark.
//
// - fixtures/match-bytes: Chromium writes them. The stock project runs the
//   suite with --update. Each test renders a page from a fixed seed.
// - fixtures/match-pixels: the same pixels, written again by pngjs with its
//   defaults. The bytes differ from the Chromium files, so Vitest cannot
//   take its byte-equality fast path and must decode and compare.
// - fixtures/mismatch: pngjs-written copies with three deterministic
//   changes:
//   1. a rectangle (25% x 25% of the image) with a color shift (R - 80,
//      G + 40) that is above the threshold,
//   2. a band of rows (10% of the height) moved one pixel to the right (like
//      a layout shift; this gives anti-aliasing candidates),
//   3. sparse noise of +-2 on every channel (below the threshold).
//
//   pnpm run fixtures
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { ASSERTIONS, checkFixtures, fixturesDir, outDir, pngFiles, requireFrom, runVitest, syncTests } from './lib.mjs'

const { PNG } = requireFrom('.')('pngjs')

// FNV-1a: a seed from the relative path of the file.
function hash(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  }
  return h >>> 0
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

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v)

function perturb(png, seed) {
  const { width, height, data } = png
  const r = rng(seed)
  const rw = Math.floor(width * 0.25)
  const rh = Math.floor(height * 0.25)
  const rx = Math.floor(r() * (width - rw))
  const ry = Math.floor(r() * (height - rh))
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const i = (y * width + x) * 4
      data[i] = clamp(data[i] - 80)
      data[i + 1] = clamp(data[i + 1] + 40)
    }
  }
  const bh = Math.max(4, Math.floor(height * 0.1))
  const by = Math.floor(r() * (height - bh))
  for (let y = by; y < by + bh; y++) {
    const row = y * width * 4
    data.copyWithin(row + 4, row, row + (width - 1) * 4)
  }
  for (let p = 0; p < width * height; p += 1 + Math.floor(r() * 31)) {
    const i = p * 4
    const n = r() < 0.5 ? -2 : 2
    data[i] = clamp(data[i] + n)
    data[i + 1] = clamp(data[i + 1] + n)
    data[i + 2] = clamp(data[i + 2] + n)
  }
}

syncTests()
rmSync(fixturesDir, { recursive: true, force: true })
const { status } = runVitest({ variant: 'stock', scenario: 'update', out: join(outDir, 'fixtures'), args: ['--update'] })
if (status !== 0) {
  process.exit(status ?? 1)
}

const source = join(fixturesDir, 'match-bytes')
const files = pngFiles(source)
if (files.length !== ASSERTIONS) {
  throw new Error(`Chromium wrote ${files.length} references, expected ${ASSERTIONS}`)
}
for (const file of files) {
  const name = relative(source, file).split('\\').join('/')
  const original = readFileSync(file)
  const png = PNG.sync.read(original)
  const same = PNG.sync.write(png)
  if (Buffer.compare(same, original) === 0) {
    throw new Error(`${name}: the pngjs file has the same bytes as the Chromium file`)
  }
  mkdirSync(dirname(join(fixturesDir, 'match-pixels', name)), { recursive: true })
  writeFileSync(join(fixturesDir, 'match-pixels', name), same)
  perturb(png, hash(name))
  mkdirSync(dirname(join(fixturesDir, 'mismatch', name)), { recursive: true })
  writeFileSync(join(fixturesDir, 'mismatch', name), PNG.sync.write(png))
}
checkFixtures()
console.log(`Wrote ${files.length} references in each of fixtures/match-bytes, fixtures/match-pixels, and fixtures/mismatch.`)
