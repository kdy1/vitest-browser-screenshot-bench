// The correctness check: the anyformat project must give the same results
// as the stock project.
//
//   pnpm run check:correctness
//
// It runs Vitest once for each project and scenario (6 runs) into
// out/correctness/, with the JSON reporter and a module trace
// (scripts/trace.mjs). Do not use these runs for timing. Then it checks:
//
// 1. Every assertion has the same status in both projects.
// 2. Mismatch scenario: the same mismatched pixel count and ratio for every
//    assertion, equal to an independent @blazediff/core 1.10.0 count on the
//    files; byte-identical "actual" files; pixel-identical diff images.
// 3. Both codecs decode every reference, screenshot, and diff file to the
//    same RGBA bytes and metadata.
// 4. Both comparators give the same result (pass, message, diff bytes) for
//    the Vitest defaults and for other values of each option.
// 5. The anyformat encoder output decodes to the input pixels. The sizes of
//    the encoded diff images.
// 6. The anyformat project does not load pngjs or @blazediff/core; the stock
//    project does.
// 7. The match-bytes scenario takes the byte-equality fast path for every
//    assertion. The other scenarios never do.
//
// The result goes to results/correctness.json.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { ASSERTIONS, SCENARIOS, VARIANTS, beforeSeries, checkFixtures, fixturesDir, outDir, pngFiles, repoDir, requireFrom, resultsDir, runVitest, syncTests, totalSize, walk, writeJson } from './lib.mjs'
import { distFile, loadVariant } from './variant-codec.mjs'

const require = requireFrom('.')
const { PNG } = require('pngjs')
const blazediff = require('@blazediff/core').diff

const scenarios = Object.values(SCENARIOS)
const runDir = join(outDir, 'correctness')
const skipRuns = process.argv.includes('--skip-runs')

