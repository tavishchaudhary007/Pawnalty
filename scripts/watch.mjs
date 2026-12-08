import * as esbuild from 'esbuild'

// Cross-platform esbuild watcher for `devvit playtest` without `shell: true`.
const clientCtx = await esbuild.context({
  bundle: true,
  define: {__DEV__: 'true'},
  entryPoints: ['src/client/splash.ts', 'src/client/game.ts'],
  format: 'esm',
  logLevel: 'warning',
  outdir: 'public',
  platform: 'browser',
  sourcemap: 'linked',
  target: 'es2023',
})

const serverCtx = await esbuild.context({
  bundle: true,
  entryPoints: ['src/server/index.ts'],
  format: 'cjs',
  logLevel: 'warning',
  outdir: 'dist/server',
  platform: 'node',
  sourcemap: 'linked',
  target: 'es2023',
})

await Promise.all([clientCtx.watch(), serverCtx.watch()])

async function shutdown() {
  await Promise.all([clientCtx.dispose(), serverCtx.dispose()])
  process.exit(0)
}

process.on('SIGINT', () => {
  void shutdown()
})

process.on('SIGTERM', () => {
  void shutdown()
})
