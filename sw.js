'use strict';
/* ============================================================================
   SERVICIO EN SEGUNDO PLANO
   Hace de servidor dentro del móvil: entrega la app ya guardada, aunque no haya
   internet, y mira si hay una versión nueva cada vez que se abre.
   ============================================================================ */
importScripts('caja.js');

addEventListener('install', () => skipWaiting());
addEventListener('activate', event => event.waitUntil(clients.claim()));

addEventListener('fetch', event => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(registration.scope)) return;
  event.respondWith(answer(request, url));
  if (request.mode === 'navigate') event.waitUntil(update().catch(() => {}));   // sin internet no pasa nada
});

// De lo guardado, si está; si no, de internet (la puerta y sus archivos).
async function answer(request, url) {
  const [newest] = await Box.saved();
  if (newest) {
    const path = url.href.slice(registration.scope.length).replace(/[?#].*/, '') || 'index.html';
    const file = await (await caches.open(newest)).match(`./${path}`);
    if (file) return request.headers.has('range') ? slice(file, request.headers.get('range')) : file;
  }
  return fetch(request);
}

// Safari pide el sonido y el vídeo a trozos y no los reproduce si se le dan enteros.
async function slice(file, range) {
  const data = await file.arrayBuffer();
  const [, first, last] = /bytes=(\d*)-(\d*)/.exec(range) || [];
  const from = first ? +first : Math.max(0, data.byteLength - +last);
  const to = first && last ? Math.min(+last, data.byteLength - 1) : data.byteLength - 1;
  return new Response(data.slice(from, to + 1), {
    status: 206,
    headers: {
      'Content-Type': file.headers.get('Content-Type'),
      'Content-Range': `bytes ${from}-${to}/${data.byteLength}`,
      'Content-Length': to - from + 1,
      'Accept-Ranges': 'bytes',
    },
  });
}

// Baja la versión nueva mientras se usa la de siempre. Se verá la próxima vez que se abra.
async function update() {
  const [newest, ...older] = await Box.saved(), key = await Box.rememberedKey();
  if (!newest || !key) return;
  for (const name of older) await caches.delete(name);
  if (Box.PREFIX + await Box.latestVersion() === newest) return;
  await Box.install(await Box.download(), key);
}
