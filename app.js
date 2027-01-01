{
const C = Calc, { fmt, signed, isNum } = C;
const KEY = 'medidas.v1', DRAFT = 'medidas.borrador';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');

// ---------- Datos ----------
const emptyDb = () => ({ profile: null, entries: [] });
function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && Array.isArray(d.entries)) return d; } catch {}
  return emptyDb();
}
// Dónde se guarda: en la base de datos con tu cuenta (Cuenta), en Claude si se abre como artifact, o solo en este navegador
const CLAUDE = !!self.CLOUD, CUENTA = !CLAUDE && self.Cuenta || null, CLOUD = CLAUDE || !!CUENTA;
let user = null, login = false;
let db = CLOUD ? emptyDb() : load(), demo = false;
let store = null, server = emptyDb(), ready = !CLOUD, notice = 'Cargando tus medidas…';
const stored = () => CLOUD ? { profile: server.profile, entries: server.entries.slice() } : load();
// Pide al navegador que no borre los datos por su cuenta si falta espacio
const keep = () => { navigator.storage?.persist?.().catch(() => {}); };

// Devuelve true solo cuando el guardado está confirmado
let queue = Promise.resolve(), writing = 0;
async function save() {
  if (demo) return true;
  if (CLOUD) return queue = queue.then(push);
  try { localStorage.setItem(KEY, JSON.stringify(db)); keep(); return true; }
  catch { toast('No se ha podido guardar en este navegador.'); return false; }
}
// Escribe en la cuenta solo lo que ha cambiado: un documento por medición
async function push() {
  if (!store) { toast('Entra en tu cuenta para guardar.'); return false; }
  const want = cleanImport(db) || db, same = (x, y) => JSON.stringify(x) === JSON.stringify(y), ops = [];
  if (want.profile && !same(want.profile, server.profile)) ops.push([() => store.doc('profile/me').set(want.profile), () => { server.profile = want.profile; }]);
  for (const e of want.entries) {
    const i = server.entries.findIndex(x => x.id === e.id);
    if (i < 0 || !same(server.entries[i], e)) ops.push([() => store.doc('entries/' + e.id).set(e), () => { server.entries = [...server.entries.filter(x => x.id !== e.id), e]; }]);
  }
  for (const e of server.entries) if (!want.entries.some(y => y.id === e.id)) ops.push([() => store.doc('entries/' + e.id).delete(), () => { server.entries = server.entries.filter(x => x.id !== e.id); }]);
  if (!ops.length) return true;
  writing++;
  try {
    if (CUENTA) {
      // Sin red la escritura queda guardada en el dispositivo y sube sola más tarde
      const all = Promise.all(ops.map(([send]) => send())); let late = false;
      all.catch(() => { if (late) toast('Un cambio no se ha podido subir a tu cuenta. Revisa tu historial.'); });
      late = await Promise.race([all.then(() => false), new Promise(r => setTimeout(r, navigator.onLine ? 5000 : 700, true))]);
      ops.forEach(([, done]) => done());
      if (late) setTimeout(() => toast('Sin conexión. Guardado en este dispositivo; se subirá solo cuando vuelva.'), 50);
    } else for (const [send, done] of ops) { await send(); done(); }
    return true;
  } catch (e) {
    toast(['quota_exceeded', 'resource-exhausted'].includes(e?.code) ? 'Se ha llegado al límite de guardado. Prueba más tarde.' : 'No se ha podido guardar. Comprueba la conexión y prueba otra vez.');
    db = stored(); return false;
  } finally { writing--; if (!writing) setTimeout(sync); }
}

// Lo que llega de la cuenta, también lo apuntado desde otro dispositivo
const snap = { profile: null, entries: null };
function sync() {
  if (writing || !snap.profile || !snap.entries) return;
  const data = cleanImport({ profile: snap.profile.exists ? snap.profile.data() : null, entries: snap.entries.docs.map(d => d.data()) })
    || cleanImport({ profile: null, entries: snap.entries.docs.map(d => d.data()) });
  // Una copia sin confirmar y vacía no significa que no haya nada guardado
  if (!ready && !data.entries.length && !data.profile && (snap.entries.metadata.fromCache || snap.profile.metadata.fromCache)) return;
  const first = !ready, before = JSON.stringify(server);
  server = data; ready = true; clearTimeout(slow); sendDiet();
  if (CUENTA && !moved && !snap.entries.metadata.fromCache && !snap.profile.metadata.fromCache) setTimeout(moveOld);
  if (demo) return;
  if (first) { db = stored(); return route(); }
  if (JSON.stringify(server) === before && JSON.stringify(server) === JSON.stringify(db)) return;
  db = stored();
  const v = location.hash.slice(1) || 'resumen';
  if (['resumen', 'analisis', 'historial'].includes(v)) keepScroll(route);
  else if ($('#rep') && db.profile) $('#rep').textContent = text();
}
const say = t => { notice = t; if (!ready) route(); else toast(t); };
let slow, stop = [];
function listen() {
  const lost = () => say('Se ha perdido la conexión con tus datos. Cierra la página y vuelve a abrirla.');
  stop = [store.collection('entries').limit(1000).onSnapshot(s => { snap.entries = s; sync(); }, lost),
    store.doc('profile/me').onSnapshot(s => { snap.profile = s; sync(); }, lost)];
  if (store.diet) stop.push(store.diet.on(code => { diet = code; sendDiet(); const box = $('#diet'); if (box) box.innerHTML = dietBox(); }));
}

// ---------- App de dieta ----------
let diet = null, sent = '';
const dietData = () => C.forDiet(C.derive(server.profile, server.entries));
// Solo con datos confirmados por el servidor: un dispositivo atrasado no debe enviar pesos viejos
function sendDiet() {
  if (!diet || !ready || snap.entries.metadata.fromCache || snap.profile.metadata.fromCache) return;
  const datos = JSON.stringify(dietData()), now = diet + datos;
  if (now === sent) return;
  sent = now; store.diet.send(diet, datos).catch(() => { sent = ''; });
}
function dietBox() {
  const d = dietData(), w = d.pesos[d.pesos.length - 1];
  if (!diet) return `<h2>App de dieta</h2><p>Tu app de dieta puede leer de aquí tu peso y tu última grasa medida, para no apuntarlos dos veces. No verá nada más.</p>
    <div class="row"><button class="btn main" type="button" data-diet="on">Conectar con la dieta</button></div>`;
  return `<h2>App de dieta</h2><p>Comparte ${w ? `tu peso (el último, ${fmt(w.kg)} kg del ${C.dateText(w.fecha)})` : 'tu peso, en cuanto apuntes uno'} y tu grasa${d.grasa ? ` (${fmt(d.grasa.pct)} %)` : ', cuando la midas'}.</p>
    <p>Para conectarla, copia el código y pégalo en la app de dieta, en Ajustes, «Mis medidas». Solo hace falta una vez. No se lo pases a nadie: con él se ven esos dos datos.</p>
    <div class="row"><button class="btn main" type="button" data-diet="copy">Copiar código</button><button class="btn" type="button" data-diet="off">Dejar de compartir</button></div>`;
}
async function dietDo(how) {
  if (how === 'copy') return await copyText(diet) ? toast('Código copiado. Pégalo en la app de dieta.') : toast('No se ha podido copiar el código.');
  if (!navigator.onLine) return toast('Conéctate a internet para hacer este cambio.');
  try {
    if (how === 'off') { await store.diet.stop(diet); return toast('La app de dieta ya no puede leer tus datos.'); }
    const code = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    await store.diet.connect(code, JSON.stringify(dietData())); toast('Listo. Copia el código y pégalo en la app de dieta.');
  } catch { toast('No se ha podido hacer el cambio. Prueba otra vez.'); }
}
async function connect() {
  slow = setTimeout(() => { if (!ready && !login) say('Está tardando más de lo normal. En cuanto haya conexión, tus medidas aparecerán solas.'); }, 10000);
  if (CUENTA) return CUENTA.onUser(u => {
    if (leaving || (u && user && u.uid === user.uid)) return;
    stop.forEach(f => f?.()); stop = [];
    user = u; login = !u; ready = false; diet = null; sent = ''; server = emptyDb(); snap.profile = snap.entries = null; if (!demo) db = emptyDb();
    store = u ? CUENTA.store(u.uid) : null;
    if (u) { demo = false; db = emptyDb(); notice = 'Cargando tus medidas…'; }
    route(); if (u) listen();
  });
  store = await self.claude?.use?.('db').catch(() => null);
  if (!store) { clearTimeout(slow); return say('Para ver tus medidas, abre esta página con tu cuenta de Claude.'); }
  listen();
}
// Lo que se apuntó en este dispositivo antes de tener cuenta pasa a la cuenta una sola vez
let moved = false;
async function moveOld() {
  moved = true; const old = load(); if (!old.entries.length && !old.profile) return;
  const n = await merge(old); if (n === null) { moved = false; return; }
  try { localStorage.setItem(KEY + '.antes', localStorage.getItem(KEY)); localStorage.removeItem(KEY); } catch {}
  route(); if (n) toast(`${n === 1 ? '1 medición de este dispositivo ya está' : `${n} mediciones de este dispositivo ya están`} en tu cuenta.`);
}
// Suma mediciones a las que hay: no borra nada ni repite. Devuelve las nuevas, o null si falla
let fresh = [];
async function merge(d) {
  const old = demo ? stored() : db, wasDemo = demo, ids = new Set(old.entries.map(e => e.id)), sig = e => `${e.date}|${e.weight}|${e.waist}`, sigs = new Set(old.entries.map(sig));
  fresh = d.entries.filter(e => !ids.has(e.id) && !sigs.has(sig(e)));
  demo = false; db = { profile: old.profile || d.profile, entries: [...old.entries, ...fresh] };
  if (await save()) return fresh.length;
  db = old; if (wasDemo) route(); return null;
}

