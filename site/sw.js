// The network comes first, so a new version shows at once; the kept copy is only for being offline.
const CACHE = 'sk-pdf-1';
const CORE = ['./', 'css/app.css', 'js/app.js', 'js/state.js', 'js/grid.js', 'js/sheet.js', 'js/editor.js', 'js/draw.js', 'js/worker.js', 'js/zip.js',
  'vendor/sortable.min.js', 'vendor/pdf-lib.min.js', 'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs', 'vendor/fonts/overpass-latin-wght-normal.woff2',
  'vendor/pdfjs/wasm/openjpeg.wasm', 'vendor/pdfjs/wasm/jbig2.wasm', 'vendor/pdfjs/wasm/qcms_bg.wasm',
  ...['Regular', 'Bold', 'Italic', 'BoldItalic'].map((w) => `vendor/pdfjs/standard_fonts/LiberationSans-${w}.ttf`),
  ...['Fixed', 'FixedBold', 'FixedBoldItalic', 'FixedItalic', 'Serif', 'SerifBold', 'SerifBoldItalic', 'SerifItalic', 'Symbol', 'Dingbats'].map((w) => `vendor/pdfjs/standard_fonts/Foxit${w}.pfb`),
  'favicon.svg', 'manifest.json', 'icon-192.png', 'sample.pdf', 'img/sample-1.webp', 'img/sample-2.webp', 'img/sample-3.webp'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(request);
      if (r.ok && r.status === 200) e.waitUntil(cache.put(request, r.clone()));
      return r;
    } catch (err) {
      const kept = await cache.match(request, { ignoreSearch: true });
      if (kept) return kept;
      throw err;
    }
  })());
});
