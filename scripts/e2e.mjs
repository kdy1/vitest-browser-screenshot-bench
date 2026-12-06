// The end-to-end series: the wall time of whole Vitest runs.
//
//   pnpm run bench:e2e [--group default|encode|nfp|all] [--warmup 2] [--runs 10]
//
// Each group runs a list of configurations interleaved: `warmup` rounds,
// then `runs` measured rounds. Each round runs every configuration once, in a
// rotated order, so that slow drift (heat, background load) affects all
// configurations equally. The time of a run is the wall time of the Vitest
// process (`vitest run`), from spawn to exit, as hyperfine measures it. It
// includes the start of Vitest, Vite, and Chromium.
//
// Groups:
// - default: A1, A2, and B in both projects, and A2 and B of anyformat with
//   RAYON_NUM_THREADS=1 (one thread for anyformat).
// - encode: B of stock, and B of anyformat with each PNG compression level.
// - nfp: A1, A2, and B with --no-file-parallelism (one test file at a time).
//
// The results go to results/e2e-<group>.json. The output of each Vitest run
// goes to out/logs/ (not in the repository).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { collectEnvironment } from './environment.mjs'
import { ASSERTIONS, COMPRESSION_LEVELS, SCENARIOS, beforeSeries, checkFixtures, outDir, parseFlags, pngFiles, resultsDir, runVitest, stats, syncTests, totalSize, writeJson } from './lib.mjs'

const flags = parseFlags(process.argv.slice(2), { group: 'default', warmup: 2, runs: 10 })

function config(id, variant, key, { env = {}, args = [] } = {}) {
  return { id, variant, scenario: SCENARIOS[key], env, args, times: [] }
}

const GROUPS = {
  default: () => [
    config('A1-stock', 'stock', 'A1'),
    config('A1-anyformat', 'anyformat', 'A1'),
    config('A2-stock', 'stock', 'A2'),
    config('A2-anyformat', 'anyformat', 'A2'),
    config('A2-anyformat-1thread', 'anyformat', 'A2', { env: { RAYON_NUM_THREADS: '1' } }),
    config('B-stock', 'stock', 'B'),
    config('B-anyformat', 'anyformat', 'B'),
    config('B-anyformat-1thread', 'anyformat', 'B', { env: { RAYON_NUM_THREADS: '1' } }),
  ],
  encode: () => [
    config('B-stock', 'stock', 'B'),
    ...COMPRESSION_LEVELS.map((level) => config(`B-anyformat-${level}`, 'anyformat', 'B', { env: { VITEST_ANYFORMAT_PNG_COMPRESSION: level } })),
  ],
  nfp: () => ['A1', 'A2', 'B'].flatMap((key) => ['stock', 'anyformat'].map((variant) =>
    config(`${key}-${variant}-nfp`, variant, key, { args: ['--no-file-parallelism'] }))),
}

const groups = flags.group === 'all' ? Object.keys(GROUPS) : flags.group.split(',')
for (const group of groups) {
  if (!(group in GROUPS)) {
    throw new Error(`Unknown group ${group}. Groups: ${Object.keys(GROUPS).join(', ')}, all`)
  }
}

checkFixtures()
syncTests()
const environment = await collectEnvironment()
writeJson(join(resultsDir, 'environment.json'), environment)

for (const group of groups) {
  const configs = GROUPS[group]()
  const load = await beforeSeries(`e2e-${group}`)
  const startedAt = new Date().toISOString()
  for (let round = 0; round < flags.warmup + flags.runs; round++) {
    const warmup = round < flags.warmup
    for (let i = 0; i < configs.length; i++) {
      const c = configs[(i + round) % configs.length]
      const out = join(outDir, 'e2e', c.id)
      const { status, seconds } = runVitest({
        variant: c.variant,
        scenario: c.scenario,
        out,
        args: c.args,
        env: c.env,
        log: join(outDir, 'logs', `e2e-${group}`, `${c.id}.log`),
      })
      if (status !== 0) {
        console.error(`FAILED: ${c.id} (exit ${status}); see out/logs/e2e-${group}/${c.id}.log`)
        process.exit(1)
      }
      // In the mismatch scenario, every assertion must record its mismatch.
      if (c.scenario === 'mismatch') {
        const file = join(out, 'outcomes.ndjson')
        const n = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').length : 0
        if (n !== ASSERTIONS) {
          console.error(`FAILED: ${c.id} recorded ${n} mismatches, expected ${ASSERTIONS}`)
          process.exit(1)
        }
        c.diffBytes = totalSize(pngFiles(join(out, 'diffs')).filter((f) => f.includes('-diff-')))
      }
      if (!warmup) {
        c.times.push(seconds)
      }
      console.error(`e2e-${group} round ${round + 1}/${flags.warmup + flags.runs}${warmup ? ' (warm-up)' : ''} ${c.id}: ${seconds.toFixed(3)} s`)
    }
  }
  const results = configs.map((c) => ({
    id: c.id,
    variant: c.variant,
    scenario: c.scenario,
    env: c.env,
    args: c.args,
    ...stats(c.times),
    ...(c.diffBytes === undefined ? {} : { diffBytes: c.diffBytes }),
    times: c.times,
  }))
  writeJson(join(resultsDir, `e2e-${group}.json`), {
    group,
    warmup: flags.warmup,
    runs: flags.runs,
    interleaved: true,
    unit: 'seconds (wall time of one `vitest run` process)',
    startedAt,
    finishedAt: new Date().toISOString(),
    load,
    results,
  })
  for (const r of results) {
    console.log(`e2e-${group}\t${r.id}\tmean ${r.mean.toFixed(3)}\tmedian ${r.median.toFixed(3)}\tsd ${r.stddev.toFixed(3)}\tmin ${r.min.toFixed(3)}\tmax ${r.max.toFixed(3)}`)
  }
}
