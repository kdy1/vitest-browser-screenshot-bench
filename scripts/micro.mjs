// The micro benchmarks: the codec and the comparator of each project, per
// operation, in Node.js only (no browser).
//
//   pnpm run bench:micro [--quick]
//
// For each image set it runs these configurations, each in its own process:
// - stock: pngjs and @blazediff/core 1.10.0, as @vitest/browser 5.1.2 calls them.
// - anyformat: the patched code, default threads (rayon uses one thread per
//   logical CPU).
// - anyformat-1thread: the same with RAYON_NUM_THREADS=1.
// - anyformat-encode-<level>: the encode operation with each PNG compression
//   level (VITEST_ANYFORMAT_PNG_COMPRESSION).
//
// The results go to results/micro/. --quick runs 1 warm-up pass and 2
// measured passes, for a smoke test.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { collectEnvironment } from './environment.mjs'
import { COMPRESSION_LEVELS, beforeSeries, checkFixtures, parseFlags, repoDir, resultsDir, writeJson } from './lib.mjs'

const flags = parseFlags(process.argv.slice(2), { quick: false })
const PASSES = flags.quick
  ? { 'component': [1, 2], 'viewport': [1, 2], 'full-page': [1, 2] }
  : { 'component': [3, 60], 'viewport': [3, 30], 'full-page': [2, 15] }

const CONFIGS = [
  { id: 'stock', variant: 'stock', env: {} },
  { id: 'anyformat', variant: 'anyformat', env: {} },
  { id: 'anyformat-1thread', variant: 'anyformat', env: { RAYON_NUM_THREADS: '1' } },
  ...COMPRESSION_LEVELS.map((level) => ({ id: `anyformat-encode-${level}`, variant: 'anyformat', ops: 'encode', env: { VITEST_ANYFORMAT_PNG_COMPRESSION: level } })),
]

checkFixtures()
writeJson(join(resultsDir, 'environment.json'), await collectEnvironment())
await beforeSeries('micro')
for (const set of Object.keys(PASSES)) {
  for (const c of CONFIGS) {
    const [warmup, passes] = PASSES[set]
    const args = ['scripts/micro-worker.mjs', '--variant', c.variant, '--set', set, '--warmup', String(warmup), '--passes', String(passes), '--out', join(resultsDir, 'micro', `${c.id}-${set}.json`)]
    if (c.ops) {
      args.push('--ops', c.ops)
    }
    const env = { ...process.env, ...c.env }
    if (!c.env.RAYON_NUM_THREADS) {
      delete env.RAYON_NUM_THREADS
    }
    if (!c.env.VITEST_ANYFORMAT_PNG_COMPRESSION) {
      delete env.VITEST_ANYFORMAT_PNG_COMPRESSION
    }
    console.error(`micro ${c.id} ${set}`)
    const result = spawnSync(process.execPath, args, { cwd: repoDir, env, stdio: 'inherit' })
    if (result.status !== 0) {
      process.exit(result.status ?? 1)
    }
  }
}
