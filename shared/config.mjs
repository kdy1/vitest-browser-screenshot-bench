// The Vitest config of both projects. stock/vitest.config.mjs and
// anyformat/vitest.config.mjs call createConfig, so both projects run with the
// same settings. This file imports only Node.js built-in modules, because it
// is outside the two projects.
import { appendFileSync, mkdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// BENCH_SCENARIO selects the reference set:
// - update: write the references (only `pnpm run fixtures` uses it).
// - match-bytes (A1): the references are the PNG files of Chromium. Vitest
//   sees that the bytes are equal and does not decode or compare.
// - match-pixels (A2): the references have the same pixels but other PNG
//   bytes. Vitest decodes the reference and the screenshot and compares them.
// - mismatch (B): the references differ. Vitest compares three times, makes
//   a diff image, encodes it, and writes it.
const REFERENCE_SETS = {
  'update': 'match-bytes',
  'match-bytes': 'match-bytes',
  'match-pixels': 'match-pixels',
  'mismatch': 'mismatch',
}

export function createConfig(configUrl, playwright) {
  const projectDir = dirname(fileURLToPath(configUrl))
  const repoDir = resolve(projectDir, '..')
  const variant = basename(projectDir)
  const scenario = process.env.BENCH_SCENARIO ?? 'match-pixels'
  if (!(scenario in REFERENCE_SETS)) {
    throw new Error(`Unknown BENCH_SCENARIO ${scenario}`)
  }
  const referenceDir = join(repoDir, 'fixtures', REFERENCE_SETS[scenario])
  const outDir = process.env.BENCH_OUT ?? join(repoDir, 'out', variant, scenario)
  const outcomesFile = join(outDir, 'outcomes.ndjson')

  return {
    server: {
      fs: { allow: [repoDir] },
    },
    test: {
      include: ['tests/**/*.test.js'],
      attachmentsDir: join(outDir, 'attachments'),
      provide: { scenario },
      browser: {
        enabled: true,
        headless: true,
        provider: playwright({
          launchOptions: {
            args: ['--force-color-profile=srgb', '--hide-scrollbars'],
          },
        }),
        instances: [{ browser: 'chromium' }],
        viewport: { width: 1920, height: 1080 },
        screenshotFailures: false,
        expect: {
          toMatchScreenshot: {
            resolveScreenshotPath: ({ arg, ext, browserName, platform, testFileName }) =>
              join(referenceDir, testFileName, `${arg}-${browserName}-${platform}${ext}`),
            resolveDiffPath: ({ arg, ext, browserName, platform, testFileName }) =>
              join(outDir, 'diffs', testFileName, `${arg}-${browserName}-${platform}${ext}`),
          },
        },
        commands: {
          // The mismatch scenario records the message of each failed
          // assertion, so that the correctness check can compare the
          // projects.
          recordOutcome(_context, name, message) {
            mkdirSync(outDir, { recursive: true })
            appendFileSync(outcomesFile, `${JSON.stringify({ name, message })}\n`)
          },
        },
      },
    },
  }
}