// ---------- Entrar ----------
const AUTH_ERR = {
  'auth/invalid-credential': 'El correo o la contraseña no son correctos.', 'auth/wrong-password': 'El correo o la contraseña no son correctos.', 'auth/user-not-found': 'El correo o la contraseña no son correctos.',
  'auth/email-already-in-use': 'Ya hay una cuenta con ese correo. Pulsa «Entrar».', 'auth/invalid-email': 'Ese correo no es válido.',
  'auth/weak-password': 'Elige una contraseña más larga.', 'auth/password-does-not-meet-requirements': 'Elige una contraseña más larga, con letras y números.',
  'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos.', 'auth/network-request-failed': 'No hay conexión a internet.',
  'auth/admin-restricted-operation': 'Esta app no admite cuentas nuevas.', 'auth/operation-not-allowed': 'Esta app no admite cuentas nuevas.',
};
function entrar() {
  view.innerHTML = head('Mis medidas', 'Tu progreso', 'Entra con tu cuenta para que tus medidas no se pierdan. Solo tendrás que hacerlo una vez en cada dispositivo.') +
    `<form class="in" id="lform" novalidate><section>
    <div class="f"><label for="mail">Correo</label><div class="box"><input id="mail" type="email" autocomplete="username" autocapitalize="none" spellcheck="false"></div></div>
    <div class="f" style="margin-top:18px"><label for="pass">Contraseña</label><div class="box"><input id="pass" type="password" autocomplete="current-password"></div><small>Para una cuenta nueva, 8 caracteres o más.</small></div>
    <div class="row" style="margin-top:22px"><button class="btn main" type="submit">Entrar</button><button class="btn" type="button" data-create>Crear cuenta</button></div>
    <div class="row" style="margin-top:12px"><button class="btn" type="button" data-reset>He olvidado la contraseña</button></div></section></form>
    <div class="row center" style="margin-top:16px"><button class="btn" data-demo>Verla con datos de ejemplo</button></div>`;
}
let asking = false;
async function access(how) {
  if (asking) return; clearErr();
  const mail = $('#mail').value.trim(), pass = $('#pass').value;
  if (!/^\S+@\S+\.\S+$/.test(mail)) { setErr('mail', 'Escribe tu correo.'); return $('#mail').focus(); }
  if (how !== 'reset' && pass.length < (how === 'create' ? 8 : 1)) { setErr('pass', how === 'create' ? 'Escribe una contraseña de 8 caracteres o más.' : 'Escribe tu contraseña.'); return $('#pass').focus(); }
  asking = true;
  try {
    await CUENTA[how](mail, pass);
    if (how === 'reset') toast('Si ese correo tiene cuenta, te llegará un mensaje para cambiar la contraseña.');
  } catch (e) { toast(AUTH_ERR[e?.code] || 'No se ha podido entrar. Prueba otra vez.'); }
  asking = false;
}
let leaving = false;
async function leave() {
  leaving = true;
  try { await CUENTA.leave(); try { localStorage.removeItem(DRAFT); } catch {} location.reload(); }
  catch { leaving = false; toast('Hay cambios sin subir. Conéctate a internet antes de cerrar sesión.'); }
}
const rows = () => C.derive(db.profile, db.entries);

function demoDb() {
  const at = n => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const raw = [
    [70, 84.6, 94, 39, 104, 35, 60, [18, 31, 20], 'Empiezo hoy'],
    [56, 83.9, 93, 39, 104, 35, 60, [17, 30, 19], ''],
    [42, 83.0, 91.5, 38.8, 103.5, 35.2, 59.5, [16, 28, 18.5], 'Tres días de gimnasio por semana'],
    [28, 82.4, 90.5, 38.6, 103.5, 35.4, 59.5, [15, 26.5, 18], ''],
    [14, 81.6, 89.5, 38.5, 103, 35.5, 59, [14, 25, 17], 'Duermo mejor'],
    [0, 80.9, 88.5, 38.5, 103, 35.7, 59, [13.5, 23.5, 16.5], ''],
  ];
  return {
    profile: { sex: 'hombre', birth: new Date().getFullYear() - 38, height: 178, goal: 'perder', goalWeight: 78, goalFat: 15, train: 3, about: '' },
    entries: raw.map(([n, weight, waist, neck, chest, arm, thigh, f, note], i) => ({
      id: i + 1, date: at(n), weight, waist, neck, chest, arm, thigh, fatMethod: 'pinza', note,
      folds: { pecho: [f[0], f[0] + .5, f[0] - .5], abdomen: [f[1], f[1], f[1]], muslo: [f[2], f[2], f[2]] },
    })),
  };
}

// ---------- Utilidades ----------
let toastT;
function toast(text, label, fn) {
  const t = $('#toast'); t.textContent = text;
  if (label) { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { t.className = ''; fn(); }; t.append(b); }
  t.className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => t.className = '', label ? 8000 : 4000);
}
const parse = s => { s = String(s).trim().replace(',', '.'); return s === '' ? null : /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN; };
const show = v => isNum(v) ? String(v).replace('.', ',') : '';
const field = (id, label, unit, val = '', hint = '', small = '') => `<div class="f"><label for="${id}">${label}</label>
  <div class="box"><input id="${id}" inputmode="decimal" autocomplete="off" value="${esc(val)}" placeholder="${esc(hint)}"><span>${unit}</span></div>${small ? `<small>${small}</small>` : ''}</div>`;
const chips = (name, list, cur) => `<div class="chips" role="group">${list.map(([k, t]) => `<button type="button" data-${name}="${k}" aria-pressed="${k === cur}">${t}</button>`).join('')}</div>`;
const svg24 = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
// Barra superior: guía a la izquierda, título en el centro, perfil a la derecha
const head = (title, sub = '', lead = '') => `<header class="top"><div class="in"><div class="bar"><div>${sub ? `<p>${sub}</p>` : ''}<h1>${title}</h1></div>
  ${db.profile || db.entries.length ? `<a href="#guia" aria-label="Cómo medirte">${svg24('<path d="M9 9a3 3 0 1 1 4.4 2.7c-1 .6-1.4 1.2-1.4 2.300M12 17.8v.1"/>')}</a><a href="#perfil" aria-label="Tu perfil">${svg24('<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c.8-4.4 3.8-6.3 7.5-6.3s6.7 1.9 7.5 6.3"/>')}</a>` : ''}
  </div>${lead ? `<p class="lead">${lead}</p>` : ''}</div></header>`;
function setErr(id, msg) {
  const f = document.getElementById(id).closest('.f, .takes'); f.classList.add('bad');
  const p = document.createElement('div'); p.className = 'err'; p.textContent = msg; f.after(p); return id;
}
function clearErr() { document.querySelectorAll('.bad').forEach(e => e.classList.remove('bad')); document.querySelectorAll('.err').forEach(e => e.remove()); }

// ---------- Progreso ----------
const METRICS = [['weight', 'Peso', 'kg'], ['fat', 'Grasa', '%'], ['waist', 'Cintura', 'cm'], ['lean', 'Masa magra', 'kg'], ['chest', 'Pecho', 'cm'], ['hip', 'Cadera', 'cm'], ['arm', 'Brazo', 'cm'], ['thigh', 'Muslo', 'cm'], ['calf', 'Gemelo', 'cm'], ['neck', 'Cuello', 'cm'], ['back', 'Espalda', 'cm']];
let metric = 'weight';
const goalOf = k => k === 'weight' ? db.profile?.goalWeight : k === 'fat' ? db.profile?.goalFat : null;
const ICON = {
  bien: '<svg viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="19" fill="#dcefd4"/><path d="M12 19.500l5 5 9.5-11" fill="none" stroke="var(--good)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  ojo: '<svg viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="19" fill="#fde4de"/><path d="M19 10.500v10.500M19 26.500v.5" stroke="var(--red)" stroke-width="3.4" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="19" fill="#ffefbd"/><path d="M19 17.500v9.500M19 11.500v.5" stroke="var(--accent)" stroke-width="3.4" stroke-linecap="round"/></svg>',
};
const TAG = { bien: 'Va bien', ojo: 'Atención', info: 'Para saber' };

