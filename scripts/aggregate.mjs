// Aggregates the files in results/ into RESULTS.md, and puts the main tables
// into README.md between the `results:start` and `results:end` markers.
//
//   pnpm run aggregate
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { COMPRESSION_LEVELS, SETS, readJson, repoDir, resultsDir } from './lib.mjs'

const OPS = ['decode', 'compare', 'compare-diff', 'encode', 'vitest-match', 'vitest-mismatch']
const OP_TEXT = {
  'decode': 'decode 3 PNG files',
  'compare': 'compare equal images, no diff image',
  'compare-diff': 'compare different images, make a diff image',
  'encode': 'encode the diff image',
  'vitest-match': 'A2 work: 2 decodes + 1 compare',
  'vitest-mismatch': 'B work: 3 decodes + 3 compares + 1 encode',
}
const SCENARIO_NAMES = { A1: 'A1 match-bytes', A2: 'A2 match-pixels', B: 'B mismatch' }

const load = (name) => (existsSync(join(resultsDir, name)) ? readJson(join(resultsDir, name)) : null)
const f = (x, d = 3) => (x === null || x === undefined || Number.isNaN(x) ? '-' : x.toFixed(d))
const x = (a, b) => `${(a / b).toFixed(2)}x`
const pct = (a, b) => `${(100 * a / b).toFixed(1)}%`
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`
// A Markdown table. A column whose cells all start with a number is
// right-aligned.
const table = (head, rows) => [
  `| ${head.join(' | ')} |`,
  `| ${head.map((_, i) => (rows.every((r) => /^-?\d/.test(String(r[i]))) ? '---:' : '---')).join(' | ')} |`,
  ...rows.map((r) => `| ${r.join(' | ')} |`),
].join('\n')

const env = load('environment.json')
const e2e = { default: load('e2e-default.json'), encode: load('e2e-encode.json'), nfp: load('e2e-nfp.json') }
const parity = load('parity.json')
const correctness = load('correctness.json')
const earlier = load('earlier.json')
const loads = existsSync(join(resultsDir, 'load.ndjson'))
  ? readFileSync(join(resultsDir, 'load.ndjson'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  : []

function microFile(config, set) {
  return load(`micro/${config}-${set}.json`)
}
function micro(config, set, op) {
  return microFile(config, set)?.results.find((r) => r.op === op) ?? null
}

const sections = {}

// Environment
if (env) {
  sections.environment = table(['Item', 'Value'], [
    ['CPU', env.cpuModel],
    ['Cores', `${env.physicalCores ?? '-'} physical, ${env.logicalCpus} logical`],
    ['Memory', `${env.memoryGiB} GiB`],
    ['CPU frequency governor', env.cpuGovernor ?? '-'],
    ['OS', env.os],
    ['Kernel', env.kernel],
    ['Node.js', env.node],
    ['pnpm', env.pnpm],
    ['Playwright', env.playwright],
    ['Chromium (headless shell)', env.chromium],
    ['vitest, @vitest/browser', `${env.vitest}, ${env.vitestBrowser}`],
    ['pngjs, @blazediff/core (stock)', `${env.pngjs}, ${env.blazediffCore}`],
    ['@swc/anyformat-image (anyformat)', env.anyformatImage],
  ])
}

// End-to-end
function e2eRow(r) {
  return [r.id, f(r.mean), f(r.median), f(r.stddev), `${(100 * r.cv).toFixed(1)}%`, f(r.min), f(r.max)]
}
const E2E_HEAD = ['Configuration', 'Mean (s)', 'Median (s)', 'SD (s)', 'CV', 'Min (s)', 'Max (s)']
if (e2e.default) {
  const d = e2e.default
  const r = Object.fromEntries(d.results.map((y) => [y.id, y]))
  const rows = []
  for (const key of ['A1', 'A2', 'B']) {
    const stock = r[`${key}-stock`]
    for (const id of [`${key}-anyformat`, `${key}-anyformat-1thread`]) {
      const any = r[id]
      if (!any) {
        continue
      }
      rows.push([
        `${SCENARIO_NAMES[key]}${id.endsWith('1thread') ? ', anyformat 1 thread' : ''}`,
        f(stock.mean), f(any.mean), x(stock.mean, any.mean),
        f(stock.median), f(any.median), x(stock.median, any.median),
      ])
    }
  }
  sections.e2eSummary = `${d.warmup} warm-up and ${d.runs} measured runs of each configuration, interleaved.\n\n`
    + table(['Scenario', 'Stock mean (s)', 'anyformat mean (s)', 'Speedup (mean)', 'Stock median (s)', 'anyformat median (s)', 'Speedup (median)'], rows)
  // Time above A1: A1 has the same browser work and no codec work.
  const above = []
  for (const key of ['A2', 'B']) {
    for (const id of [`${key}-anyformat`, `${key}-anyformat-1thread`]) {
      if (!r[id]) {
        continue
      }
      const s = r[`${key}-stock`].mean - r['A1-stock'].mean
      const a = r[id].mean - r['A1-anyformat'].mean
      above.push([`${SCENARIO_NAMES[key]}${id.endsWith('1thread') ? ', anyformat 1 thread' : ''}`, f(s), f(a), x(s, a)])
    }
  }
  sections.e2eAboveA1 = table(['Scenario', 'Stock: mean - A1 mean (s)', 'anyformat: mean - A1 mean (s)', 'Ratio'], above)
  sections.e2eDefault = table(E2E_HEAD, d.results.map(e2eRow))
}
if (e2e.encode) {
  const d = e2e.encode
  const stock = d.results.find((y) => y.id === 'B-stock')
  sections.e2eEncode = `Scenario B. ${d.warmup} warm-up and ${d.runs} measured runs of each configuration, interleaved. "Diff files" is the total size of the 66 diff images that Vitest wrote.\n\n`
    + table(['Configuration', 'Mean (s)', 'Median (s)', 'SD (s)', 'Min (s)', 'Max (s)', 'Speedup (mean)', 'Diff files', 'Size vs pngjs'],
      d.results.map((y) => [y.id, f(y.mean), f(y.median), f(y.stddev), f(y.min), f(y.max), x(stock.mean, y.mean), mb(y.diffBytes), pct(y.diffBytes, stock.diffBytes)]))
}
if (e2e.nfp) {
  const d = e2e.nfp
  sections.e2eNfp = `\`--no-file-parallelism\`: Vitest runs one test file at a time. ${d.warmup} warm-up and ${d.runs} measured runs of each configuration, interleaved.\n\n`
    + table(E2E_HEAD, d.results.map(e2eRow))
}

