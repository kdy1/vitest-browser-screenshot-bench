// A preload for the correctness check only (never for timing). Run Vitest
// with NODE_OPTIONS="--import <this file>" and BENCH_TRACE_DIR=<dir>. It
// records, for each Node.js process:
// - every module URL that Node.js resolves, and every native addon that it
//   loads,
// - how many times Buffer.compare compared two PNG files, and how many of
//   those were equal (Vitest's byte-equality fast path for references).
import { mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'

const dir = process.env.BENCH_TRACE_DIR
if (dir) {
  const modules = new Set()
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context)
      modules.add(result.url)
      return result
    },
  })
  const dlopen = process.dlopen
  process.dlopen = function (module, filename, ...rest) {
    modules.add(`dlopen:${filename}`)
    return dlopen.call(this, module, filename, ...rest)
  }

  const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
  const compare = Buffer.compare
  const isPng = (b) => b instanceof Uint8Array && b.length > 8 && compare(b.subarray(0, 8), signature) === 0
  const counts = { pngCompare: 0, pngEqual: 0 }
  Buffer.compare = function (a, b) {
    const result = compare(a, b)
    if (isPng(a) && isPng(b)) {
      counts.pngCompare++
      if (result === 0) {
        counts.pngEqual++
      }
    }
    return result
  }

  process.on('exit', () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `trace-${process.pid}.json`), JSON.stringify({ counts, modules: [...modules].sort() }, null, 2))
  })
}