const empty = title => { view.innerHTML = head(title) + `<div class="in"><section style="text-align:center">${figure()}<h2 style="margin-top:14px">Haz tu primera medición</h2>
  <p class="mute" style="margin-inline:auto">Con el peso y la cintura ya puedes empezar. La grasa puedes añadirla cuando quieras.</p>
  <div class="row center"><a class="btn main" href="#medir">Medirme ahora</a><a class="btn" href="#guia">Ver cómo se mide</a></div></section></div>`; };

// Figura con anillo: el anillo entero es tu peso, repartido en masa magra y grasa
function figure(fat = null) {
  const R = 118, len = 2 * Math.PI * R, gap = 20, part = fat === null ? 0 : fat / 100 * len;
  const arc = (from, size, color) => `<circle cx="150" cy="150" r="${R}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${Math.max(size - gap, 1)} ${len}" stroke-dashoffset="${-from - gap / 2}" transform="rotate(-90 150 150)"/>`;
  return `<svg class="ring" viewBox="0 0 300 300" role="img" aria-label="${fat === null ? 'Figura del cuerpo' : `Tu peso: ${fmt(100 - fat)} % masa magra y ${fmt(fat)} % grasa`}">
    <defs><linearGradient id="rg" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#f5a800"/><stop offset="1" stop-color="#ffd23d"/></linearGradient><radialGradient id="gl"><stop stop-color="#ffd03a" stop-opacity=".6"/><stop offset="1" stop-color="#ffd03a" stop-opacity="0"/></radialGradient></defs>
    <circle cx="150" cy="150" r="108" fill="url(#gl)"/>
    ${fat === null ? arc(0, len + gap, 'url(#rg)') : arc(0, part, 'var(--fat)') + arc(part, len - part, 'url(#rg)')}
    <ellipse cx="150" cy="284" rx="42" ry="6" fill="#9a6a00" opacity=".22"/><g transform="translate(85.5 2) scale(.645)">${BODY}</g></svg>`;
}
function spark(s, k) {
  if (s.length < 2) return '';
  const v = s.map(e => e[k]), lo = Math.min(...v), hi = Math.max(...v), t = Math.max(C.daysBetween(s[0].date, s[s.length - 1].date), 1);
  const p = s.map(e => `${(C.daysBetween(s[0].date, e.date) / t * 100).toFixed(1)} ${(6 + (hi - e[k]) / (hi - lo || 1) * 40).toFixed(1)}`).join('L');
  return `<svg class="spark" viewBox="0 0 100 64" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="sg" x2="0" y2="1"><stop stop-color="#ef6f6c" stop-opacity=".4"/><stop offset="1" stop-color="#ef6f6c" stop-opacity="0"/></linearGradient></defs><path d="M${p}V64H0Z" fill="url(#sg)"/><path d="M${p}" fill="none" stroke="#ef6f6c" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}
const TILE_ICON = {
  heart: ['#a8324a', '<path d="M12 20.500S3.5 15.3 3.5 9.300A4.6 4.6 0 0 1 12 6.900a4.6 4.6 0 0 1 8.5 2.400c0 6-8.5 11.2-8.5 11.200z" fill="#ef6f8a"/>'],
  flame: ['#8f4700', '<path d="M12.5 2.500c.6 3.8 5.9 6 5.9 11.700a6.4 6.4 0 0 1-12.8 0c0-2.7 1.4-4.5 2.8-5.9.2 1.6.8 2.5 1.7 3 .1-3.5.6-6.4 2.4-8.800z" fill="#f58a1f"/><path d="M12 13.500c1.6 1.5 2.3 2.6 2.3 3.900a2.3 2.3 0 0 1-4.6 0c0-1.3.8-2.5 2.3-3.900z" fill="#ffe9bd"/>'],
  bolt: ['#7d5600', '<path d="M13.5 2.500L5 13.500h5.500L9.5 21.500l9-11.500H13z" fill="#f2b40c"/>'],
  bell: ['#6b3f96', '<path d="M2.5 10v4M5.5 7v10M18.5 7v10M21.5 10v4M6 12h12" stroke="#9a62c7" stroke-width="3" stroke-linecap="round"/>'],
};
const tile = (icon, name, value, note, cls = 'mute') => `<div class="card tile"><h2 style="color:${TILE_ICON[icon][0]}"><span class="ic">${svg24(TILE_ICON[icon][1])}</span>${name}</h2><div><p class="big">${value}</p><p class="st ${cls}">${note}</p></div></div>`;
const fbItem = f => `<li class="${f.tone}">${ICON[f.tone]}<div><span class="tag">${TAG[f.tone]}</span><h3>${esc(f.title)}</h3><p>${esc(f.text).replace(/(\d) (%|kg|cm)/g, '$1\u00a0$2')}</p></div></li>`;

function resumen() {
  const r = rows(), p = db.profile; if (!r.length) return empty('Resumen');
  if (!p) return resumenSinPerfil(r);
  const last = r[r.length - 1], adult = C.ageAt(p, last.date) >= 18;
  const f = C.latest(r, 'fat'), w = C.latest(r, 'weight'), l = C.latest(r, 'lean'), en = C.energy(p, r), ind = C.indicators(p, r), fb = C.feedback(p, r);
  const range = f && C.fatRange(p, f.date), fl = f && C.LEVELS.fat(f.fat, range), bl = w && C.LEVELS.bmi(w.bmi);
  view.innerHTML = head('Resumen', C.dateText(last.date, true)) + `<div class="in">
    <div class="hero"><div>${figure(f ? f.fat : null)}${f ? '<p class="key"><span><i style="background:var(--lean)"></i>Masa magra</span><span><i style="background:var(--fat)"></i>Grasa</span></p>' : ''}</div>
      <div class="card fat"><h2>Grasa corporal</h2>${f ? `<p class="big">${fmt(f.fat)}<small> %</small></p>${adult ? `<p class="st ${fl[1]}">${fl[0]}</p>` : ''}${spark(C.series(r, 'fat'), 'fat')}<p class="st mute">${isNum(p.goalFat) ? `Objetivo: ${fmt(p.goalFat)} %` : adult ? `Rango sano: ${range[0]} a ${range[1]} %` : ''}</p>`
        : '<p class="mute small" style="margin:8px 0 12px">Aún sin medir.</p><a class="btn" href="#guia">Cómo medirla</a>'}</div></div>
    <div class="tiles">${w ? tile('heart', adult ? 'IMC' : 'Peso', adult ? fmt(w.bmi) : fmt(w.weight), adult ? bl[0] : 'kg', adult ? bl[1] : 'mute') : tile('heart', 'IMC', '–', 'Falta el peso')}
      ${tile('flame', 'Metabolismo basal', en ? en.bmr.toLocaleString('es-ES', { useGrouping: 'always' }) : '–', 'kcal al día')}
      ${tile('bolt', 'Calorías para mantenerte', en ? en.day.toLocaleString('es-ES', { useGrouping: 'always' }) : '–', 'kcal al día')}
      ${tile('bell', 'Masa magra', l ? fmt(l.lean) : '–', l ? 'kg' : 'Falta la grasa')}</div>
    <div class="two">${ind.length ? `<section><h2>Indicadores de salud</h2><ul class="ind">${ind.map(i => `<li><div><b>${i.value}</b><span>${i.name}</span></div><p class="st ${i.tone}">${i.status}</p><div class="track"><i style="left:${i.zone[0]}%;width:${i.zone[1] - i.zone[0]}%"></i><u style="width:${i.pos}%"></u></div></li>`).join('')}</ul></section>` : ''}
    ${fb.length ? `<section><h2>Lo más importante</h2><ul class="fb">${fb.slice(0, 2).map(fbItem).join('')}</ul><div class="row" style="margin-top:18px"><a class="btn main" href="#compartir">Pedir valoración</a><a class="btn" href="#analisis">Ver análisis</a></div></section>` : ''}</div></div>`;
}

// Con mediciones pero sin perfil se enseña todo lo que no depende de la altura ni de la edad
const askProfile = n => `<h2>Completa tu perfil</h2><p class="mute">Con tu sexo, año de nacimiento y altura calculo el IMC, las calorías y el feedback de tus ${n} mediciones.</p><a class="btn main" href="#perfil">Completar perfil</a>`;
function resumenSinPerfil(r) {
  const last = r[r.length - 1];
  const tiles = [['heart', 'weight', 'Peso', 'kg'], ['bolt', 'waist', 'Cintura', 'cm'], ['bell', 'arm', 'Brazo', 'cm'], ['flame', 'hip', 'Cadera', 'cm']].map(([i, k, n, u]) => {
    const s = C.series(r, k); if (!s.length) return '';
    const a = s[0], b = s[s.length - 1];
    return tile(i, n, `${fmt(b[k])}<small> ${u}</small>`, s.length > 1 ? `${signed(b[k] - a[k])} ${u} en ${C.span(C.daysBetween(a.date, b.date))}` : C.dateText(b.date, true));
  }).join('');
  view.innerHTML = head('Resumen', C.dateText(last.date, true)) + `<div class="in"><div class="tiles">${tiles}</div>
    <div class="row"><a class="btn" href="#analisis">Ver gráficas</a><a class="btn" href="#historial">Ver historial</a></div>
    <div class="two"><section>${askProfile(r.length)}</section><div>${figure()}</div></div></div>`;
}

function analisis() {
  const r = rows(); if (!r.length) return empty('Análisis');
  const have = METRICS.filter(([k]) => C.series(r, k).length);
  if (!have.length) metric = null; else if (!have.some(m => m[0] === metric)) metric = have[0][0];
  view.innerHTML = head('Análisis', esc(C.headline(db.profile, r))) + `<div class="in">
    ${metric ? `<section>${chips('metric', have, metric)}<svg class="tape" id="tape" role="img"></svg></section>` : ''}
    <div class="two">${metric ? '<section><h2 id="ptitle"></h2><div class="plot" id="plot"></div></section>' : ''}
    <section>${db.profile ? `<h2>Qué dicen tus datos</h2><ul class="fb">${C.feedback(db.profile, r).map(fbItem).join('')}</ul>` : askProfile(r.length)}</section></div></div>`;
  draw();
}

function historial() {
  const r = rows(); if (!r.length) return empty('Historial');
  view.innerHTML = head('Historial', `${r.length} ${r.length === 1 ? 'medición' : 'mediciones'}`) + `<div class="in"><section><ul class="log">${r.slice().reverse().map(e => `<li><div><b>${C.dateText(e.date, true)}</b><span>${[
      isNum(e.weight) && `${fmt(e.weight, 2)} kg`, e.fat !== null && `${fmt(e.fat)} % de grasa (${{ pinza: 'pinza', cinta: 'cinta', bascula: 'báscula' }[e.fatMethod]})`,
      ...C.TAPE.map(([k, n]) => isNum(e[k]) && `${n.toLowerCase()} ${fmt(e[k])} cm`)].filter(Boolean).join(' · ')}</span>${e.note ? `<span>«${esc(e.note)}»</span>` : ''}</div>
      <div><button data-edit="${e.id}">Editar</button><button data-del="${e.id}">Borrar</button></div></li>`).join('')}</ul></section></div>`;
}

function draw() {
  if (!$('#tape') || !metric) return;
  const [, name, unit] = METRICS.find(m => m[0] === metric), s = C.series(rows(), metric), goal = goalOf(metric);
  drawTape($('#tape'), s, goal, name, unit);
  $('#ptitle').textContent = `${name}, ${unit === '%' ? 'en %' : 'en ' + unit}`;
  drawPlot($('#plot'), s, goal, unit);
}

// La cinta: dónde empezaste, dónde estás y adónde vas
function drawTape(svg, s, goal, name, unit) {
  const W = svg.clientWidth, k = metric, a = s[0][k], b = s[s.length - 1][k];
  const vals = [a, b, ...(isNum(goal) ? [goal] : [])];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const range = Math.max(hi - lo, 4), step = [1, 2, 5, 10, 20].find(x => range * 1.5 / x <= Math.max(4, W / 75)) || 50;
  const mid = (lo + hi) / 2; lo = mid - range * .75; hi = mid + range * .75;
  const x = v => (v - lo) / (hi - lo) * W, minor = step / (step === 2 ? 4 : 5);
  let o = `<rect y="52" width="${W}" height="52" rx="12" fill="var(--fill)"/>`;
  for (let i = Math.ceil(lo / minor); i * minor <= hi; i++) {
    const v = i * minor, big = Math.abs(v / step - Math.round(v / step)) < 1e-6;
    o += `<path d="M${x(v)} 52v${big ? 20 : 11}" stroke="#8a6508" stroke-width="${big ? 2 : 1.2}"/>`;
    if (big && x(v) > 14 && x(v) < W - 14) o += `<text class="n" x="${x(v)}" y="95" text-anchor="middle">${fmt(v)}</text>`;
  }
  const clampX = (v, half) => Math.min(Math.max(x(v), half), W - half);
  const below = [];
  if (s.length > 1 && Math.abs(a - b) > 0.05) below.push([a, `Inicio ${fmt(a)}`]);
  if (isNum(goal)) below.push([goal, `Objetivo ${fmt(goal)}`]);
  const near = below.length === 2 && Math.abs(clampX(a, 45) - clampX(goal, 55)) < 116;
  below.forEach(([v, t], i) => {
    const y = 126 + (near && i ? 20 : 0);
    o += `<path d="M${x(v)} 52V${y - 14}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="${i || below.length === 1 && isNum(goal) ? '5 4' : ''}"/><text x="${clampX(v, 52)}" y="${y}" text-anchor="middle">${t}</text>`;
  });
  o += `<path d="M${x(b)} 38V104" stroke="var(--accent)" stroke-width="5" stroke-linecap="round"/><text class="now" x="${clampX(b, 96)}" y="30" text-anchor="middle">${s[s.length - 1].date === C.today() ? 'Hoy' : 'Último'} ${fmt(b)} ${unit}</text>`;
  svg.innerHTML = o;
  svg.setAttribute('aria-label', `${name}: ahora ${fmt(b)} ${unit}, al empezar ${fmt(a)}${isNum(goal) ? `, objetivo ${fmt(goal)}` : ''}`);
}