// Micro
if (microFile('stock', 'full-page')) {
  const rows = []
  const suite = {}
  for (const set of Object.keys(SETS)) {
    for (const op of OPS) {
      const s = micro('stock', set, op)
      const a = micro('anyformat', set, op)
      const a1 = micro('anyformat-1thread', set, op)
      rows.push([set, op, `${f(s.median)} / ${f(s.p95)}`, `${f(a.median)} / ${f(a.p95)}`, x(s.median, a.median), `${f(a1.median)} / ${f(a1.p95)}`, x(s.median, a1.median)])
      suite[op] ??= { stock: 0, anyformat: 0, one: 0 }
      suite[op].stock += s.median * SETS[set].count
      suite[op].anyformat += a.median * SETS[set].count
      suite[op].one += a1.median * SETS[set].count
    }
  }
  const passes = Object.keys(SETS).map((set) => `${set} ${microFile('stock', set).warmup} + ${microFile('stock', set).passes}`).join(', ')
  sections.microPerOp = `Milliseconds per image, median / p95 of the passes. Warm-up + measured passes: ${passes}.\n\n`
    + table(['Set', 'Operation', 'Stock', 'anyformat', 'Speedup', 'anyformat 1 thread', 'Speedup'], rows)
  sections.microSuite = 'Milliseconds for the whole suite (66 images): the sum of median x number of images.\n\n'
    + table(['Operation', 'What it does per image', 'Stock', 'anyformat', 'Speedup', 'anyformat 1 thread', 'Speedup'],
      OPS.map((op) => [op, OP_TEXT[op], f(suite[op].stock, 0), f(suite[op].anyformat, 0), x(suite[op].stock, suite[op].anyformat), f(suite[op].one, 0), x(suite[op].stock, suite[op].one)]))
  const fullRows = OPS.map((op) => {
    const s = micro('stock', 'full-page', op)
    const a = micro('anyformat', 'full-page', op)
    const a1 = micro('anyformat-1thread', 'full-page', op)
    return [op, f(s.median), f(a.median), x(s.median, a.median), f(a1.median), x(s.median, a1.median)]
  })
  sections.microFullPage = 'Milliseconds per 1920 x 3000 image (median).\n\n'
    + table(['Operation', 'Stock', 'anyformat', 'Speedup', 'anyformat 1 thread', 'Speedup'], fullRows)

  // Encode per compression level
  if (microFile('anyformat-encode-fast', 'full-page')) {
    const ms = { pngjs: 0 }
    const bytes = { pngjs: 0 }
    const setRows = []
    for (const set of Object.keys(SETS)) {
      const s = microFile('stock', set)
      const se = micro('stock', set, 'encode')
      ms.pngjs += se.median * SETS[set].count
      bytes.pngjs += s.encodedDiffBytes
      const row = [set, `${f(se.median, 2)} (${mb(s.encodedDiffBytes)})`]
      for (const level of COMPRESSION_LEVELS) {
        const d = microFile(`anyformat-encode-${level}`, set)
        ms[level] = (ms[level] ?? 0) + d.results[0].median * SETS[set].count
        bytes[level] = (bytes[level] ?? 0) + d.encodedDiffBytes
        row.push(`${f(d.results[0].median, 2)} (${mb(d.encodedDiffBytes)})`)
      }
      setRows.push(row)
    }
    const levels = ['pngjs', ...COMPRESSION_LEVELS]
    sections.microEncode = 'Encode of the diff images. Per set: milliseconds per image (median) and the total size of the encoded files. pngjs uses zlib level 9 with the Z_RLE strategy. anyformat levels: none (stored), fastest (zlib 1, Up filter), fast (zlib 3, adaptive filter), balanced (zlib 6, adaptive filter), high (zlib 9, adaptive filter).\n\n'
      + table(['Set', 'pngjs', ...COMPRESSION_LEVELS], setRows)
      + '\n\n'
      + table(['Whole suite', ...levels], [
        ['Encode ms (sum)', ...levels.map((l) => f(ms[l], 0))],
        ['Speedup vs pngjs', ...levels.map((l) => x(ms.pngjs, ms[l]))],
        ['Bytes', ...levels.map((l) => String(bytes[l]))],
        ['Size vs pngjs', ...levels.map((l) => pct(bytes[l], bytes.pngjs))],
      ])
  }
}

