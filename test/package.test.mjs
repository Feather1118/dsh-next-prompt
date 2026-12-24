import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')
const manifest = JSON.parse(read('package.json'))

test('manifest describes a local Web bundle with display resources and all packaged files', () => {
  assert.equal(manifest.name, 'dsh-next-prompt')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.5')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-connection'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'))
  assert.equal(manifest.exports['./client'], './lib/client.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.ok(manifest.files.includes('icon.svg'))
  assert.ok(manifest.files.includes('cordis.patch.yml'))
  assert.ok(manifest.files.includes('locale/*.json'))
  assert.deepEqual(Object.keys(JSON.parse(read('locale/zh.json')).meta).sort(), ['description', 'detail', 'title'])
  assert.deepEqual(Object.keys(JSON.parse(read('locale/en.json')).meta).sort(), ['description', 'detail', 'title'])
  assert.equal(JSON.parse(read('locale/zh.json')).meta.detail, 'docs/DETAIL.zh.md')
  assert.equal(JSON.parse(read('locale/en.json')).meta.detail, 'docs/DETAIL.md')
  for (const detail of ['docs/DETAIL.zh.md', 'docs/DETAIL.md']) {
    assert.ok(fs.existsSync(path.join(root, detail)), `declared detail document is missing: ${detail}`)
  }
  assert.match(read('cordis.patch.yml'), /id: next-prompt/)
  assert.match(read('cordis.patch.yml'), /name: dsh-next-prompt/)
  assert.match(read('cordis.patch.yml'), /autoPredict: true/)
  assert.ok(!read('cordis.patch.yml').includes('autoExtract'))
})

test('icon is a self-contained 36px SVG without scripts or text', () => {
  const svg = read('icon.svg')
  assert.match(svg, /^<svg[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/)
  for (const forbidden of ['<script', '<style', '<text', '<image', '<foreignObject', 'onload=', 'javascript:']) {
    assert.ok(!svg.includes(forbidden), `icon contains ${forbidden}`)
  }
  assert.ok(Buffer.byteLength(svg) <= 256 * 1024)
})

test('client bundle is wrapped for the DSH Web module loader and carries no diagnostics', () => {
  // Git for Windows may check the built file out with CRLF; the loader accepts both.
  const bundle = read('lib/client.js').replace(/\r\n/g, '\n')
  assert.ok(bundle.startsWith('\nwindow.__ModuleLoader__.load({'))
  assert.ok(bundle.includes('id: "dsh-next-prompt"'))
  assert.ok(bundle.includes('factory(require)'))
  for (const token of ['next-prompt-diag', 'next-prompt-probe', 'nextPromptDiagnostics', 'runDiagnostics', 'runProbe', 'suggest_reply']) {
    assert.ok(!bundle.includes(token), `client bundle contains ${token}`)
  }
  for (const token of ['next-prompt-diag', 'next-prompt-probe', '_research', 'autoExtract', 'suggest_reply']) {
    assert.ok(!read('index.js').includes(token), `Host file contains ${token}`)
  }
  assert.ok(!read('src/client/index.tsx').includes('runDiagnostics'))
  assert.ok(!read('src/client/index.tsx').includes('runProbe'))
  assert.ok(bundle.includes('settings.section'))
  assert.ok(bundle.includes('configForms'))
  assert.ok(read('index.js').includes('.volatile()'))
  assert.equal((read('index.js').match(/\.volatile\(\)/g) ?? []).length, 8)
  assert.ok(bundle.includes('predictProvider'))
  assert.ok(bundle.includes('model-info'))
  assert.ok(bundle.includes('our-free-model'))
})

test('ghost styles cover the empty editor, a text prefix, and the composing state', () => {
  const css = read('src/client/styles.ts')
  assert.match(css, /content: var\(--dsh-next-prompt-ghost\)/)
  assert.match(css, /p:last-child::after/)
  assert.match(css, /:not\(:has\(p\)\):not\(\[data-composer-composing\]\)::after/)
  assert.match(css, /data-composer-composing\] p:last-child::after/)
  assert.match(css, /data-dsh-next-prompt-empty/)
  assert.match(css, /data-composer-placeholder\]/)
  assert.match(css, /var\(--dsw-alias-label-secondary\)/)
  assert.ok(!css.includes('--dsw-alias-label-caption'))
  assert.ok(!css.includes('opacity: 0.82'))
  for (const removed of ['dsh-next-prompt-dock', 'dsh-next-prompt-sr', 'dsh-next-prompt-chip', 'dsh-next-prompt-list', 'dsh-next-prompt-hint']) {
    assert.ok(!css.includes(removed), `ghost-only styles still contain ${removed}`)
  }
  assert.ok(!read('src/client/index.tsx').includes('conversation.composer.dock'))
  assert.ok(!read('lib/client.js').includes('dsh-next-prompt-dock'))
})