function drawPlot(box, s, goal, unit) {
  if (s.length < 2) { box.innerHTML = '<p class="mute">Aquí verás la gráfica cuando tengas dos mediciones.</p>'; return; }
  box.innerHTML = '<svg role="img" aria-label="Evolución. Los valores están en el historial."></svg><div class="tip" hidden></div>';
  const svg = $('svg', box), tip = $('.tip', box), W = svg.clientWidth, H = 240, k = metric, L = 40, R = 48, T = 22, B = 30;
  const vs = s.map(e => e[k]).concat(isNum(goal) ? [goal] : []);
  let lo = Math.min(...vs), hi = Math.max(...vs); const pad = Math.max((hi - lo) * .15, .5); lo -= pad; hi += pad;
  const yr = s[0].date.slice(0, 4) !== s[s.length - 1].date.slice(0, 4), many = s.length > 9;
  const span = Math.max(C.daysBetween(s[0].date, s[s.length - 1].date), 1);
  const x = e => L + C.daysBetween(s[0].date, e.date) / span * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const step = [.5, 1, 2, 5, 10, 20, 50].find(q => (hi - lo) / q <= 5) || 100;
  let o = '';
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) o += `<path d="M${L} ${y(v)}H${W - R}" stroke="var(--rule)"/><text x="${L - 8}" y="${y(v) + 5}" text-anchor="end">${fmt(v)}</text>`;
  if (isNum(goal)) o += `<path d="M${L} ${y(goal)}H${W - R}" stroke="var(--mute)" stroke-width="1.5" stroke-dasharray="6 5"/><text x="${L + 4}" y="${y(goal) - 6}">Objetivo</text>`;
  o += `<defs><linearGradient id="pg" x2="0" y2="1"><stop stop-color="#fbc92e" stop-opacity=".65"/><stop offset="1" stop-color="#fbc92e" stop-opacity="0"/></linearGradient></defs><path d="M${s.map(e => `${x(e)} ${y(e[k])}`).join('L')}V${H - B}H${L}Z" fill="url(#pg)"/>`;
  o += `<path d="M${s.map(e => `${x(e)} ${y(e[k])}`).join('L')}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>`;
  s.forEach((e, i) => o += `<circle cx="${x(e)}" cy="${y(e[k])}" r="${i === s.length - 1 ? 6 : many ? 3 : 4}" fill="var(--accent)" stroke="#fff" stroke-width="${many ? 1 : 2}"/>`);
  const z = s[s.length - 1];
  o += `<text class="end" x="${x(z) + 10}" y="${y(z[k]) + 6}">${fmt(z[k])}</text><text x="${L}" y="${H - 6}">${C.dateText(s[0].date, yr)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${C.dateText(z.date, yr)}</text><path class="cur" d="" stroke="var(--mute)"/>`;
  svg.innerHTML = o;
  svg.onpointermove = svg.onpointerdown = ev => {
    const px = ev.clientX - svg.getBoundingClientRect().left;
    const e = s.reduce((m, q) => Math.abs(x(q) - px) < Math.abs(x(m) - px) ? q : m);
    tip.hidden = false; tip.innerHTML = `<b>${fmt(e[k])} ${unit}</b> ${C.dateText(e.date, yr)}`;
    tip.style.left = Math.min(Math.max(x(e), 70), W - 70) + 'px';
    $('.cur', svg).setAttribute('d', `M${x(e)} ${T}V${H - B}`);
  };
  svg.onpointerleave = () => { tip.hidden = true; $('.cur', svg).setAttribute('d', ''); };
}