// Parity
if (parity) {
  sections.parity = `Reference: ${parity.reference}, with the Vitest default options. ${parity.pairs} image pairs (${parity.realPairs} real, ${parity.syntheticPairs} synthetic with semi-transparent pixels), ${parity.differentPixels} different pixels in total. The patch uses \`algorithm: 'pixelmatch7'\`.\n\n`
    + table(['Implementation', 'Same count', 'Same diff image', 'First difference'],
      parity.implementations.map((s) => [s.name, `${s.sameCount}/${s.pairs}`, `${s.sameDiffImage}/${s.pairs}`, s.firstDifference ?? '']))
}

// Correctness
if (correctness) {
  const lines = []
  let section = ''
  for (const c of correctness.checks) {
    if (c.section !== section) {
      section = c.section
      lines.push(`- ${section}`)
    }
    lines.push(`  - ${c.ok ? 'ok' : 'FAIL'}: ${c.message}`)
  }
  for (const n of correctness.notes) {
    lines.push(`- Note (${n.section}): ${n.message}`)
  }
  sections.correctnessSummary = `${correctness.passed} of ${correctness.passed + correctness.failed} checks passed (anyformat compression \`${correctness.compression}\`).`
  sections.correctness = `${sections.correctnessSummary}\n\n${lines.join('\n')}`
}

// Load
if (loads.length) {
  sections.load = 'The load and the CPU use just before each series (from results/load.ndjson). No other benchmark ran during a series.\n\n'
    + table(['Series', 'Start (UTC)', 'Load 1/5/15 min', 'CPU idle', 'Busiest process (CPU %)'],
      loads.map((l) => [l.series, l.date.replace('T', ' ').replace(/\.\d+Z$/, ''), l.loadavg.join(' / '), l.cpuIdlePercent === null ? '-' : `${l.cpuIdlePercent}%`, l.busiestProcessCpuPercent ?? '-']))
}

