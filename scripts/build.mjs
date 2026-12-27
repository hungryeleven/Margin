import { build } from 'esbuild'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const notices = await Promise.all(['LICENSE', ...(await readdir('licenses')).sort().map(n => 'licenses/' + n)]
  .map(async path => path + '\n' + (await readFile(path, 'utf8')).trim()))
// A private output directory lets parallel builders avoid sharing dist/.
const dist = process.env.MARGIN_DIST || 'dist'
await mkdir(dist, { recursive: true })
const common = {
  bundle: true, minify: true, legalComments: 'inline', charset: 'utf8',
  define: { 'process.env.NODE_ENV': '"production"' },
}
const browser = { ...common, platform: 'browser', target: 'chrome120', loader: { '.txt': 'text', '.css': 'text', '.woff2': 'dataurl', '.bin': 'base64' } }
await build({
  ...common, entryPoints: { host: 'src/host/index.ts', tutor: 'src/host/tutor.ts' },
  outdir: dist, format: 'esm', platform: 'node', target: 'node22',
})
await build({
  ...browser, entryPoints: ['src/client/plugin.tsx'], outfile: join(dist, 'client.js'),
  format: 'cjs', external: ['react', 'react-dom'],
  banner: { js: 'window.__ModuleLoader__.load({id:' + JSON.stringify(pkg.name) + ',factory:require=>{const module={exports:{}};const exports=module.exports;' },
  footer: { js: ';return module.exports;}});' },
})
const standalone = await build({ ...browser, entryPoints: ['src/client/standalone.tsx'], format: 'iife', write: false })
const source = standalone.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'">
<title>Margin · 英语阅读</title>
<style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#fcfbf7}</style>
</head>
<!-- Margin · bundled licenses
${notices.join('\n\n').replaceAll('-->', '--&gt;')}
-->
<body><div id="root"></div><script>${source}</script></body></html>`
await writeFile(join(dist, 'Margin.html'), html)
console.log('Built DSH host, tutor, client and standalone Margin.html')