// ---------- Medir ----------
let editing = null, method = null, dateTouched = false;
const FOLD_HELP = {
  pecho: 'Pliegue en diagonal, a medio camino entre la axila y el pezón.',
  abdomen: 'Pliegue vertical, 2 cm a la derecha del ombligo.',
  muslo: 'Pliegue vertical, por delante, a medio camino entre la ingle y la rodilla.',
  triceps: 'Pliegue vertical, por detrás del brazo, a medio camino entre hombro y codo.',
  suprailiaco: 'Pliegue en diagonal, justo encima del hueso de la cadera, hacia el costado.',
};
const LIMITS = { weight: [30, 300], neck: [20, 70], back: [25, 160], chest: [50, 200], waist: [40, 220], hip: [50, 220], arm: [12, 80], thigh: [25, 120], calf: [15, 80], fatManual: [3, 65] };

function medir() {
  const p = db.profile, r = rows(), prev = r[r.length - 1];
  let d = editing ? db.entries.find(e => e.id === editing) : null, vals = {};
  if (d) {
    for (const k in LIMITS) vals[k] = show(d[k]);
    for (const s in d.folds || {}) d.folds[s].forEach((v, i) => vals[`${s}_${i}`] = show(v));
    vals.date = d.date; vals.note = d.note || ''; method = d.fatMethod || 'pinza'; dateTouched = true;
  } else {
    if (!demo) try { vals = JSON.parse(localStorage.getItem(DRAFT)) || {}; } catch {}
    method = vals.method || (prev && prev.fatMethod) || 'pinza'; dateTouched = !!vals.date;
  }
  const hint = k => !editing && prev && isNum(prev[k]) ? 'antes ' + fmt(prev[k]) : '';
  const num = (k, n, u) => field(k, n, u, vals[k], hint(k));
  view.innerHTML = head(editing ? 'Corregir medición' : 'Nueva medición', editing ? C.dateText(d.date, true) : '', editing ? '' : 'Por la mañana, en ayunas y después de ir al baño. Rellena solo lo que midas hoy.') +
  `<form class="in" id="form" novalidate>
    <section><div class="grid">${num('weight', 'Peso', 'kg')}<div class="f"><label for="date">Fecha</label><input type="date" id="date" value="${vals.date || C.today()}" max="${C.today()}"></div></div></section>
    <section><h2>Grasa corporal</h2>${chips('method', [['pinza', 'Con pinza'], ['cinta', 'Con cinta'], ['bascula', 'Con báscula']], method)}<div id="fatbox"></div>
      <div class="result" id="fatres" aria-live="polite"></div></section>
    <section><h2>Contornos con cinta</h2><div class="grid">${C.TAPE.map(([k, n]) => num(k, n, 'cm')).join('')}</div><p class="small" style="margin-top:14px"><a href="#guia">Dónde poner la cinta</a></p></section>
    <section><div class="f"><label for="note">Nota</label><textarea id="note" rows="2" placeholder="Cómo has dormido, comido o entrenado estos días">${esc(vals.note)}</textarea></div>
      <div class="row" style="margin-top:20px"><button class="btn main" type="submit">${editing ? 'Guardar cambios' : 'Guardar medición'}</button>${editing ? '<button class="btn" type="button" data-cancel>Cancelar</button>' : ''}</div></section></form>`;
  fatBox(vals);
}
function fatBox(vals = {}) {
  const p = db.profile, b = $('#fatbox');
  if (method === 'pinza') b.innerHTML = `<p style="margin:16px 0">Pellizca en los tres puntos, siempre en tu lado derecho. Haz tres tomas de cada uno y la app calcula la media. <a href="#guia">Ver cómo se usa la pinza</a></p>` +
    C.SITES[p.sex].map(s => `<fieldset class="fold"><legend>${C.SITE_NAME[s]}</legend><p>${FOLD_HELP[s]}</p><div class="takes">${[0, 1, 2].map(i =>
      `<div class="box"><input id="${s}_${i}" aria-label="${C.SITE_NAME[s]}, toma ${i + 1}, en milímetros" placeholder="${i + 1}ª" inputmode="decimal" autocomplete="off" value="${esc(vals[`${s}_${i}`])}"><span>mm</span></div>`).join('')}</div></fieldset>`).join('');
  else if (method === 'cinta') b.innerHTML = `<p style="margin:16px 0 0">Se calcula con ${p.sex === 'hombre' ? 'el cuello y la cintura' : 'el cuello, la cintura y la cadera'} que pongas abajo, en contornos, y con tu altura.</p>`;
  else b.innerHTML = `<div class="grid" style="margin-top:16px">${field('fatManual', 'Grasa que marca', '%', vals.fatManual)}</div><p class="small mute" style="margin-top:12px">Las básculas cambian mucho con el agua que has bebido. Mídete siempre en las mismas condiciones.</p>`;
  fatLive();
}
function readForm() {
  const e = { fatMethod: method, folds: {} };
  for (const k in LIMITS) { const i = document.getElementById(k); e[k] = i ? parse(i.value) : null; }
  if (method === 'pinza') for (const s of C.SITES[db.profile.sex]) e.folds[s] = [0, 1, 2].map(i => parse($(`#${s}_${i}`).value));
  e.date = dateTouched && $('#date').value || C.today(); e.note = $('#note').value.trim();
  return e;
}
function fatLive() {
  const e = readForm(), [r] = C.derive(db.profile, [{ ...e, id: 0 }]), box = $('#fatres');
  if (r.fat !== null) {
    const wide = Object.entries(e.folds).filter(([, a]) => { const v = a.filter(isNum); return v.length > 1 && Math.max(...v) - Math.min(...v) > Math.max(2, C.mean(v) * .1); }).map(([s]) => C.SITE_NAME[s].toLowerCase());
    box.innerHTML = `<b>${fmt(r.fat)} %</b><span>${r.lean !== null ? `${fmt(r.fatKg)} kg de grasa y ${fmt(r.lean)} kg de masa magra` : 'Pon el peso para saber cuántos kilos son'}${wide.length ? `. Las tomas de ${wide.join(' y ')} salen muy distintas: repítelas.` : ''}</span>`;
  } else {
    const missing = method === 'pinza' ? C.SITES[db.profile.sex].filter(s => C.mean(e.folds[s]) === null).map(s => C.SITE_NAME[s].toLowerCase())
      : method === 'cinta' ? (db.profile.sex === 'hombre' ? ['neck', 'waist'] : ['neck', 'waist', 'hip']).filter(k => !isNum(e[k])).map(k => C.TAPE.find(t => t[0] === k)[1].toLowerCase()) : ['el dato de la báscula'];
    box.innerHTML = `<span>${missing.length ? `Para calcular la grasa falta: ${missing.join(', ')}` : 'Con estos números no sale un resultado válido. Revísalos.'}</span>`;
  }
}
function saveDraft() {
  if (editing || demo) return;
  const d = { method, note: $('#note').value }; if (dateTouched) d.date = $('#date').value;
  document.querySelectorAll('#form input[inputmode]').forEach(i => { if (i.value) d[i.id] = i.value; });
  try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch {}
}
async function submitEntry() {
  clearErr();
  const e = readForm(), errs = [];
  for (const [k, [a, b]] of Object.entries(LIMITS)) if (e[k] !== null && !(e[k] >= a && e[k] <= b)) errs.push(setErr(k, `Escribe un número entre ${a} y ${b}.`));
  for (const [s, a] of Object.entries(e.folds)) a.forEach((v, i) => { if (v !== null && !(v >= 1 && v <= 80) && !errs.some(x => x.startsWith(s))) errs.push(setErr(`${s}_${i}`, 'El pliegue va en milímetros, entre 1 y 80.')); });
  if (e.date > C.today()) errs.push(setErr('date', 'La fecha no puede ser futura.'));
  if (errs.length) { const f = document.getElementById(errs[0]); f.focus(); f.scrollIntoView({ block: 'center' }); return; }
  const some = Object.keys(LIMITS).some(k => isNum(e[k])) || Object.values(e.folds).flat().some(isNum);
  if (!some) { toast('Escribe al menos una medida.'); $('#weight').focus(); return; }
  if (editing) db.entries = db.entries.map(x => x.id === editing ? { ...e, id: editing } : x);
  else db.entries.push({ ...e, id: Date.now() });
  const btn = $('#form button[type=submit]'); if (btn.disabled) return; btn.disabled = true;
  const wasNew = !editing, ok = await save(); btn.disabled = false; if (!ok) return;
  if (wasNew && !demo) try { localStorage.removeItem(DRAFT); } catch {}
  editing = null; go('resumen'); toast('Medición guardada.');
}

