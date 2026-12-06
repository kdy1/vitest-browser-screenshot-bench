// Loads the PNG codec and the pixelmatch comparator of one project from its
// installed (for anyformat: patched) @vitest/browser dist/index.js. The code
// is the exact text of the dist file: this module copies the block from the
// end of the function before `const codec = {` to
// `const comparators = { pixelmatch };`, and the imports that the block uses,
// into .gen/<variant>-codec.mjs. The imports resolve from the directory of
// the project's @vitest/browser, as in Vitest.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { VARIANTS, rel, repoDir, requireFrom } from './lib.mjs'

const CODEC_DEPS = ['pngjs', '@blazediff/core', '@swc/anyformat-image']

export function distFile(variant) {
  const pkg = realpathSync(requireFrom(variant).resolve('@vitest/browser/package.json'))
  return join(dirname(pkg), 'dist/index.js')
}

export async function loadVariant(variant) {
  if (!VARIANTS.includes(variant)) {
    throw new Error(`Unknown variant ${variant}`)
  }
  const file = distFile(variant)
  const source = readFileSync(file, 'utf8')
  // Start after the function that precedes the codec, so that the block
  // includes the constants that the patch puts before `codec`.
  const codecStart = source.indexOf('const codec = {')
  const start = source.lastIndexOf('\n}\n', codecStart) + 3
  const marker = 'const comparators = { pixelmatch };'
  const end = source.indexOf(marker)
  if (codecStart < 0 || start < 3 || end < 0) {
    throw new Error(`${rel(file)}: the codec block was not found`)
  }
  const distRequire = createRequire(file)
  const imports = []
  for (const match of source.matchAll(/^import (.+) from '([^']+)';$/gm)) {
    if (CODEC_DEPS.includes(match[2])) {
      const url = pathToFileURL(distRequire.resolve(match[2])).href
      imports.push(`import ${match[1]} from ${JSON.stringify(url)};`)
    }
  }
  const block = source.slice(start, end + marker.length)
  const text = `// Generated from ${rel(file)}\n${imports.join('\n')}\n${block}\nexport { codec, pixelmatch, comparators };\n`
  const genDir = join(repoDir, '.gen')
  mkdirSync(genDir, { recursive: true })
  const out = join(genDir, `${variant}-codec.mjs`)
  writeFileSync(out, text)
  const mod = await import(pathToFileURL(out).href)
  return { ...mod, imports: imports.map((line) => line.replace(/ from .*/, '').trim()), file }
}