checkFixtures()
await beforeSeries('correctness')
if (!skipRuns) {
  syncTests()
  const traceUrl = pathToFileURL(join(repoDir, 'scripts/trace.mjs')).href
  for (const variant of VARIANTS) {
    for (const scenario of scenarios) {
      console.log(`== run: ${variant} ${scenario}`)
      const out = join(runDir, variant, scenario)
      const { status } = runVitest({
        variant,
        scenario,
        out,
        args: ['--reporter=dot', '--reporter=json', `--outputFile.json=${join(out, 'report.json')}`],
        env: { BENCH_TRACE_DIR: join(out, 'trace'), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${traceUrl}`.trim() },
      })
      if (status !== 0) {
        process.exit(status ?? 1)
      }
    }
  }
}

const stock = await loadVariant('stock')
const any = await loadVariant('anyformat')
const checks = []
const notes = []
function check(section, ok, message) {
  checks.push({ section, ok, message })
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${message}`)
}
function note(section, message) {
  notes.push({ section, message })
  console.log(`       ${message}`)
}

function results(variant, scenario) {
  const report = JSON.parse(readFileSync(join(runDir, variant, scenario, 'report.json'), 'utf8'))
  const map = new Map()
  for (const file of report.testResults) {
    for (const test of file.assertionResults) {
      map.set(`${basename(file.name)} > ${test.fullName}`, test.status)
    }
  }
  return map
}

function outcomes(variant) {
  const map = new Map()
  for (const line of readFileSync(join(runDir, variant, 'mismatch/outcomes.ndjson'), 'utf8').split('\n').filter(Boolean)) {
    const { name, message } = JSON.parse(line)
    // Remove the ANSI colors and the paths, which differ by project.
    const plain = message.replace(/\x1B\[[0-9;]*m/g, '')
    const match = /(\d+) pixels \(ratio ([\d.]+)\) differ/.exec(plain)
    map.set(name, { pixels: match ? Number(match[1]) : null, ratio: match ? match[2] : null })
  }
  return map
}

let section = '1. Assertion results'
console.log(section)
for (const scenario of scenarios) {
  const a = results('stock', scenario)
  const b = results('anyformat', scenario)
  const same = a.size === b.size && [...a].every(([name, status]) => b.get(name) === status)
  const passed = [...a.values()].filter((s) => s === 'passed').length
  check(section, same, `${scenario}: ${a.size} assertions, the same status in both projects`)
  check(section, a.size === ASSERTIONS && passed === ASSERTIONS, `${scenario}: ${passed}/${ASSERTIONS} passed${scenario === 'mismatch' ? ' (each test caught the expected mismatch)' : ''}`)
}

section = '2. Mismatch scenario'
console.log(section)
const diffSizes = { stock: 0, anyformat: 0 }
{
  const a = outcomes('stock')
  const b = outcomes('anyformat')
  check(section, a.size === ASSERTIONS && b.size === ASSERTIONS, `${a.size} and ${b.size} recorded mismatches`)
  check(section, [...a].every(([name, o]) => o.pixels !== null && isDeepStrictEqual(b.get(name), o)), 'the same mismatched pixel count and ratio for every assertion')
  let total = 0
  let independent = true
  let actualSame = true
  let diffSame = true
  let diffFiles = 0
  const stockDiffs = join(runDir, 'stock/mismatch/diffs')
  for (const file of walk(stockDiffs)) {
    const name = relative(stockDiffs, file)
    const other = join(runDir, 'anyformat/mismatch/diffs', name)
    if (!existsSync(other)) {
      check(section, false, `${name} exists in the anyformat output`)
      continue
    }
    if (name.includes('-actual-')) {
      actualSame &&= Buffer.compare(readFileSync(file), readFileSync(other)) === 0
      const test = basename(name).replace(/-actual-chromium-.*$/, '')
      const actual = PNG.sync.read(readFileSync(file))
      const reference = PNG.sync.read(readFileSync(join(fixturesDir, 'mismatch', name.replace('-actual-', '-'))))
      const count = blazediff(reference.data, actual.data, undefined, actual.width, actual.height, { threshold: 0.1 })
      independent &&= a.get(test)?.pixels === count
      total += count
    } else if (name.includes('-diff-')) {
      diffFiles++
      const x = PNG.sync.read(readFileSync(file))
      const y = PNG.sync.read(readFileSync(other))
      diffSame &&= x.width === y.width && x.height === y.height && Buffer.compare(x.data, y.data) === 0
    }
  }
  diffSizes.stock = totalSize(pngFiles(stockDiffs).filter((f) => f.includes('-diff-')))
  diffSizes.anyformat = totalSize(pngFiles(join(runDir, 'anyformat/mismatch/diffs')).filter((f) => f.includes('-diff-')))
  check(section, independent, `the counts equal @blazediff/core 1.10.0 on the reference and actual files (${total} pixels in total)`)
  check(section, actualSame, 'the actual screenshots are byte-identical (both are the Chromium PNG)')
  check(section, diffFiles === ASSERTIONS && diffSame, `${diffFiles} diff images, pixel-identical (decoded with pngjs)`)
  note(section, `diff image files that Vitest wrote: stock (pngjs) ${diffSizes.stock} bytes, anyformat ${diffSizes.anyformat} bytes (${(diffSizes.anyformat / diffSizes.stock * 100).toFixed(1)}%)`)
}

section = '3. Decode'
console.log(section)
{
  const files = [
    ...pngFiles(fixturesDir),
    ...pngFiles(join(runDir, 'stock/mismatch/diffs')),
    ...pngFiles(join(runDir, 'anyformat/mismatch/diffs')),
  ]
  let same = 0
  let pngjsSame = 0
  const colorTypes = new Set()
  for (const file of files) {
    const buffer = readFileSync(file)
    const x = stock.codec.decode(buffer, {})
    const y = any.codec.decode(buffer, {})
    colorTypes.add(`${x.metadata.colorType}/${x.metadata.depth}`)
    if (isDeepStrictEqual(x.metadata, y.metadata) && Buffer.compare(x.data, y.data) === 0) {
      same++
    }
    if (Buffer.compare(PNG.sync.read(buffer).data, y.data) === 0) {
      pngjsSame++
    }
  }
  check(section, same === files.length, `${same}/${files.length} files: the same RGBA bytes and metadata from both codecs (color type/bit depth: ${[...colorTypes].sort().join(', ')})`)
  check(section, pngjsSame === files.length, `${pngjsSame}/${files.length} files: the anyformat data equals the PNG.sync.read data`)
}

section = '4. Comparator'
console.log(section)
{
  const pairs = []
  for (const dir of readdirSync(join(fixturesDir, 'match-bytes')).sort()) {
    for (const file of readdirSync(join(fixturesDir, 'match-bytes', dir)).sort().slice(0, 3)) {
      const decode = (set) => stock.codec.decode(readFileSync(join(fixturesDir, set, dir, file)), {})
      pairs.push({ name: file, a: decode('mismatch'), b: decode('match-bytes') })
      pairs.push({ name: `${file} (equal)`, a: decode('match-pixels'), b: decode('match-bytes') })
    }
  }
  // Semi-transparent synthetic images, which screenshots do not have.
  for (let seed = 1; seed <= 6; seed++) {
    const width = 97 + seed * 13
    const height = 61 + seed * 7
    const a = Buffer.alloc(width * height * 4)
    for (let i = 0; i < a.length; i++) {
      a[i] = (i * 7 + seed * 31 + ((i >> 9) * 13)) & 255
    }
    const b = Buffer.from(a)
    for (let i = 0; i < b.length; i += 4 * (3 + seed)) {
      b[i] ^= 0x5A
      b[i + 3] = (b[i + 3] + 77) & 255
    }
    const metadata = { width, height }
    pairs.push({ name: `synthetic-${seed}`, a: { metadata, data: a }, b: { metadata, data: b } })
  }
  const optionSets = [
    {},
    { threshold: 0 },
    { threshold: 0.05 },
    { threshold: 0.3 },
    { includeAA: true },
    { diffMask: true },
    { diffColorAlt: [0, 255, 0] },
    { alpha: 0.5, aaColor: [0, 0, 255], diffColor: [255, 0, 255] },
    { allowedMismatchedPixels: 100 },
    { allowedMismatchedPixelRatio: 0.07 },
    { allowedMismatchedPixels: 1e9, allowedMismatchedPixelRatio: 0.5 },
  ]
  for (const options of optionSets) {
    let same = 0
    let total = 0
    let first = ''
    for (const pair of pairs) {
      for (const createDiff of [false, true]) {
        total++
        const x = stock.pixelmatch(pair.a, pair.b, { ...options, createDiff })
        const y = any.pixelmatch(pair.a, pair.b, { ...options, createDiff })
        const ok = x.pass === y.pass && x.message === y.message
          && (x.diff === null ? y.diff === null : y.diff !== null && Buffer.compare(x.diff, y.diff) === 0)
        if (ok) {
          same++
        } else if (!first) {
          first = `; first difference: ${pair.name} createDiff=${createDiff}: ${x.message} / ${y.message}`
        }
      }
    }
    check(section, same === total, `options ${JSON.stringify(options)}: ${same}/${total} results identical (pass, message, diff bytes)${first}`)
  }
  const sizeError = any.pixelmatch(pairs[0].a, pairs.at(-1).b, {})
  const sizeErrorStock = stock.pixelmatch(pairs[0].a, pairs.at(-1).b, {})
  check(section, isDeepStrictEqual(sizeError, sizeErrorStock), 'a size mismatch gives the same result')
}

section = '5. Encode'
console.log(section)
const encodeSizes = { stock: 0, anyformat: 0 }
{
  let roundTrip = true
  let images = 0
  for (const file of pngFiles(join(runDir, 'stock/mismatch/diffs'))) {
    if (!file.includes('-diff-')) {
      continue
    }
    images++
    const image = stock.codec.decode(readFileSync(file), {})
    const x = stock.codec.encode(image, {})
    const y = any.codec.encode(image, {})
    encodeSizes.stock += x.length
    encodeSizes.anyformat += y.length
    roundTrip &&= Buffer.compare(PNG.sync.read(y).data, image.data) === 0
      && Buffer.compare(PNG.sync.read(x).data, image.data) === 0
  }
  check(section, roundTrip && images === ASSERTIONS, `${images} diff images: the encoded files of both codecs decode to the input pixels`)
  note(section, `encoded diff images: pngjs ${encodeSizes.stock} bytes, anyformat ${process.env.VITEST_ANYFORMAT_PNG_COMPRESSION || 'fast'} ${encodeSizes.anyformat} bytes (${(encodeSizes.anyformat / encodeSizes.stock * 100).toFixed(1)}%)`)
}

section = '6. Modules'
console.log(section)
{
  const forbidden = /\/(pngjs|@blazediff\/core)\//
  for (const variant of VARIANTS) {
    const loaded = new Set()
    for (const scenario of scenarios) {
      for (const file of walk(join(runDir, variant, scenario, 'trace'))) {
        for (const url of JSON.parse(readFileSync(file, 'utf8')).modules) {
          loaded.add(url)
        }
      }
    }
    const bad = [...loaded].filter((u) => forbidden.test(u))
    const addon = [...loaded].filter((u) => u.startsWith('dlopen:') && u.includes('anyformat-image'))
    const browser = [...loaded].filter((u) => u.includes('/@vitest/browser/dist/index.js'))
    if (variant === 'anyformat') {
      check(section, bad.length === 0, `anyformat: no pngjs or @blazediff/core module loaded (${loaded.size} modules traced)`)
      check(section, addon.length === 1, `anyformat: loads the native addon ${addon.map((u) => basename(u)).join(', ')}`)
      check(section, browser.length === 1 && browser[0].includes('_patch_hash='), 'anyformat: loads the patched @vitest/browser')
    } else {
      const packages = [...new Set(bad.map((u) => u.match(forbidden)[1]))].sort()
      check(section, packages.length === 2 && addon.length === 0, `stock (control): loads ${packages.join(' and ')}, and no anyformat addon`)
    }
  }
  const store = readdirSync(join(repoDir, 'anyformat/node_modules/.pnpm'))
  check(section, !store.some((d) => /^(pngjs|@blazediff)/.test(d)), 'anyformat: pngjs and @blazediff/core are not installed')
  const patched = readFileSync(distFile('anyformat'), 'utf8')
  check(section, !/from '(pngjs|@blazediff\/core)'|PNG\.sync|new PNG\(/.test(patched) && patched.includes("from '@swc/anyformat-image'"), 'anyformat: the patched dist/index.js imports @swc/anyformat-image and not pngjs or @blazediff/core')
}

section = '7. Reference fast path'
console.log(section)
for (const variant of VARIANTS) {
  for (const scenario of scenarios) {
    const counts = { pngCompare: 0, pngEqual: 0 }
    for (const file of walk(join(runDir, variant, scenario, 'trace'))) {
      const c = JSON.parse(readFileSync(file, 'utf8')).counts
      counts.pngCompare += c.pngCompare
      counts.pngEqual += c.pngEqual
    }
    const expected = scenario === 'match-bytes' ? ASSERTIONS : 0
    check(section, counts.pngCompare === ASSERTIONS && counts.pngEqual === expected, `${variant} ${scenario}: ${counts.pngEqual}/${counts.pngCompare} references byte-equal to the first screenshot (expected ${expected})`)
  }
}

const failures = checks.filter((c) => !c.ok).length
writeJson(join(resultsDir, 'correctness.json'), {
  compression: process.env.VITEST_ANYFORMAT_PNG_COMPRESSION || 'fast',
  passed: checks.length - failures,
  failed: failures,
  checks,
  notes,
  diffFileBytes: diffSizes,
  encodedDiffBytes: encodeSizes,
})
console.log(failures === 0 ? `\nAll ${checks.length} checks passed.` : `\n${failures} of ${checks.length} checks failed.`)
process.exitCode = failures === 0 ? 0 : 1