// ---------- Guía ----------
const HALF = '<path d="M88 66C78 76 62 77 52 85C49 100 58 120 62 138C66 156 68 172 66 188C63 202 61 214 61 230L101 244V66Z"/><path d="M54 84C42 86 36 98 35 114C34 134 32 150 28 168C25 186 21 204 18 220C16 231 24 238 30 230C34 222 37 206 42 190C47 174 52 156 55 138C59 122 62 104 54 84Z"/><path d="M61 222C57 248 60 280 66 312C65 330 62 350 66 374C69 392 72 404 72 416C66 424 60 430 62 434H84C86 424 84 412 84 400C88 378 92 352 88 328C90 300 97 270 101 240Z"/>';
// Líneas de músculo de medio cuerpo; la otra mitad es un reflejo
const MUSCLE = '<path d="M97 79C84 83 72 83 58 91M100 86V120M98 117C87 126 70 122 60 107M100 126V214M98 139H85M98 157H84M98 175H86M83 126C79 150 82 182 92 208M64 190C74 210 86 224 98 231M56 92C49 102 45 116 51 130M41 128C46 144 43 158 36 170M33 176C32 192 28 204 24 214M69 244C64 280 72 304 82 318M93 250C92 280 88 302 80 316M71 326C75 334 83 334 87 326M69 344C66 362 74 386 79 402M84 344C85 360 82 380 80 396M92 60L98 78"/>';
const BODY = `<defs><linearGradient id="skin" x1="0" x2="1"><stop stop-color="#ffd977"/><stop offset=".45" stop-color="#eda93a"/><stop offset="1" stop-color="#c47a17"/></linearGradient><g id="man"><ellipse cx="100" cy="34" rx="18" ry="23"/><path d="M89 48L88 74H112L111 48Z"/>${HALF}<g transform="translate(200 0) scale(-1 1)">${HALF}</g></g><g id="mus" fill="none" stroke="#fff6dd" stroke-width="1.7" stroke-linecap="round">${MUSCLE}</g><mask id="mm"><use href="#man" fill="#fff"/></mask></defs><g mask="url(#mm)"><rect width="200" height="440" fill="url(#skin)"/><g opacity=".62"><use href="#mus"/><use href="#mus" transform="translate(200 0) scale(-1 1)"/></g></g>`;
// Puntos de pinza: x, y y ángulo del pliegue. El lado derecho del cuerpo queda a la izquierda del dibujo.
const PTS = { pecho: [70, 102, 40], abdomen: [86, 180, 90], muslo: [77, 272, 90], triceps: [44, 126, 95], suprailiaco: [70, 196, 35] };
const BANDS = { neck: [88, 112, 60], back: [48, 152, 92], chest: [58, 142, 112], waist: [66, 134, 178], hip: [61, 139, 216], arm: [35, 60, 122], thigh: [61, 97, 256], calf: [64, 89, 352] };
const TAPE_HELP = {
  back: 'De hombro a hombro, por detrás. Usa siempre los mismos dos puntos, porque aquí es fácil que baile varios centímetros.',
  neck: 'Justo debajo de la nuez, con la cinta recta y sin apretar.', chest: 'A la altura de los pezones, al soltar el aire con normalidad.',
  waist: 'A la altura del ombligo, de pie, sin meter tripa y al soltar el aire.', hip: 'Por la parte más ancha del culo, con los pies juntos.',
  arm: 'A medio camino entre hombro y codo, con el brazo relajado y colgando.', thigh: 'A medio camino entre la ingle y la rodilla, con el peso repartido en los dos pies.',
  calf: 'Por la parte más ancha, de pie.',
};
let gMode = 'pinza', gPt = null;
function guia() {
  const p = db.profile, sites = C.SITES[p.sex], tape = C.TAPE.map(t => t[0]), list = gMode === 'pinza' ? sites : tape;
  if (!list.includes(gPt)) gPt = list[0];
  const name = k => gMode === 'pinza' ? C.SITE_NAME[k] : C.TAPE.find(t => t[0] === k)[1];
  const marks = gMode === 'pinza'
    ? sites.map((k, i) => { const [x, y, a] = PTS[k], on = k === gPt; return `<g class="pt" data-pt="${k}"><circle cx="${x}" cy="${y}" r="22" fill="transparent"/><path d="M${x - 14} ${y}h28" transform="rotate(${a} ${x} ${y})" stroke="var(--red)" stroke-width="4" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="${on ? 11 : 8}" fill="${on ? '#c42a1c' : '#241c08'}"/><text x="${x}" y="${y + 5}">${i + 1}</text></g>`; }).join('')
    : tape.map(k => { const [a, b, y] = BANDS[k], on = k === gPt; const d = `M${a - 2} ${y}Q${(a + b) / 2} ${y + 9} ${b + 2} ${y}`; return `<g class="pt" data-pt="${k}"><path d="${d}" fill="none" stroke="transparent" stroke-width="26"/><path d="${d}" fill="none" stroke="#241c08" stroke-width="${on ? 13 : 9}"/><path d="${d}" fill="none" stroke="${on ? '#e2452f' : '#fff'}" stroke-width="${on ? 10 : 6}"/></g>`; }).join('');
  view.innerHTML = head('Cómo medirte', 'Toca un punto del cuerpo') +
  `<div class="in"><div class="row center">${chips('gmode', [['pinza', 'Pinza de grasa'], ['cinta', 'Cinta métrica']], gMode)}</div><section class="two bodymap"><svg class="body-fig" viewBox="0 0 200 440" role="img" aria-label="Cuerpo de frente con los puntos de medida">${BODY}${marks}</svg>
    <div>${chips('pt', list.map((k, i) => [k, gMode === 'pinza' ? `${i + 1}. ${name(k)}` : name(k)]), gPt)}
      <div class="how" style="margin-top:16px" aria-live="polite"><h3>${name(gPt)}</h3><p style="margin-top:6px">${gMode === 'pinza' ? FOLD_HELP[gPt] : TAPE_HELP[gPt]}</p></div>
      <p class="small mute" style="margin-top:14px">${gMode === 'pinza' ? 'La raya roja marca la dirección del pliegue. El dibujo te mira de frente: tu lado derecho es el que ves a la izquierda.' : 'La cinta va horizontal y pegada a la piel, sin hundirla.'}</p></div></section>` +
  (gMode === 'pinza' ? `<section class="two"><div><h2>Usar la pinza paso a paso</h2><ol class="steps">${[
      ['Prepárate', 'Piel seca, sin crema y antes de entrenar. De pie y con el músculo relajado.'],
      ['Pellizca', 'Con el pulgar y el índice de la mano izquierda, coge piel y grasa y sepárala del músculo. Si al tensar el músculo se te escapa, estabas cogiendo músculo: repite.'],
      ['Pon la pinza', 'Colócala 1 cm por debajo de tus dedos, recta respecto a la piel y a media altura del pliegue. No sueltes los dedos.'],
      ['Lee los milímetros', 'Suelta el gatillo del todo y lee a los 2 segundos. En las pinzas de plástico, aprieta hasta el clic o hasta que coincidan las flechas.'],
      ['Repite tres veces', 'Haz una ronda por los tres puntos y vuelve a empezar, en vez de repetir seguido en el mismo sitio. Si dos tomas se separan más de 2 mm, haz otra.'],
      ['Apunta los números', 'Escríbelos en Medir. La app saca la media y calcula el porcentaje con tu edad.'],
    ].map(([a, b]) => `<li><div><b>${a}</b>${b}</div></li>`).join('')}</ol></div>
    <div><h2>Qué estás cogiendo</h2><svg class="pinch" viewBox="0 0 420 300" role="img" aria-label="Corte del pliegue: la pinza abraza dos capas de piel y grasa, sin músculo">
      <rect x="0" y="236" width="420" height="50" fill="#b5483f"/><path d="M0 246H420M0 260H420M0 274H420" stroke="#000" opacity=".15" stroke-width="2"/>
      <path d="M0 236V196H120C158 196 160 172 160 130C160 76 176 60 200 60C224 60 240 76 240 130C240 172 242 196 280 196H420V236Z" fill="#ffd95c"/>
      <path d="M0 194H120C158 194 160 172 160 130C160 76 176 60 200 60C224 60 240 76 240 130C240 172 242 194 280 194H420" fill="none" stroke="#c98f6b" stroke-width="8"/>
      <path d="M20 96C60 88 100 98 154 130" fill="none" stroke="var(--ink)" stroke-width="13" stroke-linecap="round"/><path d="M380 96C340 88 300 98 246 130" fill="none" stroke="var(--ink)" stroke-width="13" stroke-linecap="round"/>
      <path d="M160 30H240M160 22V38M240 22V38" stroke="var(--red)" stroke-width="3"/><text x="200" y="16" text-anchor="middle">Lo que lees, en mm</text>
      <text x="8" y="78">Pinza</text><text x="10" y="221" style="fill:#000">Grasa</text><text x="10" y="267" style="fill:#fff">Músculo, fuera del pliegue</text></svg>
      <h2 style="margin-top:28px">Hasta dónde fiarte</h2><p>Bien hecho, el resultado puede desviarse unos 3 o 4 puntos del valor real. Lo útil es la tendencia: mismo método, misma persona midiendo y misma hora. Con medirte cada dos semanas basta.</p>
      <p>Si alguien puede hacerte la medida, mejor: en el tríceps y el costado es difícil llegar solo sin tensar el músculo.</p></div></section>`
  : `<section class="two"><div><h2>Para que los números sirvan</h2><p>Mídete siempre a la misma hora, sin ropa en la zona y antes de entrenar. Haz dos medidas de cada sitio y apunta la media.</p></div><div><h2>Grasa solo con la cinta</h2><p>Si un día no tienes la pinza, la app puede estimar la grasa con ${p.sex === 'hombre' ? 'cuello y cintura' : 'cuello, cintura y cadera'}. No mezcles los dos métodos: dan números distintos.</p></div></section>`) + '</div>';
}