// Earlier run
if (earlier && e2e.default && microFile('stock', 'full-page')) {
  const now = Object.fromEntries(e2e.default.results.map((y) => [y.id, y]))
  const old = Object.fromEntries(earlier.e2eDefault.map((y) => [y.id, y]))
  const rows = []
  for (const key of ['A1', 'A2', 'B']) {
    for (const suffix of ['', '-1thread']) {
      const id = `${key}-anyformat${suffix}`
      if (!now[id] || !old[id]) {
        continue
      }
      rows.push([
        `E2E ${SCENARIO_NAMES[key]}${suffix ? ', 1 thread' : ''}`,
        `${f(old[`${key}-stock`].mean)} -> ${f(old[id].mean)} s (${x(old[`${key}-stock`].mean, old[id].mean)})`,
        `${f(now[`${key}-stock`].mean)} -> ${f(now[id].mean)} s (${x(now[`${key}-stock`].mean, now[id].mean)})`,
      ])
    }
  }
  for (const op of ['decode', 'compare', 'compare-diff', 'encode', 'vitest-match', 'vitest-mismatch']) {
    for (const [config, label] of [['anyformat', ''], ['anyformat-1thread', ', 1 thread']]) {
      const os = earlier.microMedians['stock-full-page'][op]
      const oa = earlier.microMedians[`${config}-full-page`][op]
      const ns = micro('stock', 'full-page', op).median
      const na = micro(config, 'full-page', op).median
      rows.push([`Micro full-page ${op}${label}`, `${f(os, 1)} -> ${f(oa, 1)} ms (${x(os, oa)})`, `${f(ns, 1)} -> ${f(na, 1)} ms (${x(ns, na)})`])
    }
  }
  sections.earlier = `${earlier.description}\n\nEach cell is stock -> anyformat (mean for E2E, median for micro) and the speedup.\n\n`
    + table(['Measurement', `Earlier (${earlier.anyformat}, compression ${earlier.compression})`, `This run (0.2.0, compression fast)`], rows)
}

const period = [e2e.default, e2e.encode, e2e.nfp].filter(Boolean)
const dates = period.flatMap((d) => [d.startedAt, d.finishedAt]).sort()
const generated = dates.length ? `The end-to-end series ran from ${dates[0].replace('T', ' ').replace(/\.\d+Z$/, '')} to ${dates.at(-1).replace('T', ' ').replace(/\.\d+Z$/, '')} UTC.` : ''

const parts = [
  '# Results',
  `Generated by \`pnpm run aggregate\` from the files in [results/](results/). ${generated} See [README.md](README.md) for what each scenario measures and for the caveats.`,
  ['## Environment', sections.environment],
  ['## End-to-end: summary', sections.e2eSummary],
  ['## End-to-end: time above A1', sections.e2eAboveA1 && `A1 does the same browser work as A2 and B, but no codec or comparator work. The time above A1 is an estimate of the time of the codec and the comparator, and of the waits that they cause.\n\n${sections.e2eAboveA1}`],
  ['## End-to-end: all configurations', sections.e2eDefault],
  ['## End-to-end: PNG compression level', sections.e2eEncode],
  ['## End-to-end: no file parallelism', sections.e2eNfp],
  ['## Micro: whole suite', sections.microSuite],
  ['## Micro: per operation and set', sections.microPerOp],
  ['## Micro: encode per compression level', sections.microEncode],
  ['## Comparator parity', sections.parity],
  ['## Correctness', sections.correctness],
  ['## Comparison with the earlier run', sections.earlier],
  ['## Load before each series', sections.load],
]
const md = parts.filter((p) => (Array.isArray(p) ? p[1] : true)).map((p) => (Array.isArray(p) ? `${p[0]}\n\n${p[1]}` : p)).join('\n\n')
writeFileSync(join(repoDir, 'RESULTS.md'), `${md}\n`)
console.log('Wrote RESULTS.md')

// README: the main tables.
const readmePath = join(repoDir, 'README.md')
if (existsSync(readmePath)) {
  const readme = readFileSync(readmePath, 'utf8')
  const start = '<!-- results:start -->'
  const end = '<!-- results:end -->'
  const i = readme.indexOf(start)
  const j = readme.indexOf(end)
  if (i >= 0 && j > i) {
    const block = [
      '<!-- This block is generated by `pnpm run aggregate`. Do not edit it. -->',
      `${generated} All tables, with the spread of each number, are in [RESULTS.md](RESULTS.md).`,
      ['### Environment', sections.environment],
      ['### End-to-end', sections.e2eSummary],
      ['### End-to-end: time above A1', sections.e2eAboveA1],
      ['### End-to-end: PNG compression level', sections.e2eEncode],
      ['### Micro: whole suite', sections.microSuite],
      ['### Micro: one 1920 x 3000 image', sections.microFullPage],
      ['### Comparator parity', sections.parity],
      ['### Correctness', sections.correctnessSummary && `${sections.correctnessSummary} The list is in [RESULTS.md](RESULTS.md#correctness).`],
      ['### Comparison with the earlier run', sections.earlier],
    ].filter((p) => (Array.isArray(p) ? p[1] : true)).map((p) => (Array.isArray(p) ? `${p[0]}\n\n${p[1]}` : p)).join('\n\n')
    writeFileSync(readmePath, `${readme.slice(0, i + start.length)}\n\n${block}\n\n${readme.slice(j)}`)
    console.log('Updated README.md')
  }
}
