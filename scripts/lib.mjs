// Helpers that the scripts share.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

export const repoDir = join(dirname(fileURLToPath(import.meta.url)), '..')
export const resultsDir = join(repoDir, 'results')
export const fixturesDir = join(repoDir, 'fixtures')
export const outDir = join(repoDir, 'out')
export const VARIANTS = ['stock', 'anyformat']
export const SCENARIOS = { A1: 'match-bytes', A2: 'match-pixels', B: 'mismatch' }
// The test files and the number of assertions in each.
export const SETS = {
  'component': { file: 'component.test.js', count: 30, size: '400 x 300' },
  'viewport': { file: 'viewport.test.js', count: 24, size: '1280 x 720' },
  'full-page': { file: 'full-page.test.js', count: 12, size: '1920 x 3000' },
}
export const ASSERTIONS = 66
export const COMPRESSION_LEVELS = ['none', 'fastest', 'fast', 'balanced', 'high']

// A require function that resolves packages from the root project (the
// tools of the checks) or from one of the two projects.
export function requireFrom(project = '.') {
  return createRequire(join(repoDir, project, 'package.json'))
}

export function rel(path) {
  return relative(repoDir, path) || '.'
}

// Copies shared/tests into each project, so that both projects run the same
// files. Vite resolves `vitest` from the directory of the test file, so the
// tests must be inside the project.
export function syncTests() {
  for (const variant of VARIANTS) {
    const target = join(repoDir, variant, 'tests')
    rmSync(target, { recursive: true, force: true })
    cpSync(join(repoDir, 'shared/tests'), target, { recursive: true })
  }
}

export function* walk(dir) {
  if (!existsSync(dir)) {
    return
  }
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      yield* walk(path)
    } else {
      yield path
    }
  }
}

export function pngFiles(dir) {
  return [...walk(dir)].filter((f) => f.endsWith('.png'))
}

export function totalSize(files) {
  return files.reduce((sum, f) => sum + statSync(f).size, 0)
}

export function checkFixtures() {
  for (const set of ['match-bytes', 'match-pixels', 'mismatch']) {
    const n = pngFiles(join(fixturesDir, set)).length
    if (n !== ASSERTIONS) {
      throw new Error(`fixtures/${set} has ${n} PNG files, expected ${ASSERTIONS}. Run \`pnpm run fixtures\`.`)
    }
  }
}

// Runs Vitest once in a project. Returns { status, seconds }. The output goes
// to `log` (a file path) or to the terminal.
export function runVitest({ variant, scenario, out, args = [], env = {}, log = null }) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  let fd = null
  let stdio = 'inherit'
  if (log) {
    mkdirSync(dirname(log), { recursive: true })
    fd = openSync(log, 'a')
    stdio = ['ignore', fd, fd]
  }
  // Only the configuration sets the variables that change anyformat.
  const baseEnv = { ...process.env }
  delete baseEnv.RAYON_NUM_THREADS
  delete baseEnv.VITEST_ANYFORMAT_PNG_COMPRESSION
  const start = process.hrtime.bigint()
  const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...args], {
    cwd: join(repoDir, variant),
    env: { ...baseEnv, BENCH_SCENARIO: scenario, BENCH_OUT: out, ...env },
    stdio,
  })
  const seconds = Number(process.hrtime.bigint() - start) / 1e9
  if (fd !== null) {
    closeSync(fd)
  }
  return { status: result.status, seconds }
}

export function stats(xs) {
  const s = [...xs].sort((a, b) => a - b)
  const q = (p) => {
    const i = (s.length - 1) * p
    const lo = Math.floor(i)
    const hi = Math.ceil(i)
    return s[lo] + (s[hi] - s[lo]) * (i - lo)
  }
  const mean = s.reduce((a, b) => a + b, 0) / s.length
  const stddev = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, s.length - 1))
  return { n: s.length, mean, median: q(0.5), p95: q(0.95), min: s[0], max: s[s.length - 1], stddev, cv: stddev / mean }
}

