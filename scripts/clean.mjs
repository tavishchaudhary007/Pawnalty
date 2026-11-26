import {readdirSync, rmSync} from 'node:fs'
import path from 'node:path'

// Cross-platform clean script (replaces Unix-only `rm -rf` so Windows works natively).
rmSync('dist', {force: true, recursive: true})

for (const file of readdirSync('public')) {
  if (file.endsWith('.js') || file.endsWith('.js.map')) {
    rmSync(path.join('public', file), {force: true})
  }
}