// ---------- Compartir ----------
let ask = 'general', own = '';
const text = () => C.report(db.profile, rows(), ask, own);
function compartir() {
  if (!db.entries.length) return empty('Compartir');
  const can = !CLAUDE && !!navigator.share;
  view.innerHTML = head('Compartir', 'Valoración con Gemini', 'Se envía un informe con tus medidas, tu grasa y tu pregunta. Gratis, sin claves ni API.') +
  `<div class="in"><div class="two"><section><h2>Qué quieres preguntarle</h2>${chips('ask', Object.entries(C.ASKS).map(([k, v]) => [k, v[0]]), ask)}
      <div class="f" style="margin:18px 0 22px"><label for="own">Algo más (opcional)</label><textarea id="own" rows="2" placeholder="Por ejemplo: me duele la rodilla, ¿qué ejercicios evito?">${esc(own)}</textarea></div>
      <button class="btn main wide" data-share>${can ? 'Compartir' : 'Copiar informe'}</button>
      <div class="row" style="margin-top:12px">${can ? '<button class="btn" data-copy>Copiar texto</button>' : ''}${CLAUDE ? '<button class="btn" data-file>Guardar archivo</button>' : ''}<a class="btn" href="https://gemini.google.com/app" target="_blank" rel="noopener">Abrir Gemini</a></div></section>
    <section><h2>Qué hacer</h2><ol class="steps">${(can ? [
      ['Pulsa Compartir', 'Se abre el menú de compartir de tu móvil.'], ['Elige Gemini', 'Recibe el informe como un archivo de texto con tu pregunta dentro.'],
      ['Escribe «Lee el archivo y responde»', 'Envíalo y tendrás tu valoración.'], ['Si no sale Gemini', 'Usa Copiar texto, abre Gemini y pega.']]
    : [['Pulsa Copiar informe', 'El informe queda copiado, con tu pregunta dentro.'], ['Abre Gemini', 'Con el botón «Abrir Gemini».'], ['Pega y envía', 'Mantén pulsado el cuadro de texto, toca Pegar y envía.']]
    ).map(([a, b]) => `<li><div><b>${a}</b>${b}</div></li>`).join('')}</ol></section></div>
  <section><details open><summary>Ver lo que se envía</summary><pre id="rep"></pre></details>
    <p class="small mute" style="margin-top:14px">El informe no lleva tu nombre. Al enviarlo, Google lo trata según la privacidad de tu cuenta de Gemini. Es orientación, no consejo médico.</p></section></div>`;
  $('#rep').textContent = text();
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select();
    const ok = document.execCommand('copy'); a.remove(); return ok;
  }
}
const copy = async () => toast(await copyText(text()) ? 'Informe copiado. Pégalo en Gemini.' : 'No se ha podido copiar. Selecciona el texto de abajo y cópialo a mano.');
async function saveFile(filename, data) {
  if (!CLAUDE) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = filename; a.click();
    return setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  try { await (await self.claude.use('downloads')).save({ filename, data }); }
  catch (e) { if (e?.code !== 'declined') toast('Desde aquí no se puede guardar el archivo. Prueba en el navegador.'); }
}
async function share() {
  if (CLAUDE || !navigator.share) return copy();
  // Gemini acepta archivos en el menú de compartir; donde no se pueda, va como texto
  const file = new File([text()], 'mi-progreso.txt', { type: 'text/plain' });
  const data = navigator.canShare?.({ files: [file] }) ? { files: [file] } : { text: text() };
  try { await navigator.share(data); }
  catch (e) { if (e.name !== 'AbortError') toast('No se ha podido abrir el menú.', 'Copiar texto', copy); }
}

