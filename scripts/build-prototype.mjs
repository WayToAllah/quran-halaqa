// Build an offline, shareable single file. No production Vite config, auth,
// HTTP assets, backend or service worker is involved in this design review.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';
import preact from '@preact/preset-vite';

const bundle = await build({
  configFile: false,
  publicDir: false,
  plugins: [preact()],
  build: {
    write: false,
    lib: { entry: 'prototype/main.tsx', name: 'Halaqat', formats: ['iife'] },
    minify: true,
    target: 'chrome100',
  },
});
const [chunk, ...extra] = [bundle].flat().flatMap((out) => out.output);
if (
  chunk.type !== 'chunk' ||
  extra.length ||
  Object.keys(chunk.modules).some((id) => id.includes('firebase'))
) {
  throw new Error('The prototype must contain only one independent JS bundle.');
}

const base64 = (file) => readFile(file, 'base64');
const weights = [400, 500, 700, 800, 900];
let fonts = '';
for (const w of weights) {
  for (const lang of ['arabic', 'latin']) {
    const data = await base64(
      'node_modules/@fontsource/tajawal/files/tajawal-' + lang + '-' + w + '-normal.woff2',
    );
    const range =
      lang === 'arabic'
        ? 'U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF'
        : 'U+0000-00FF';
    fonts +=
      '@font-face{font-family:Tajawal;font-weight:' +
      w +
      ';src:url(data:font/woff2;base64,' +
      data +
      ') format("woff2");unicode-range:' +
      range +
      '}\n';
  }
}
const css = await readFile('prototype/style.css', 'utf8');
const image = await base64('prototype/sunrise.svg');
const icon = await base64('public/icons/icon-192.png');
const license = await readFile('public/tajawal-license.txt', 'utf8');
const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="theme-color" content="#fbf9f3">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:">
  <link rel="icon" href="data:image/png;base64,${icon}">
  <title>حلقات القرآن · تجربة الانضمام</title>
  <style>${fonts}
    :root{--sunrise:url("data:image/svg+xml;base64,${image}")}
    ${css}
  </style>
</head>
<body>
  <div id="app"></div>
  <noscript>افتح الملف في متصفح يدعم جافاسكريبت لتجربة مسارات الانضمام.</noscript>
  <script>${chunk.code.replace(/<\/script/gi, '<\\/script')}</script>
  <!-- ${license.replaceAll('--', '—')} -->
</body></html>`;
await mkdir('dist-prototype', { recursive: true });
await writeFile('dist-prototype/index.html', html);
console.log('Saved offline prototype in dist-prototype/index.html');
