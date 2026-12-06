// Collects the environment of a measurement: CPU, OS, kernel, and the
// versions of Node.js, pnpm, Playwright, Chromium, and the packages. It does
// not collect the host name, the user name, or paths.
//
//   node scripts/environment.mjs        prints the environment as JSON
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireFrom } from './lib.mjs'

function run(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

function osName() {
  if (existsSync('/etc/os-release')) {
    const m = /^PRETTY_NAME="?([^"\n]*)"?$/m.exec(readFileSync('/etc/os-release', 'utf8'))
    if (m) {
      return m[1]
    }
  }
  if (process.platform === 'darwin') {
    return `macOS ${run('sw_vers', ['-productVersion'])}`
  }
  return `${os.type()} ${os.release()}`
}

function physicalCores() {
  if (process.platform === 'linux') {
    const text = run('lscpu', [])
    if (text) {
      const cores = /^Core\(s\) per socket:\s+(\d+)/m.exec(text)
      const sockets = /^Socket\(s\):\s+(\d+)/m.exec(text)
      if (cores && sockets) {
        return Number(cores[1]) * Number(sockets[1])
      }
    }
  }
  if (process.platform === 'darwin') {
    return Number(run('sysctl', ['-n', 'hw.physicalcpu'])) || null
  }
  return null
}

function governor() {
  const file = '/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor'
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : null
}

function version(project, name) {
  try {
    return requireFrom(project)(`${name}/package.json`).version
  } catch {
    // The package is not a direct dependency of the project.
    return null
  }
}

// The version of `name` as the package `parent` of the project resolves it.
function dependencyVersion(project, parent, name) {
  try {
    const parentJson = realpathSync(requireFrom(project).resolve(`${parent}/package.json`))
    // Some packages do not export package.json: find it above the entry.
    let dir = dirname(createRequire(parentJson).resolve(name))
    while (!existsSync(join(dir, 'package.json')) || JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== name) {
      if (dirname(dir) === dir) {
        return null
      }
      dir = dirname(dir)
    }
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
  } catch {
    return null
  }
}

async function chromiumVersion() {
  try {
    const { chromium } = requireFrom('stock')('playwright')
    const browser = await chromium.launch({ headless: true })
    const v = browser.version()
    await browser.close()
    return v
  } catch {
    return null
  }
}

export async function collectEnvironment() {
  const cpus = os.cpus()
  return {
    cpuModel: cpus[0]?.model.trim() ?? null,
    physicalCores: physicalCores(),
    logicalCpus: os.availableParallelism(),
    memoryGiB: Math.round(os.totalmem() / 2 ** 30),
    cpuGovernor: governor(),
    os: osName(),
    kernel: `${os.type()} ${os.release()}`,
    arch: process.arch,
    node: process.version,
    pnpm: run('pnpm', ['--version']),
    playwright: version('stock', 'playwright'),
    chromium: await chromiumVersion(),
    vitest: version('stock', 'vitest'),
    vitestBrowser: version('stock', '@vitest/browser'),
    pngjs: dependencyVersion('stock', '@vitest/browser', 'pngjs'),
    blazediffCore: dependencyVersion('stock', '@vitest/browser', '@blazediff/core'),
    anyformatImage: dependencyVersion('anyformat', '@vitest/browser', '@swc/anyformat-image'),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await collectEnvironment(), null, 2))
}
