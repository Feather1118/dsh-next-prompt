// Bundle the browser half into the CJS factory format of the DSH Web module loader.
import { createRequire } from 'node:module'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let requireTool
try {
  // The checkout's shared build tool directory (used by the workspace's local development).
  requireTool = createRequire(resolve(root, '../.build-tools/package.json'))
  requireTool.resolve('esbuild')
} catch {
  requireTool = createRequire(resolve(root, 'package.json'))
}
const { build } = requireTool('esbuild')
const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
if (typeof manifest.name !== 'string' || typeof manifest.dsh?.client !== 'object') {
  throw new Error('next-prompt: package.json needs a name and a dsh.client manifest')
}

const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.tsx'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  legalComments: 'none',
  minify: true,
  write: false,
  logLevel: 'warning',
})

if (result.outputFiles.length !== 1) throw new Error('next-prompt: expected one client bundle')
const code = result.outputFiles[0].text
const wrapper = [
  '',
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(manifest.name)},`,
  '  factory(require) {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  '    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });',
  code,
  '    return module.exports;',
  '  },',
  '});',
  '',
].join('\n')
await mkdir(resolve(root, 'lib'), { recursive: true })
await writeFile(resolve(root, 'lib/client.js'), wrapper, 'utf8')
console.log(`Built lib/client.js (${Buffer.byteLength(wrapper)} bytes) for ${manifest.name}@${manifest.version}`)
