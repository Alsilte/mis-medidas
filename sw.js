// Guarda la app en el móvil para que funcione sin conexión.
// Primero pide la versión nueva; si no hay red, usa la guardada.
const CACHE = 'medidas-2';
const SHELL = ['./', 'index.html', 'styles.css', 'calc.js', 'app.js', 'cloud.js', 'firebase-config.js', 'vendor/firebase-app-compat.js', 'vendor/firebase-auth-compat.js', 'vendor/firebase-firestore-compat.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('medidas-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  // La base de datos va directa a internet: nunca se guarda aquí
  const u = new URL(e.request.url), own = u.origin === location.origin;
  if (e.request.method !== 'GET' || !(own || /^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))) return;
  // no-cache: las versiones nuevas de la app llegan al abrirla, sin esperar
  e.respondWith((own ? fetch(e.request, { cache: 'no-cache' }) : fetch(e.request)).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || Response.error())));
});