// The CPU use of the busiest process now. On Linux, the second frame of
// `top` gives the CPU use of the last second. Elsewhere, `ps` gives the
// average over the life of each process. Only the CPU use is kept, not the
// process name, the user, the arguments, or the path.
function busiestProcess() {
  const env = { ...process.env, LC_ALL: 'C' }
  try {
    if (process.platform === 'linux') {
      const text = execFileSync('top', ['-b', '-n', '2', '-d', '1', '-w', '512', '-o', '%CPU'], { encoding: 'utf8', env })
      const frame = text.slice(text.lastIndexOf('\ntop - ') + 1).split('\n')
      const idle = /([\d.]+) id/.exec(frame.find((l) => l.startsWith('%Cpu')) ?? '')
      const header = frame.findIndex((l) => /^\s*PID\s+USER/.test(l))
      const cpu = frame.slice(header + 1).filter((l) => l.trim()).map((line) => Number(line.trim().split(/\s+/)[8]))
      return { cpuIdlePercent: idle ? Number(idle[1]) : null, busiestProcessCpuPercent: cpu.length ? Math.max(...cpu) : null, source: 'top (last second)' }
    }
    const text = execFileSync('ps', ['-Ao', 'pcpu=,comm='], { encoding: 'utf8', env })
    const cpu = text.trim().split('\n').map((line) => Number(/^\s*([\d.]+)/.exec(line)?.[1])).filter((x) => !Number.isNaN(x))
    return { cpuIdlePercent: null, busiestProcessCpuPercent: cpu.length ? Math.max(...cpu) : null, source: 'ps (process lifetime average)' }
  } catch {
    return { cpuIdlePercent: null, busiestProcessCpuPercent: null, source: null }
  }
}

// Logs the load and the CPU use into results/load.ndjson before a
// series. If the 1-minute load is above BENCH_MAX_LOAD (default 2), waits up
// to BENCH_MAX_WAIT seconds (default 900) for it to go down.
export async function beforeSeries(name) {
  const maxLoad = Number(process.env.BENCH_MAX_LOAD ?? 2)
  const maxWait = Number(process.env.BENCH_MAX_WAIT ?? 900)
  const start = Date.now()
  let waited = false
  while (os.loadavg()[0] > maxLoad && (Date.now() - start) / 1000 < maxWait) {
    if (!waited) {
      console.error(`${name}: the 1-minute load is ${os.loadavg()[0].toFixed(2)} (above ${maxLoad}); waiting`)
      waited = true
    }
    await sleep(10_000)
  }
  const entry = {
    series: name,
    date: new Date().toISOString(),
    loadavg: os.loadavg().map((x) => Number(x.toFixed(2))),
    waitedSeconds: Math.round((Date.now() - start) / 1000),
    loadAboveLimit: os.loadavg()[0] > maxLoad,
    ...busiestProcess(),
  }
  mkdirSync(resultsDir, { recursive: true })
  appendFileSync(join(resultsDir, 'load.ndjson'), `${JSON.stringify(entry)}\n`)
  console.error(`${name}: load ${entry.loadavg.join(' ')}; CPU idle ${entry.cpuIdlePercent}%; busiest process ${entry.busiestProcessCpuPercent}%`)
  return entry
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`)
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

// Parses `--name value` and `--flag` arguments.
export function parseFlags(argv, defaults) {
  const out = { ...defaults }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      // `pnpm run script -- --flag` passes the separator through.
      continue
    }
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected argument ${arg}`)
    }
    const key = arg.slice(2)
    if (!(key in defaults)) {
      throw new Error(`Unknown option ${arg}. Options: ${Object.keys(defaults).map((k) => `--${k}`).join(', ')}`)
    }
    if (typeof defaults[key] === 'boolean') {
      out[key] = true
    } else {
      out[key] = typeof defaults[key] === 'number' ? Number(argv[++i]) : argv[++i]
    }
  }
  return out
}