// ---------- Perfil ----------
let sex = null, goal = null;
function perfil() {
  const p = db.profile, first = !p; sex = p ? p.sex : sex; goal = p ? p.goal : goal || 'perder';
  view.innerHTML = head(first && !db.entries.length ? 'Mis medidas' : 'Tu perfil', first && !db.entries.length ? 'Tu progreso' : '', !first ? '' : db.entries.length ? `Ya tienes ${db.entries.length} mediciones guardadas. Con estos datos calculo tu IMC, tus calorías y el feedback.` : `Apunta tus medidas, mira tu progreso y pide una valoración a Gemini. ${CUENTA ? 'Todo se guarda en tu cuenta.' : CLAUDE ? 'Todo se guarda en tu cuenta de Claude.' : 'Todo se guarda solo en este dispositivo.'}`) + (first && !db.entries.length ? '<div class="row center" style="margin-bottom:16px"><button class="btn" data-demo>Verla con datos de ejemplo</button></div>' : '') +
  `<form class="in" id="pform" novalidate><section><h2>${first ? 'Empieza por aquí' : 'Tus datos'}</h2>
    <div class="f" id="sexf" style="margin-bottom:18px"><label>Sexo, para la fórmula de la grasa</label>${chips('sex', [['hombre', 'Hombre'], ['mujer', 'Mujer']], sex)}</div>
    <div class="grid">${field('birth', 'Año de nacimiento', '', show(p?.birth))}${field('height', 'Altura', 'cm', show(p?.height))}${field('train', 'Entrenos por semana', 'días', show(p?.train))}</div></section>
    <section><h2>Tu objetivo</h2>${chips('goal', [['perder', 'Perder grasa'], ['ganar', 'Ganar músculo'], ['recomponer', 'Las dos cosas'], ['mantener', 'Mantenerme']], goal)}
    <div class="grid" style="margin-top:18px">${field('goalWeight', 'Peso objetivo', 'kg', show(p?.goalWeight), 'opcional')}${field('goalFat', 'Grasa objetivo', '%', show(p?.goalFat), 'opcional')}</div>
    <div class="f" style="margin-top:18px"><label for="about">Algo que Gemini deba saber</label><textarea id="about" rows="2" placeholder="Lesiones, alergias, horarios, tipo de entreno">${esc(p?.about)}</textarea></div>
    <div style="margin-top:22px"><button class="btn main" type="submit">${first ? 'Empezar' : 'Guardar perfil'}</button></div></section></form>` +
  (store?.diet && !demo ? `<div class="in" style="margin-top:14px"><section id="diet">${dietBox()}</section></div>` : '') +
  `<div class="in" style="margin-top:14px"><section class="two"><div><h2>${CUENTA ? 'Tu cuenta' : 'Copia de seguridad'}</h2><p>${CUENTA && !demo ? `Has entrado como ${esc(user?.email)}. ${snap.entries?.metadata.hasPendingWrites ? 'Hay cambios esperando conexión para subir.' : 'Tus medidas están guardadas en internet.'} Si cambias de móvil, entra con el mismo correo y aparecerán.` : CLAUDE ? 'Tus medidas se guardan en tu cuenta de Claude y las ves en cualquier dispositivo donde entres con ella. Solo se borran si borras este artifact.' : 'Tus datos están solo en este dispositivo. Si borras los datos del navegador, se pierden. Guarda una copia de vez en cuando.'} Al cargar una, sus mediciones se suman a las que ya tienes.</p>
      <div class="row">${first || demo ? '' : '<button class="btn" data-export>Guardar copia</button>'}<label class="btn" for="imp" style="cursor:pointer">Cargar copia</label><input type="file" id="imp" accept=".json,application/json" hidden>${CUENTA && !demo ? '<button class="btn" data-leave>Cerrar sesión</button>' : ''}</div></div>
    <div><h2>Tenerla como app</h2><p>${CLAUDE ? 'Guarda el enlace en la pantalla de inicio del móvil desde el menú del navegador. Ábrela siempre con tu cuenta de Claude.' : `En Android, abre el menú de Chrome y toca «Añadir a pantalla de inicio». En iPhone, toca Compartir en Safari y luego «Añadir a pantalla de inicio».${CUENTA ? '' : ' En iPhone hazlo antes de apuntar nada: la app instalada guarda sus datos aparte.'}`}</p></div></section></div>`;
}
async function submitProfile() {
  clearErr();
  const v = {}, errs = [], y = new Date().getFullYear();
  for (const [k, a, b, req] of [['birth', y - 100, y - 14, 1], ['height', 120, 230, 1], ['train', 0, 14], ['goalWeight', 30, 300], ['goalFat', 3, 60]]) {
    v[k] = parse(document.getElementById(k).value);
    if (v[k] === null ? req : !(v[k] >= a && v[k] <= b)) errs.push(setErr(k, `Escribe un número entre ${a} y ${b}.`));
  }
  if (!errs.length && v.goalWeight && v.goalWeight / (v.height / 100) ** 2 < 18.5) errs.push(setErr('goalWeight', `Para tu altura, menos de ${fmt(Math.ceil(18.5 * (v.height / 100) ** 2))} kg es bajo peso. Pon un objetivo más alto.`));
  if (!sex) { const e = document.createElement('div'); e.className = 'err'; e.textContent = 'Elige una opción para poder calcular la grasa.'; $('#sexf').append(e); $('#sexf').scrollIntoView({ block: 'center' }); return; }
  if (errs.length) { document.getElementById(errs[0]).focus(); return; }
  const first = !db.profile;
  db.profile = { ...v, birth: Math.round(v.birth), sex, goal, about: $('#about').value.trim() };
  if (!await save()) return;
  go(first && !db.entries.length ? 'medir' : 'resumen'); if (!first) toast('Perfil guardado.');
}
const exportData = () => saveFile(`mis-medidas-${C.today()}.json`, JSON.stringify(db, null, 1));
// Solo se aceptan campos conocidos y con el tipo correcto
function cleanImport(d) {
  const p = d?.profile, n = v => isNum(v) ? v : null;
  if (!Array.isArray(d?.entries)) return null;
  // Un archivo con solo mediciones (sin perfil) también vale
  if (p && (!C.SITES[p.sex] || !C.GOAL_NAME[p.goal] || !isNum(p.birth) || !isNum(p.height))) return null;
  const seen = new Set();
  return {
    profile: !p ? null : { sex: p.sex, goal: p.goal, birth: p.birth, height: p.height, train: n(p.train), goalWeight: n(p.goalWeight), goalFat: n(p.goalFat), about: String(p.about || '') },
    entries: d.entries.filter(e => e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && isNum(e.id) && !seen.has(e.id) && seen.add(e.id)).map(e => {
      const o = { id: e.id, date: e.date, note: String(e.note || ''), fatMethod: C.METHOD_NAME[e.fatMethod] ? e.fatMethod : null, folds: {} };
      for (const k in LIMITS) o[k] = n(e[k]);
      for (const s in C.SITE_NAME) if (Array.isArray(e.folds?.[s])) o.folds[s] = [0, 1, 2].map(i => n(e.folds[s][i]));
      return o;
    }),
  };
}
async function importData(file) {
  let d = null; try { d = cleanImport(JSON.parse(await file.text())); } catch {}
  if (!d) return toast('Ese archivo no es una copia de esta app.');
  if (CLOUD && !ready) return toast('Entra primero en tu cuenta.');
  if (await merge(d) === null) return;
  go('resumen');
  const added = fresh.map(e => e.id);
  if (!added.length) return toast('Esas mediciones ya estaban guardadas.');
  toast(`${added.length === 1 ? '1 medición añadida' : `${added.length} mediciones añadidas`}.`, 'Deshacer', async () => { const f = new Set(added); db.entries = db.entries.filter(e => !f.has(e.id)); await save(); route(); });
}

// ---------- Navegación ----------
const VIEWS = { resumen, analisis, historial, medir, guia, compartir, perfil };
function go(v) { if (location.hash === '#' + v) route(); else location.hash = v; }
function route(ev) {
  let v = location.hash.slice(1); if (!VIEWS[v]) v = 'resumen';
  if (!ready && !demo) {
    $('#tabs').hidden = true;
    if (login) { if (!$('#lform')) entrar(); return; }
    view.innerHTML = head('Mis medidas') + `<div class="in"><section role="status" style="text-align:center">${figure()}<p class="mute" style="margin:14px auto 0">${notice}</p></section></div>`;
    return;
  }
  // Sin perfil se pueden ver las mediciones, pero no medir con pinza ni pedir valoración
  if (!db.profile && (!db.entries.length || ['medir', 'guia', 'compartir'].includes(v))) v = 'perfil';
  if (v !== 'medir') editing = null;
  $('#tabs').hidden = !db.profile && !db.entries.length;
  document.querySelectorAll('#tabs a').forEach(a => a.hash === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  VIEWS[v]();
  demoBar();
  scrollTo(0, 0); if (ev) view.focus({ preventScroll: true });
}
function keepScroll(fn) { const y = scrollY; fn(); scrollTo(0, y); }

view.addEventListener('click', ev => {
  const t = ev.target.closest('button, .pt'); if (!t) return; const d = t.dataset;
  const press = () => t.parentNode.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === t));
  if (d.metric) { metric = d.metric; press(); draw(); }
  else if (d.method) {
    const vals = {}; document.querySelectorAll('#form input[inputmode]').forEach(i => vals[i.id] = i.value);
    method = d.method; press(); fatBox({ ...(t.closest('form').kept || {}), ...vals }); t.closest('form').kept = { ...(t.closest('form').kept || {}), ...vals }; saveDraft();
  }
  else if (d.gmode) { gMode = d.gmode; keepScroll(guia); demoBar(); $(`[data-gmode=${gMode}]`).focus({ preventScroll: true }); }
  else if (d.pt) { gPt = d.pt; keepScroll(guia); demoBar(); $(`button[data-pt=${gPt}]`).focus({ preventScroll: true }); }
  else if (d.ask) { ask = d.ask; press(); $('#rep').textContent = text(); }
  else if (d.sex) { sex = d.sex; press(); }
  else if (d.goal) { goal = d.goal; press(); }
  else if (d.edit) { editing = Number(d.edit); go('medir'); }
  else if (d.del) {
    const gone = db.entries.find(e => e.id === Number(d.del)); db.entries = db.entries.filter(e => e !== gone); keepScroll(route);
    save().then(ok => ok ? toast('Medición borrada.', 'Deshacer', async () => { db.entries.push(gone); await save(); route(); }) : route());
  }
  else if ('cancel' in d) { editing = null; go('historial'); }
  else if ('share' in d) share();
  else if ('copy' in d) copy();
  else if ('create' in d) access('create');
  else if ('reset' in d) access('reset');
  else if (d.diet) dietDo(d.diet);
  else if ('leave' in d) leave();
  else if ('export' in d) exportData();
  else if ('file' in d) saveFile('mi-progreso.txt', text());
  else if ('demo' in d) { demo = true; db = demoDb(); metric = 'weight'; go('resumen'); }
  else if ('exit' in d) { demo = false; db = stored(); go('resumen'); }
});
function demoBar() { if (demo && !$('.demo')) view.insertAdjacentHTML('afterbegin', '<div class="demo"><div class="in"><span>Datos de ejemplo, no se guardan</span><button data-exit>Salir</button></div></div>'); }
view.addEventListener('input', ev => {
  if (ev.target.id === 'own') { own = ev.target.value; $('#rep').textContent = text(); }
  if (ev.target.id === 'date') dateTouched = true;
  if (ev.target.closest('#form')) { fatLive(); saveDraft(); }
});
view.addEventListener('change', ev => { if (ev.target.id === 'imp' && ev.target.files[0]) importData(ev.target.files[0]); });
view.addEventListener('submit', ev => { ev.preventDefault(); ({ form: submitEntry, pform: submitProfile, lform: () => access('enter') })[ev.target.id](); });
addEventListener('hashchange', route);
let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(draw, 120); });
route();
if (CLOUD) connect(); else if (db.entries.length) keep();
if (!CLAUDE && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
