// Installs both projects from their lockfiles, installs Chromium for
// Playwright, and copies the shared tests into both projects.
//
//   pnpm run setup [--no-browser]
//
// Install the root project first: pnpm install --frozen-lockfile
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { repoDir, syncTests, VARIANTS } from './lib.mjs'

function run(command, args, cwd) {
  console.log(`$ (cd ${cwd}) ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { cwd: join(repoDir, cwd), stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

for (const variant of VARIANTS) {
  run('pnpm', ['install', '--frozen-lockfile'], variant)
}
if (!process.argv.includes('--no-browser')) {
  // Both projects use the same Playwright version, so one install is enough.
  // On a new Linux machine, add --with-deps to install the system libraries.
  run('pnpm', ['exec', 'playwright', 'install', 'chromium'], 'stock')
}
syncTests()
console.log('Copied shared/tests into stock/tests and anyformat/tests.')
console.log('Next: pnpm run fixtures')
