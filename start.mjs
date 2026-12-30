import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Some Windows machines have several Node installations on PATH.
const candidates = new Set([process.execPath])
if (process.platform === 'win32') {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (isAbsolute(dir)) candidates.add(join(dir, 'node.exe'))
  }
}
const probe = `
  const db = new (require('node:sqlite').DatabaseSync)(':memory:')
  const supported = typeof db.prepare('SELECT 1').columns === 'function'
  db.close()
  process.exitCode = supported ? 0 : 1
`
const node = [...candidates].find(path => existsSync(path) &&
  spawnSync(path, ['--experimental-transform-types', '-e', probe],
    { stdio: 'ignore', timeout: 5000 }).status === 0)
if (!node) {
  console.error('SQLite columns() 지원이 필요합니다. Node.js 24 LTS 설치 후 터미널을 다시 열어 주세요.')
  process.exit(1)
}
if (node !== process.execPath) console.log('호환되는 Node.js 사용:', node)
const result = spawnSync(node, ['--experimental-transform-types', 'demo.mjs', ...process.argv.slice(2)], {
  cwd: fileURLToPath(new URL('.', import.meta.url)), stdio: 'inherit'
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
