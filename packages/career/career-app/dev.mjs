/** Start the local Career profile with project-local data and optional job discovery. */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const home = resolve(process.env.DSH_HOME ?? resolve(root, '.dsh-build/career-local'))
const profile = resolve(home, 'profiles/career')
mkdirSync(profile, { recursive: true })
const manifest = resolve(profile, 'package.json')
if (!existsSync(manifest)) {
  writeFileSync(manifest, JSON.stringify({
    private: true,
    type: 'module',
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-career-app'] } },
  }, null, 2) + '\n')
}
const patch = resolve(profile, 'cordis.patch.yml')
if (!existsSync(patch)) {
  writeFileSync(patch, '[]\n')
}
console.log(`Career data: ${home}`)
console.log('Career portal: http://127.0.0.1:3080/career (default port)')
const child = spawn(process.execPath, [
  '--import', 'tsx/esm', 'apps/cli/src/bin.ts', '--profile', 'career', '--no-open',
  ...process.argv.slice(2),
], { cwd: root, env: { ...process.env, DSH_HOME: home }, stdio: 'inherit' })
child.on('error', error => { console.error(error); process.exitCode = 1 })
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1) })
