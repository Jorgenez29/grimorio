'use strict';
/* ============================================================================
   LA CAJA: descargar, descifrar y guardar la app en el móvil

   «caja.bin» lleva toda la app cifrada con AES-GCM. Por dentro:
     16 bytes   sal, para sacar la llave a partir de la clave
     12 bytes   vector de cifrado, distinto en cada versión
     el resto   los archivos cifrados

   Y una vez abierta:
     4 bytes    lo que ocupa la lista
     la lista   JSON [{path, type, size}, ...]
     el resto   los archivos, uno detrás de otro

   Lo usan la puerta (index.html) y el servicio que la deja sin internet (sw.js).
   ============================================================================ */
const Box = (() => {
  const ROUNDS = 600000;          // vueltas de PBKDF2: hacen lento probar claves al azar
  const PREFIX = 'app-';          // cada versión guardada es una caché: app-202701010530
  const DONE = './__completa__';  // se guarda lo último: sin ella, la versión está a medias


  /* ---------- Descargar y descifrar ---------- */

  async function latestVersion() {
    const reply = await fetch('version.json', { cache: 'no-store' });
    if (!reply.ok) throw new Error('Sin versión');
    return (await reply.json()).version;
  }

  async function download() {
    const version = await latestVersion();
    const reply = await fetch(`caja.bin?v=${version}`);
    if (!reply.ok) throw new Error('Sin caja');
    const bytes = new Uint8Array(await reply.arrayBuffer());
    return { version, salt: bytes.slice(0, 16), iv: bytes.slice(16, 28), sealed: bytes.slice(28) };
  }

  // Da igual escribirla con mayúsculas, tildes o espacios de más.
  const tidy = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/[\s-]+/g, ' ');

  async function keyFrom(text, box) {
    const words = await crypto.subtle.importKey('raw', new TextEncoder().encode(tidy(text)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: box.salt, iterations: ROUNDS },
      words, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }


  /* ---------- Guardar la app ---------- */

  async function install(box, key) {
    const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.sealed);
    const listSize = new DataView(open).getUint32(0);
    const list = JSON.parse(new TextDecoder().decode(new Uint8Array(open, 4, listSize)));

    const cache = await caches.open(PREFIX + box.version);
    let from = 4 + listSize;
    for (const { path, type, size } of list) {
      const headers = { 'Content-Type': type, 'Content-Length': size };
      await cache.put(`./${path}`, new Response(open.slice(from, from + size), { headers }));
      from += size;
    }
    await cache.put(DONE, new Response('sí'));
  }

  // Versiones guardadas y completas, de la más nueva a la más vieja.
  async function saved() {
    const found = [];
    for (const name of (await caches.keys()).filter(key => key.startsWith(PREFIX)).sort().reverse()) {
      if (await (await caches.open(name)).match(DONE)) found.push(name);
    }
    return found;
  }


  /* ---------- Recordar la llave ----------
     Para abrir sola las versiones nuevas. Se guarda la llave ya calculada, que el
     navegador no deja leer, y nunca la clave escrita. */

  const store = mode => new Promise((resolve, reject) => {
    const request = indexedDB.open('puerta', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('llaves');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result.transaction('llaves', mode).objectStore('llaves'));
  });
  const finished = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const rememberKey = async key => finished((await store('readwrite')).put(key, 'app'));
  const rememberedKey = async () => finished((await store('readonly')).get('app'));


  return { PREFIX, latestVersion, download, keyFrom, install, saved, rememberKey, rememberedKey };
})();
