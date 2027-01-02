'use strict';
const $ = s => document.querySelector(s), v = $('#v');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esperar = ms => new Promise(r => setTimeout(r, ms));
const uid = () => crypto.randomUUID();

/* ---------- Base de datos del celular ---------- */
let db;
const abrir = () => new Promise((ok, mal) => {
  const q = indexedDB.open('checador-htech', 1);
  q.onupgradeneeded = () => {
    const d = q.result; d.createObjectStore('config'); d.createObjectStore('empleados', { keyPath: 'id' });
    d.createObjectStore('registros', { keyPath: 'id' }).createIndex('ts', 'ts'); d.createObjectStore('fotos');
  };
  q.onsuccess = () => ok(q.result); q.onerror = () => mal(q.error);
});
const tx = (tiendas, modo, f) => new Promise((ok, mal) => {
  const t = db.transaction(tiendas, modo); let r; const q = f(t); if (q) q.onsuccess = () => { r = q.result; };
  t.oncomplete = () => ok(r); t.onerror = t.onabort = () => mal(t.error || new Error('No se pudo guardar'));
});
const leer = (s, k) => tx([s], 'readonly', t => t.objectStore(s).get(k));
const todos = s => tx([s], 'readonly', t => t.objectStore(s).getAll());
const poner = (s, o, k) => tx([s], 'readwrite', t => { t.objectStore(s).put(o, k); });
const rango = (a, b) => tx(['registros'], 'readonly', t => t.objectStore('registros').index('ts').getAll(IDBKeyRange.bound(a, b)));
let cfg;
const guardarCfg = () => poner('config', cfg, 'cfg');

/* ---------- PIN ---------- */
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u)));
const de64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function derivar(pin, sal) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: 150000 }, k, 256));
}
async function crearPin(pin) { const sal = crypto.getRandomValues(new Uint8Array(16)); return { sal: b64(sal), h: await derivar(pin, sal) }; }
// 5 intentos fallidos bloquean 2 minutos; queda guardado aunque se recargue la página.
async function revisarPin(quien, guardado, pin) {
  const b = cfg.intentos || (cfg.intentos = {}), i = b[quien] || { n: 0, hasta: 0 };
  if (Date.now() < i.hasta) return `Demasiados intentos. Espera ${Math.ceil((i.hasta - Date.now()) / 60000)} min.`;
  if (await derivar(pin, de64(guardado.sal)) === guardado.h) { delete b[quien]; await guardarCfg(); return ''; }
  i.n++; if (i.n >= 5) { i.n = 0; i.hasta = Date.now() + 120000; } b[quien] = i; await guardarCfg();
  return i.hasta > Date.now() ? 'Demasiados intentos. Espera 2 min.' : 'PIN incorrecto. Intenta de nuevo.';
}

/* ---------- Hora: la del celular; se marca si la hora automática está apagada ---------- */
const horaOficial = () => ({ ts: Date.now(), horaOk: Nativo.horaAutomatica() });

/* ---------- GPS y cámara ---------- */
const MOTIVO = { 1: 'permiso de ubicación negado', 2: 'el celular no encuentra señal', 3: 'el GPS tardó demasiado' };
const ubicar = () => new Promise(ok => {
  if (!navigator.geolocation) return ok({ error: 'este celular no tiene ubicación' });
  navigator.geolocation.getCurrentPosition(
    p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy }),
    e => ok({ error: MOTIVO[e.code] || 'error del GPS' }), { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
});
let flujo;
const apagarCam = () => { flujo?.getTracks().forEach(t => t.stop()); flujo = null; };
async function encenderCam(video) {
  apagarCam();
  try {
    const f = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    if (!video.isConnected) { f.getTracks().forEach(t => t.stop()); return 'cancelado'; }
    flujo = f; video.srcObject = f; await video.play(); return '';
  } catch (e) { return e.name === 'NotAllowedError' ? 'permiso de cámara negado' : 'la cámara no está disponible'; }
}
async function tomarFoto(video) {
  if (!video.videoWidth) return { error: 'la cámara no está lista' };
  const c = document.createElement('canvas'), e = Math.min(1, 480 / video.videoWidth); c.width = video.videoWidth * e; c.height = video.videoHeight * e;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(video, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data; let s = 0, s2 = 0, n = 0;
  for (let i = 0; i < d.length; i += 64) { const l = .3 * d[i] + .59 * d[i + 1] + .11 * d[i + 2]; s += l; s2 += l * l; n++; }
  const m = s / n, dv = Math.sqrt(Math.max(0, s2 / n - m * m));
  if (m < 14 || dv < 4) return { error: 'la foto salió tapada u oscura' };
  return { blob: await new Promise(r => c.toBlob(r, 'image/jpeg', .7)) };
}

/* ---------- Google Sheets: todo se guarda primero aquí y se envía cuando hay internet ---------- */
const guardarReg = async r => { r.rev = (r.rev || 0) + 1; r.env = false; await poner('registros', r); sincronizar(); };
let fila = Promise.resolve(); // un envío a la vez
const llamar = (hoja, registros) => { const p = fila.then(() => llamarYa(hoja, registros)); fila = p.catch(() => {}); return p; };
const llamarYa = (hoja, registros) => new Promise((ok, mal) => {
  window.__enviado = (t, e) => { delete window.__enviado; if (e) return mal(new Error(e)); let d; try { d = JSON.parse(t); } catch { return mal(new Error('Google no dio acceso; publica la aplicación web para "Cualquier usuario"')); } d.ok ? ok(d) : mal(new Error(d.error || 'la hoja no aceptó los datos')); };
  Nativo.enviar(hoja.url, JSON.stringify({ clave: hoja.clave, negocio: cfg.negocio, registros }));
});
const paraHoja = r => ({ id: r.id, tipo: r.tipo, fecha: L.dia(r.ts), hora: L.hora(r.ts), empleado: r.nombre, ubicacion: r.manual ? '' : L.textoUbicacion(r.ub, cfg.lugar).texto, lat: r.ub?.lat, lng: r.ub?.lng, foto: !!r.foto, notas: notas(r).join('. '), anulado: !!r.anulado });
let enviando = false, otra = false, errHoja = '';
async function sincronizar() {
  if (!cfg?.hoja) return; if (enviando) { otra = true; return; } enviando = true;
  try {
    do {
      otra = false; const hoja = cfg.hoja, pend = (await todos('registros')).filter(r => !r.env).sort((a, b) => a.ts - b.ts);
      for (let i = 0; i < pend.length; i += 50) {
        const lote = pend.slice(i, i + 50), d = await llamar(hoja, lote.map(paraHoja)); if (cfg.hoja !== hoja) return;
        const listos = new Set(d.listos);
        // Si el registro cambió mientras se enviaba, queda pendiente para mandar la versión nueva.
        await tx(['registros'], 'readwrite', t => { const s = t.objectStore('registros'); lote.filter(r => listos.has(r.id)).forEach(r => { const q = s.get(r.id); q.onsuccess = () => { const x = q.result; if (x && (x.rev || 0) === (r.rev || 0)) { x.env = true; s.put(x); } }; }); });
        if (lote.some(r => !listos.has(r.id))) throw new Error('la hoja no aceptó algunos registros');
        cfg.hoja.ultimo = Date.now(); await guardarCfg();
      }
      errHoja = '';
    } while (otra);
  } catch (e) { errHoja = e.message; } finally { enviando = false; }
}
setInterval(sincronizar, 60000); addEventListener('online', sincronizar);

/* ---------- Pantallas ---------- */
let turno = 0, urls = [];
function pintar(html) { turno++; apagarCam(); urls.forEach(URL.revokeObjectURL); urls = []; v.innerHTML = html; scrollTo(0, 0); return turno; }
const clic = (s, f) => v.querySelectorAll(s).forEach(b => b.addEventListener('click', async () => {
  if (b.dataset.ocupado) return; b.dataset.ocupado = 1;
  try { await f(b); } catch (e) { console.error(e); alerta('No se pudo completar: ' + (e.message || e)); } finally { delete b.dataset.ocupado; }
}));
function alerta(t, nivel = 'mal') { let a = $('#av'); if (!a) { a = document.createElement('p'); a.id = 'av'; a.setAttribute('role', 'status'); (v.querySelector('main') || v).prepend(a); } a.className = 'e ' + nivel; a.textContent = t; a.scrollIntoView({ block: 'nearest' }); }

/* ---------- Checar sin tocar: acercarse, girar la cabeza y listo ---------- */
const PAUSA = 10 * 60000; // tras checar, la misma persona no vuelve a registrar por 10 min aunque pase enfrente
const decir = t => { if (cfg.voz !== false) Nativo.decir(t); };
let motor; const cargarMotor = () => motor ||= Cara.cargar().catch(e => { motor = null; throw e; });
async function inicio() {
  const em = (await todos('empleados')).filter(e => e.activo), listos = em.filter(e => e.rostros?.length);
  const mio = pintar(`<header class="reloj"><div class="f"><b class="n">${esc(cfg.negocio)}</b><button class="chico" id="ad">Administrador</button></div><div class="h" id="rh"></div><div class="d" id="rd"></div></header>
  <main><div class="cam alta"><video playsinline muted></video><div class="ovalo" id="ov"></div><div class="flecha" id="fl" hidden>↔</div></div><div class="msj" id="ms" role="status"><b>Preparando la cámara…</b><span></span></div></main>`);
  reloj(); clic('#ad', pedirAdmin);
  const ms = (t, d = '', nivel = '') => { if (mio !== turno) return; $('#ms').className = 'msj ' + nivel; $('#ms b').textContent = t; $('#ms span').textContent = d; $('#ov').className = 'ovalo ' + nivel; };
  if (!listos.length) return ms('Falta registrar los rostros', 'Entra a Administrador, pestaña Empleados.', 'medio');
  const video = v.querySelector('video');
  try { await cargarMotor(); } catch (e) { console.error(e); return ms('No se pudo iniciar el reconocimiento', 'Cierra la app y ábrela otra vez.', 'mal'); }
  if (mio !== turno) return;
  const err = await encenderCam(video); if (mio !== turno) return;
  if (err) { ms('No hay cámara', err + '. Toca Administrador para revisar o reinicia la app.', 'mal'); await esperar(15000); if (mio === turno) inicio(); return; }
  try { await vigilar(mio, video, listos, ms); } catch (e) { if (mio !== turno) return; console.error(e); ms('Hubo un problema', 'Se reinicia en unos segundos.', 'mal'); await esperar(4000); if (mio === turno) inicio(); }
}
const flecha = si => { const f = $('#fl'); if (f) f.hidden = !si; };
async function vigilar(mio, video, gente, ms) {
  let fallos = 0, visto = 0, ultima = 0;
  const vivo = () => mio === turno;
  // Observa hasta que se cumpla la condición; devuelve false si la persona se va o se acaba el tiempo.
  const hasta = async (ok, ms2) => { const fin = Date.now() + ms2; let vista = Date.now();
    while (vivo() && Date.now() < fin) { const c = await Cara.mirar(video); if (!vivo()) return false; if (!c.n) { if (Date.now() - vista > 2000) return false; } else { vista = Date.now(); if (c.n > 1) return false; if (ok(c)) return true; } await esperar(60); } return false; };
  const frente = c => Math.abs(c.giro) < .11, seFue = () => hasta(() => false, 12000);
  while (vivo()) {
    const c = await Cara.mirar(video); if (!vivo()) return;
    if (!c.n) { if (Date.now() - visto > 1500) { fallos = 0; ms('Acércate y mira a la cámara', 'No necesitas tocar la pantalla.'); } await esperar(350); continue; }
    visto = Date.now();
    if (c.tam < .3) { ms('Acércate un poco más', 'Tu cara debe llenar el óvalo.'); await esperar(200); continue; }
    if (c.n > 1) { ms('Una persona a la vez', 'Los demás, un paso atrás.', 'medio'); await esperar(400); continue; }
    if (!frente(c)) { ms('Mira de frente'); await esperar(100); continue; }
    // 1. ¿Quién es? Dos lecturas seguidas deben coincidir.
    const d1 = await Cara.leer(video), q1 = d1 && Cara.quien(d1, gente); if (!vivo()) return;
    const d2 = q1 && await Cara.leer(video), q2 = d2 && Cara.quien(d2, gente); if (!vivo()) return;
    if (!q1 || !q2 || q1.e.id !== q2.e.id) { if (++fallos >= 4) { ms('No te reconozco', 'Quítate lentes oscuros, gorra o cubrebocas y busca mejor luz. Si sigue igual, avisa al administrador.', 'mal'); if (fallos === 4) decir('No te reconozco'); } else ms('Reconociendo…', 'Quédate de frente.'); await esperar(250); continue; }
    fallos = 0; const e = q1.e, ahora = Date.now();
    const suyos = (await rango(ahora - 36 * 3600e3, ahora + 864e5)).filter(r => r.emp === e.id), val = L.validos(suyos), ult = val[val.length - 1];
    if (ult && !ult.manual && Math.abs(ahora - ult.ts) < PAUSA) { ms(`${e.nombre}, ya checaste`, `${L.TIPOS[ult.tipo]} a las ${L.hora(ult.ts)}. Podrás checar de nuevo a las ${L.hora(ult.ts + PAUSA)}.`, 'medio'); if (ahora - ultima > 15000) decir('Ya checaste'); ultima = ahora; await seFue(); continue; }
    // 2. ¿Es una persona y no una foto? Un giro leve a cualquier lado y de vuelta al frente.
    const buscando = ubicar();
    if (cfg.giro) { // apagado de fábrica
      ms(`Hola, ${e.nombre}`, 'Gira un poco la cabeza, a cualquier lado.'); flecha(true); decir(`Hola ${e.nombre}. Gira un poco la cabeza`);
      const giro = await hasta(x => Math.abs(x.giro) > .13, 10000); if (!vivo()) return; flecha(false);
      if (!giro) { ms('No se registró', 'No vimos el giro. Intenta otra vez.', 'medio'); await esperar(2000); continue; }
      ms('Ahora mira de frente'); if (!await hasta(frente, 8000)) { if (!vivo()) return; ms('No se registró', 'Intenta otra vez, mirando a la cámara.', 'medio'); await esperar(2000); continue; }
    }
    // 3. Debe seguir siendo la misma persona.
    const d3 = await Cara.leer(video), q3 = d3 && Cara.quien(d3, gente); if (!vivo()) return;
    if (!q3 || q3.e.id !== e.id) { ms('No se registró', 'Intenta otra vez, sin moverte.', 'medio'); await esperar(2000); continue; }
    const foto = await tomarFoto(video), tipo = L.siguiente(suyos, e, Date.now());
    // 4. Cuenta de 3 segundos: alejarse cancela.
    let sigue = true; decir(`${e.nombre}, ${L.TIPOS[tipo]}`);
    for (let n = 3; n && sigue; n--) { ms(`${L.TIPOS[tipo]} en ${n}`, `${e.nombre}, aléjate si no es correcto.`, 'ok'); let vio = false; const fin = Date.now() + 1000; do { const x = await Cara.mirar(video); if (!vivo()) return; vio ||= x.n > 0; await esperar(80); } while (Date.now() < fin); sigue = vio; }
    if (!sigue) { ms('Cancelado', 'No se registró nada.', 'medio'); decir('Cancelado'); await esperar(2000); continue; }
    ms('Guardando…'); const ub = await buscando; if (!vivo()) return;
    return registrar(e, tipo, foto, ub, q3.d);
  }
}
function reloj() { if ($('#rh')) { const d = new Date(); $('#rh').textContent = L.hora(d); $('#rd').textContent = d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }); } }
setInterval(reloj, 1000);

function teclado({ titulo, texto, largo, revisar, bien, cancelar }) {
  let p = '';
  pintar(`<main><h1>${esc(titulo)}</h1><p class="g">${esc(texto)}</p><div class="puntos" aria-hidden="true">${'<i></i>'.repeat(largo)}</div><p id="er" role="alert" class="mal" style="min-height:1.5em;text-align:center"></p>
  <div class="tec">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-n="${n}">${n}</button>`).join('')}<button class="t" data-n="x">Cancelar</button><button data-n="0">0</button><button class="t" data-n="b">Borrar</button></div></main>`);
  let ocupado = false; const mio = turno;
  const pts = () => v.querySelectorAll('.puntos i').forEach((i, k) => i.classList.toggle('x', k < p.length));
  v.querySelectorAll('.tec button').forEach(b => b.addEventListener('click', async () => {
    const n = b.dataset.n; if (n === 'x') return cancelar(); if (ocupado) return;
    if (n === 'b') p = p.slice(0, -1); else if (p.length < largo) p += n;
    $('#er').textContent = ''; pts(); if (p.length < largo) return;
    ocupado = true; const e = await revisar(p); if (mio !== turno) return;
    if (!e) return bien(); $('#er').textContent = e; p = ''; pts(); ocupado = false;
  }));
}
function volverSolo(ms) { const t = turno; setTimeout(() => { if (t === turno) inicio(); }, ms); }
async function registrar(e, tipo, foto, ub, d) {
  const mio = turno, h = horaOficial();
  const prev = (await rango(h.ts + 60000, Infinity)).some(r => !r.manual);
  const r = { id: uid(), emp: e.id, nombre: e.nombre, tipo, ts: h.ts, horaOk: h.horaOk, ub: ub.error ? { error: ub.error } : ub, foto: !!foto.blob };
  r.rostro = Math.round(d * 100) / 100; if (foto.error) r.fotoError = foto.error; if (prev) r.relojAtras = true;
  await tx(['registros', 'fotos'], 'readwrite', t => { t.objectStore('registros').put(r); if (foto.blob) t.objectStore('fotos').put(foto.blob, r.id); });
  sincronizar();
  const u = L.textoUbicacion(r.ub, cfg.lugar);
  pintar(`<section class="listo" role="status"><p>${esc(e.nombre)}</p><h1>${L.TIPOS[tipo]} registrada</h1><div class="h">${L.hora(r.ts)}</div><p>${esc(u.texto)}</p><p>${r.foto ? 'Foto guardada' : 'Sin foto: ' + esc(r.fotoError)}</p></section>`);
  if (tipo === 'regreso') $('.listo h1').textContent = 'Regreso registrado';
  decir(tipo === 'regreso' ? `Regreso registrado, ${e.nombre}` : `${L.TIPOS[tipo]} registrada, ${e.nombre}`); volverSolo(4000);
}

/* ---------- Administrador ---------- */
let ultimo = 0, dentro = false;
addEventListener('pointerdown', () => { ultimo = Date.now(); }, true);
setInterval(() => { if (dentro && Date.now() - ultimo > 180000) salir(); }, 5000);
const salir = () => { dentro = false; fil = {}; inicio(); };
const pedirAdmin = () => { teclado({ titulo: 'Administrador', texto: 'Escribe el PIN de 6 números', largo: 6, revisar: p => revisarPin('admin', cfg.pin, p), bien: () => { dentro = true; ultimo = Date.now(); panel('registros'); }, cancelar: inicio }); volverSolo(45000); };
const TABS = { registros: 'Registros', horas: 'Horas', empleados: 'Empleados', ajustes: 'Ajustes' };
async function panel(tab, aviso) {
  const mio = pintar(`<header class="reloj"><div class="f"><b class="n">${esc(cfg.negocio)}</b><button class="chico" id="sal">Cerrar</button></div></header><nav class="tabs">${Object.entries(TABS).map(([k, n]) => `<button data-tab="${k}" aria-current="${k === tab}">${n}</button>`).join('')}</nav><main id="m"></main>`);
  clic('#sal', salir); clic('[data-tab]', b => panel(b.dataset.tab));
  await ({ registros: verRegistros, horas: verHoras, empleados: verEmpleados, ajustes: verAjustes })[tab](mio);
  if (aviso && mio === turno) alerta(aviso, 'ok');
}
function notas(r) {
  const n = [];
  if (r.manual) n.push(`Agregado por el administrador: ${r.nota}`); else {
    if (!r.foto) n.push('Sin foto: ' + (r.fotoError || '')); if (r.rostro > .42) n.push('Parecido justo: compara la foto con el empleado'); if (!r.horaOk) n.push('Revisar: la hora del celular no coincidía con la real'); if (r.relojAtras) n.push('Revisar: el reloj del celular se movió hacia atrás'); }
  if (r.anulado) n.push('Anulado: ' + r.anulado.nota); return n;
}
let fil = {};
const hoy = () => L.dia(Date.now()), hace = n => { const d = new Date(); d.setDate(d.getDate() - n); return L.dia(d); };
const inicioDe = f => new Date(f + 'T00:00:00').getTime(), finDe = f => new Date(f + 'T23:59:59.999').getTime();
const filtros = em => `<div class="dos"><label class="c">Desde<input type="date" id="fd" value="${fil.d}"></label><label class="c">Hasta<input type="date" id="fh" value="${fil.h}"></label></div><label class="c">Empleado<select id="fe"><option value="">Todos</option>${em.map(e => `<option value="${e.id}" ${fil.e === e.id ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('')}</select></label>`;
const alFiltrar = tab => ['fd', 'fh', 'fe'].forEach((i, k) => $('#' + i).addEventListener('change', x => { if (k < 2 && !x.target.value) return; fil['dhe'[k]] = x.target.value; panel(tab); }));
async function verRegistros(mio) {
  fil.d ||= hoy(); fil.h ||= hoy();
  const em = await todos('empleados'), rs = (await rango(inicioDe(fil.d), finDe(fil.h))).filter(r => !fil.e || r.emp === fil.e).reverse(); if (mio !== turno) return;
  $('#m').innerHTML = filtros(em) + `<button class="btn s" id="man">Agregar registro a mano</button>${rs.length ? '' : '<p class="g">No hay registros en estas fechas.</p>'}` + rs.map(r => {
    const u = L.textoUbicacion(r.ub, cfg.lugar), n = notas(r);
    return `<article class="reg ${r.anulado ? 'an' : ''}">${r.foto ? `<img data-f="${r.id}" alt="Foto de ${esc(r.nombre)}">` : `<div class="sf">Sin foto</div>`}<div><div class="t"><b>${esc(r.nombre)}</b><b>${L.hora(r.ts)}</b></div><p>${L.TIPOS[r.tipo]} · ${L.dia(r.ts)}</p>${r.manual ? '' : `<p class="${u.nivel}">${esc(u.texto)}</p>`}${n.map(x => `<p class="g">${esc(x)}</p>`).join('')}${r.ub && r.ub.lat != null ? `<a href="https://maps.google.com/?q=${+r.ub.lat},${+r.ub.lng}" target="_blank" rel="noopener">Ver mapa</a> ` : ''}${r.anulado ? '' : `<button class="lk mal" data-an="${r.id}">Anular</button>`}</div></article>`; }).join('');
  alFiltrar('registros'); clic('#man', () => aMano(em)); clic('[data-an]', b => anular(rs.find(r => r.id === b.dataset.an)));
  for (const i of v.querySelectorAll('[data-f]')) { const f = await leer('fotos', i.dataset.f); if (mio !== turno) return; if (f) { const u = URL.createObjectURL(f); urls.push(u); i.src = u; } }
}
function forma(titulo, cuerpo, boton, f, volver) {
  pintar(`<main><h1>${titulo}</h1>${cuerpo}<button class="btn" id="g">${boton}</button><button class="btn s" id="c">Cancelar</button></main>`); clic('#c', () => panel(volver)); clic('#g', f);
}
function anular(r) { forma('Anular registro', `<p>${esc(r.nombre)}, ${L.TIPOS[r.tipo]}, ${L.dia(r.ts)} ${L.hora(r.ts)}. No se borra: queda tachado y deja de contar en las horas.</p><label class="c">Motivo<input id="no" maxlength="200"></label>`, 'Anular', async () => { const n = $('#no').value.trim(); if (!n) return alerta('Escribe el motivo.'); r.anulado = { nota: n, ts: Date.now() }; await guardarReg(r); panel('registros'); }, 'registros'); }
function aMano(em) { forma('Agregar registro a mano', `<label class="c">Empleado<select id="e">${em.map(e => `<option value="${e.id}">${esc(e.nombre)}</option>`).join('')}</select></label><label class="c">Tipo<select id="t">${Object.entries(L.TIPOS).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label><label class="c">Fecha y hora<input type="datetime-local" id="f"></label><label class="c">Motivo<input id="no" maxlength="200" placeholder="Olvidó checar"></label>`, 'Guardar registro', async () => {
  const e = em.find(x => x.id === $('#e').value), ts = new Date($('#f').value).getTime(), nota = $('#no').value.trim(); if (!e || !ts || !nota) return alerta('Completa empleado, fecha y motivo.'); if (ts > Date.now()) return alerta('La fecha no puede ser futura.');
  await guardarReg({ id: uid(), emp: e.id, nombre: e.nombre, tipo: $('#t').value, ts, manual: true, nota, creado: Date.now() }); panel('registros', 'Registro guardado.'); }, 'registros'); }

const JORNADA = () => cfg.jornada || 8;
// Se leen semanas completas para que las horas extra salgan bien aunque el periodo empiece a media semana.
async function filasHoras() {
  const em = await todos('empleados'), ini = L.lunes(fil.d), rs = await rango(inicioDe(ini) - 864e5, finDe(fil.h) + 864e5);
  return em.filter(e => !fil.e || e.id === fil.e).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).flatMap(e => {
    const fs = L.extras(L.reporte(rs.filter(r => r.emp === e.id), e).filter(x => x.dia >= ini && x.dia <= fil.h), JORNADA()).filter(x => x.dia >= fil.d), base = {};
    return fs.map(x => ({ emp: e.id, nombre: e.nombre, ...x, previas: base[x.semana] ??= x.acumulado }));
  });
}
async function verHoras(mio) {
  fil.d ||= hoy(); fil.h ||= hoy();
  const em = await todos('empleados'), fs = await filasHoras(); if (mio !== turno) return; const tot = {};
  fs.forEach(f => { const t = tot[f.emp] ||= { n: f.nombre, ms: 0, x: 0, r: 0, a: 0 }; t.ms += f.ms || 0; t.x += f.extra; if (f.retardo) t.r++; if (f.avisos.length) t.a++; });
  const h = x => x ? L.hora(x) : '–';
  $('#m').innerHTML = filtros(em) + `<div class="tres"><button class="btn s" id="s7">7 días</button><button class="btn s" id="s15">15 días</button><button class="btn s" id="sm">Este mes</button></div>` + (fs.length ? `<button class="btn g2" id="ex">Descargar Excel</button><h2>Totales</h2><div class="tw"><table><tr><th>Empleado<th>Horas<th>Extra<th>Retardos<th>Por revisar</tr>${Object.values(tot).map(t => `<tr><td>${esc(t.n)}<td>${L.duracion(t.ms)}<td>${L.duracion(t.x)}<td>${t.r}<td>${t.a}</tr>`).join('')}</table></div><h2>Por día</h2><div class="tw"><table><tr><th>Día<th>Empleado<th>Entrada<th>Comida<th>Regreso<th>Salida<th>Horas<th>Extra<th>Notas</tr>${fs.map(f => `<tr><td>${f.dia}<td>${esc(f.nombre)}<td>${h(f.entrada)}<td>${h(f.comida)}<td>${h(f.regreso)}<td>${h(f.salida)}<td>${L.duracion(f.ms) || '–'}<td>${f.extra ? L.duracion(f.extra) : '–'}<td>${esc([f.retardo ? `Retardo ${f.retardo} min` : '', ...f.avisos].filter(Boolean).join(', '))}</tr>`).join('')}</table></div>` : '<p class="g">No hay registros en estas fechas.</p>');
  alFiltrar('horas'); const desde = d => { fil.d = d; fil.h = hoy(); panel('horas'); }; clic('#s7', () => desde(hace(6))); clic('#s15', () => desde(hace(14))); clic('#sm', () => desde(hoy().slice(0, 8) + '01'));
  clic('#ex', async b => {
    b.disabled = true; b.textContent = 'Preparando Excel…';
    try { const ok = await entregar(await hacerExcel(em, fs, (n, t) => { b.textContent = `Agregando fotos: ${n} de ${t}`; ultimo = Date.now(); }), `Asistencia ${fil.d} a ${fil.h}.xlsx`); if (ok && mio === turno) alerta('Excel listo.', 'ok'); }
    finally { b.disabled = false; b.textContent = 'Descargar Excel'; }
  });
}
async function hacerExcel(em, filas, avance) {
  const regs = (await rango(inicioDe(fil.d), finDe(fil.h))).filter(r => !fil.e || r.emp === fil.e);
  // Dos empleados con el mismo nombre se distinguen en el Excel con un número.
  const nom = {}, usados = {}; em.forEach(e => { const k = e.nombre.toLowerCase(); usados[k] = (usados[k] || 0) + 1; nom[e.id] = usados[k] > 1 ? `${e.nombre} (${usados[k]})` : e.nombre; });
  const hay = new Set([...filas.map(f => f.emp), ...regs.map(r => r.emp)]);
  let logo = ''; for (const u of ['logo.png', 'icono-192.png']) { try { const r = await fetch(u); if (r.ok) { const b = await r.blob(); logo = await new Promise(ok => { const l = new FileReader(); l.onload = () => ok(l.result); l.readAsDataURL(b); }); break; } } catch { /* sin logo */ } }
  return Excel.crear({ negocio: cfg.negocio, desde: fil.d, hasta: fil.h, logo, jornada: JORNADA(), avance, foto: id => leer('fotos', id),
    empleados: em.filter(e => hay.has(e.id)).map(e => ({ id: e.id, nombre: nom[e.id] })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')), filas: filas.map(f => ({ ...f, nombre: nom[f.emp] })),
    registros: regs.map(r => { const u = L.textoUbicacion(r.ub, cfg.lugar); return { id: r.id, emp: r.emp, ts: r.ts, nombre: nom[r.emp] || r.nombre, tipo: L.TIPOS[r.tipo], foto: r.foto, ubicacion: r.manual ? '' : u.texto, malUbicacion: u.nivel === 'mal', mapa: r.ub?.lat != null ? `https://maps.google.com/?q=${+r.ub.lat},${+r.ub.lng}` : '', notas: notas(r).join('. '), anulado: !!r.anulado }; }) });
}
async function entregar(blob, nombre) {
  if (!Nativo.abrirArchivo()) throw new Error('no hay espacio en el celular');
  const paso = 393216; // múltiplo de 3 para que cada parte sea base64 completo
  for (let i = 0; i < blob.size; i += paso) if (!Nativo.parte(b64l(new Uint8Array(await blob.slice(i, i + paso).arrayBuffer())))) throw new Error('no hay espacio en el celular');
  const r = await new Promise(ok => { window.__guardado = x => { delete window.__guardado; ok(x); }; Nativo.guardarComo(nombre, blob.type); });
  if (r === 'error') throw new Error('el archivo no se guardó'); return r;
}
async function verEmpleados(mio) {
  const em = (await todos('empleados')).sort((a, b) => b.activo - a.activo || a.nombre.localeCompare(b.nombre, 'es')), n = em.filter(e => e.activo).length; if (mio !== turno) return;
  $('#m').innerHTML = `<p>${n} de ${cfg.limite} empleados activos</p><button class="btn" id="nv" ${n >= cfg.limite ? 'disabled' : ''}>Agregar empleado</button>${n >= cfg.limite ? '<p class="g">Tu plan está completo. Escribe a H-Tech Soluciones para sumar empleados: 56 6727 3196.</p>' : ''}<div class="gente">${em.map(e => `<button class="emp" data-e="${e.id}"><span><b>${esc(e.nombre)}</b><small>${!e.activo ? 'Dado de baja' : !e.rostros?.length ? 'Falta registrar su rostro' : e.horaEntrada ? `Entra ${e.horaEntrada}${e.horaSalida ? `, sale ${e.horaSalida}` : ''}` : 'Rostro registrado'}</small></span></button>`).join('')}</div>`;
  clic('#nv', () => editar(null, n)); clic('[data-e]', b => editar(em.find(e => e.id === b.dataset.e), n));
}
function editar(e, activos) {
  forma(e ? 'Editar empleado' : 'Agregar empleado', `<label class="c">Nombre<input id="n" maxlength="60" autocomplete="off" value="${esc(e?.nombre)}"></label><div class="dos"><label class="c">Hora de entrada<input id="h" type="time" value="${esc(e?.horaEntrada)}"></label><label class="c">Hora de salida<input id="hs" type="time" value="${esc(e?.horaSalida)}"></label></div><label class="c">Tolerancia de retardo (min)<input id="t" type="number" min="0" max="120" value="${e?.tolerancia ?? 10}"></label>
  <label class="k"><input type="checkbox" id="co" ${e?.comida ? 'checked' : ''}> Checa su salida y regreso de comida</label><p class="g">La app elige el registro sola: entrada, comida, regreso y salida. A partir de una hora antes de su hora de salida, lo toma como salida.</p>
  ${e ? `<label class="k"><input type="checkbox" id="a" ${e.activo ? 'checked' : ''}> Activo (puede checar)</label>` : ''}<label class="k"><input type="checkbox" id="c1" ${e?.permisoRostro ? 'checked' : ''}> El empleado leyó el aviso de privacidad y autorizó por escrito el uso de su rostro, foto y ubicación</label>`, e?.rostros?.length ? 'Guardar' : 'Guardar y registrar rostro', async () => {
    const nombre = $('#n').value.trim(), act = e ? $('#a').checked : true, comida = $('#co').checked, sale = $('#hs').value;
    if (!nombre) return alerta('Escribe el nombre.'); if (!$('#c1').checked) return alerta('Falta confirmar la autorización del empleado.'); if (act && !e?.activo && activos >= cfg.limite) return alerta('Tu plan ya está completo.');
    if (comida && !sale) return alerta('Pon su hora de salida para distinguir la comida de la salida.');
    const x = { id: e?.id || uid(), nombre, activo: act, horaEntrada: $('#h').value, horaSalida: sale, comida, tolerancia: Math.max(0, Math.min(120, +$('#t').value || 0)), permisoRostro: e?.permisoRostro || Date.now(), rostros: act ? e?.rostros || [] : [] };
    await poner('empleados', x); act && !x.rostros.length ? enrolar(x) : panel('empleados', act ? 'Empleado guardado.' : 'Empleado dado de baja. Se borró su rostro.');
  }, 'empleados');
  if (e?.rostros?.length) { const b = document.createElement('button'); b.className = 'btn s'; b.id = 'rr'; b.textContent = 'Volver a registrar su rostro'; $('#c').before(b); clic('#rr', () => enrolar(e)); }
}
async function enrolar(e) {
  const mio = pintar(`<main><h1>Rostro de ${esc(e.nombre)}</h1><div class="cam alta"><video playsinline muted></video><div class="ovalo" id="ov"></div></div><p class="e" id="es" role="status">Preparando la cámara…</p><p class="g">Sin lentes oscuros, gorra ni cubrebocas, con buena luz de frente. Solo debe verse esta persona.</p><button class="btn" id="em" disabled>Empezar</button><button class="btn s" id="c">Dejar para después</button></main>`);
  const es = (t, n = '') => { if (mio === turno) { $('#es').className = 'e ' + n; $('#es').textContent = t; } }, video = v.querySelector('video'); clic('#c', () => panel('empleados'));
  try { await cargarMotor(); } catch (x) { console.error(x); return es('No se pudo iniciar el reconocimiento. Cierra la app y ábrela otra vez.', 'mal'); }
  if (mio !== turno) return; const err = await encenderCam(video); if (mio !== turno) return; if (err) return es('No se puede registrar: ' + err + '.', 'mal');
  es('Cuando el empleado esté frente a la cámara, toca Empezar.'); $('#em').disabled = false;
  clic('#em', async b => {
    b.disabled = true; const rs = [], fin = Date.now() + 40000, falla = t => { es(t, 'mal'); if (mio === turno) b.disabled = false; };
    while (rs.length < 6) {
      if (mio !== turno) return; if (Date.now() > fin) return falla('No se logró a tiempo. Mejora la luz e intenta de nuevo.');
      const c = await Cara.mirar(video); if (mio !== turno) return; ultimo = Date.now();
      if (!c.n) es('No se ve ningún rostro.'); else if (c.n > 1) es('Solo debe verse una persona.'); else if (c.tam < .3) es('Acércate un poco más.'); else if (Math.abs(c.giro) > .13) es('Mira más de frente.');
      else { const luz = await tomarFoto(video); if (luz.error) es('Falta luz: ' + luz.error + '.'); else { const d = await Cara.leer(video); if (mio !== turno) return; if (d) { if (rs.length && Cara.dist(d, rs[0]) > .45) return falla('Las tomas no coinciden. Que se quede solo el empleado e intenta de nuevo.'); rs.push(d); es(`Toma ${rs.length} de 6. Mueve apenas la cabeza.`, 'ok'); } } }
      await esperar(450);
    }
    const otros = (await todos('empleados')).filter(x => x.id !== e.id && x.activo && x.rostros?.length), par = otros.find(x => Cara.aPersona(rs[0], x) < .5); if (mio !== turno) return;
    if (par) return falla(`Se parece demasiado a ${par.nombre}. Revisa que sea la persona correcta; no se guardó.`);
    e.rostros = rs; await poner('empleados', e); if (mio === turno) panel('empleados', `Rostro de ${e.nombre} registrado.`);
  });
}
async function verAjustes(mio) {
  const dias = cfg.respaldo ? Math.floor((Date.now() - cfg.respaldo) / 864e5) : null, pend = (await todos('registros')).filter(r => !r.env).length; if (mio !== turno) return;
  $('#m').innerHTML = `<h2>Respaldo</h2><p class="e ${dias == null || dias > 7 ? 'mal' : 'ok'}">${dias == null ? 'Aún no has hecho un respaldo.' : dias ? `Último respaldo hace ${dias} día(s).` : 'Último respaldo: hoy.'}</p><p>Las fotos y los datos completos están solo en este celular. Si se pierde, se descompone o se desinstala la app, solo se recuperan con un respaldo. Haz uno cada semana y guárdalo en un lugar privado. Lleva registros y fotos, pero no los rostros: en otro celular hay que registrarlos otra vez.</p><button class="btn" id="rp">Hacer respaldo</button><button class="btn s" id="rs">Restaurar un respaldo</button><input type="file" id="ar" accept=".json,application/json" hidden>
  ${cfg.hoja ? `<h2>Google Sheets</h2><p class="e ${pend ? 'medio' : 'ok'}">Conectado a “${esc(cfg.hoja.nombre)}”. ${pend ? `${pend} registro(s) por enviar${errHoja ? ': ' + esc(errHoja) : ''}.` : 'Todo está enviado.'}</p><button class="btn s" id="he">Enviar ahora</button><button class="btn s" id="hd">Desconectar</button>` : ''}
  <h2>Ubicación del negocio</h2><p>${cfg.lugar ? `Definida, con un radio de ${cfg.lugar.radio} m.` : 'Sin definir. Se guarda la ubicación, pero no se compara con el negocio.'}</p><label class="c">Radio permitido (metros)<input type="number" id="ra" min="30" max="2000" value="${cfg.lugar?.radio || 100}"></label><button class="btn s" id="lu">Usar el lugar donde estoy ahora</button>
  <h2>Voz</h2><button class="btn s" id="vo">${cfg.voz === false ? 'Activar la voz' : 'Apagar la voz'}</button>
  <h2>Horas extra</h2><label class="c">Horas normales por día<small>Lo que pase de aquí, o del máximo semanal de ley, cuenta como extra.</small><input type="number" id="jo" min="1" max="12" step="0.5" value="${JORNADA()}"></label><button class="btn s" id="gj">Guardar horas normales</button>
  <h2>Giro de cabeza</h2><p>${cfg.giro ? 'Encendido. Evita que chequen con una foto del empleado.' : 'Apagado. Solo hay que mirar a la cámara, pero una foto del empleado podría engañar a la app.'}</p><button class="btn s" id="gi">${cfg.giro ? 'Dejar de pedir el giro' : 'Pedir el giro'}</button>
  <h2>Datos</h2><label class="c">Nombre del negocio<input id="ng" maxlength="60" value="${esc(cfg.negocio)}"></label><button class="btn s" id="gn">Guardar nombre</button><button class="btn s" id="cp">Cambiar PIN de administrador</button>`;
  clic('#lu', async b => { const r = +$('#ra').value; if (!(r >= 30 && r <= 2000)) return alerta('El radio debe estar entre 30 y 2000 metros.'); b.textContent = 'Buscando ubicación…'; const u = await ubicar(); if (mio !== turno) return; b.textContent = 'Usar el lugar donde estoy ahora'; if (u.error) return alerta('No se guardó: ' + u.error + '.'); if (u.precision > r) return alerta(`La señal es imprecisa (±${Math.round(u.precision)} m). Acércate a una ventana e intenta de nuevo.`); cfg.lugar = { lat: u.lat, lng: u.lng, radio: r }; await guardarCfg(); panel('ajustes', 'Ubicación del negocio guardada.'); });
  clic('#he', async b => { b.textContent = 'Enviando…'; await sincronizar(); while (enviando) await esperar(200); if (mio !== turno) return; await panel('ajustes', errHoja ? undefined : 'Todo está enviado.'); if (errHoja) alerta('No se envió: ' + errHoja + '. Se intentará solo cada minuto.'); });
  clic('#hd', async () => { delete cfg.hoja; errHoja = ''; await guardarCfg(); panel('ajustes', 'Desconectado. Los registros siguen en este celular.'); });
  clic('#gj', async () => { const j = +$('#jo').value; if (!(j >= 1 && j <= 12)) return alerta('Las horas normales deben estar entre 1 y 12.'); cfg.jornada = j; await guardarCfg(); panel('ajustes', 'Horas normales guardadas.'); });
  clic('#gi', async () => { cfg.giro = !cfg.giro; await guardarCfg(); panel('ajustes', cfg.giro ? 'Se pedirá el giro.' : 'Ya no se pedirá el giro.'); });
  clic('#vo', async () => { cfg.voz = cfg.voz === false; await guardarCfg(); panel('ajustes', cfg.voz ? 'Voz activada.' : 'Voz apagada.'); });
  clic('#gn', async () => { const n = $('#ng').value.trim(); if (!n) return alerta('Escribe el nombre.'); cfg.negocio = n; await guardarCfg(); panel('ajustes', 'Nombre guardado.'); });
  clic('#cp', () => forma('Cambiar PIN de administrador', dosPin, 'Guardar PIN', async () => { const p = pinNuevo(); if (!p) return; cfg.pin = await crearPin(p); await guardarCfg(); panel('ajustes', 'PIN cambiado.'); }, 'ajustes'));
  clic('#rp', async b => { b.textContent = 'Preparando…'; const f = await crearRespaldo(); const ok = await entregar(f, `respaldo-checador_${hoy()}.json`); if (ok) { cfg.respaldo = Date.now(); await guardarCfg(); } panel('ajustes', ok ? 'Respaldo guardado. Pásalo a otro lugar, como Drive o una memoria.' : undefined); });
  clic('#rs', () => $('#ar').click()); $('#ar').addEventListener('change', () => { const a = $('#ar').files[0]; if (a) forma('Restaurar respaldo', `<p class="e mal">Se reemplaza todo lo que hay en este celular por el contenido de <b>${esc(a.name)}</b>. No se puede deshacer.</p>`, 'Reemplazar todo', () => restaurar(a), 'ajustes'); });
}
const dosPin = `<label class="c">PIN de 6 números<input id="p1" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label><label class="c">Repite el PIN<input id="p2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label><p class="g">Anótalo en un lugar seguro. Si se olvida, no hay forma de recuperarlo.</p>`;
function pinNuevo() { const p = $('#p1').value; if (!/^\d{6}$/.test(p)) return void alerta('El PIN debe tener 6 números.'); if (/^(\d)\1{5}$|^123456$|^654321$/.test(p)) return void alerta('Ese PIN es muy fácil de adivinar. Elige otro.'); if (p !== $('#p2').value) return void alerta('Los PIN no coinciden.'); return p; }
async function crearRespaldo() {
  const [em, rs] = await Promise.all([todos('empleados'), todos('registros')]); const partes = [JSON.stringify({ tipo: 'checador-htech', v: 1, cfg: { ...cfg, hoja: undefined }, empleados: em.map(({ rostros, ...e }) => e), registros: rs }).slice(0, -1), ',"fotos":{']; let p = true;
  for (const r of rs) if (r.foto) { const f = await leer('fotos', r.id); if (f) { partes.push(`${p ? '' : ','}${JSON.stringify(r.id)}:"${b64l(new Uint8Array(await f.arrayBuffer()))}"`); p = false; } }
  partes.push('}}'); return new Blob(partes, { type: 'application/json' });
}
const b64l = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
async function restaurar(a) {
  let d; try { d = JSON.parse(await a.text()); } catch { return alerta('El archivo está dañado o no es un respaldo.'); }
  if (d.tipo !== 'checador-htech' || !d.cfg?.pin?.h || !Array.isArray(d.empleados) || !Array.isArray(d.registros) || d.registros.some(r => !L.TIPOS[r.tipo] || !Number.isFinite(r.ts) || !/^[\w-]{36}$/.test(r.id)) || d.empleados.some(e => !/^[\w-]{36}$/.test(e.id) || typeof e.nombre !== 'string' || !e.nombre))  return alerta('Este archivo no es un respaldo del checador.');
  d.empleados.forEach(e => { e.rostros = []; });
  const fs = Object.entries(d.fotos || {}).map(([k, s]) => [k, new Blob([de64(s)], { type: 'image/jpeg' })]);
  await tx(['config', 'empleados', 'registros', 'fotos'], 'readwrite', t => { ['empleados', 'registros', 'fotos'].forEach(s => t.objectStore(s).clear()); t.objectStore('config').put(d.cfg, 'cfg'); d.empleados.forEach(e => t.objectStore('empleados').put(e)); d.registros.forEach(r => t.objectStore('registros').put(r)); fs.forEach(([k, b]) => t.objectStore('fotos').put(b, k)); });
  cfg = d.cfg; dentro = false; await inicio(); alerta(`Respaldo restaurado: ${d.registros.length} registros. Falta registrar los rostros en este celular.`, 'ok');
}

/* ---------- Primera vez ---------- */
function primera() {
  const n = Math.min(500, Math.max(1, 3));
  pintar(`<main><h1>Configura el checador</h1><p>Se hace una sola vez, en el celular donde van a checar todos.</p><label class="c">Nombre del negocio<input id="ng" maxlength="60" autocomplete="off" value="Refaccionaria Javier"></label><h2>PIN de administrador</h2>${dosPin}<button class="btn" id="g">Empezar</button><button class="btn s" id="rs">Tengo un respaldo</button><input type="file" id="ar" accept=".json,application/json" hidden></main>`);
  clic('#g', async () => { const ng = $('#ng').value.trim(); if (!ng) return alerta('Escribe el nombre del negocio.'); const p = pinNuevo(); if (!p) return; cfg = { negocio: ng, limite: n, pin: await crearPin(p) }; await guardarCfg(); dentro = true; ultimo = Date.now(); panel('empleados', 'Listo. Ahora agrega a los empleados y registra su rostro.'); });
  clic('#rs', () => $('#ar').click()); $('#ar').addEventListener('change', () => { if ($('#ar').files[0]) restaurar($('#ar').files[0]); });
}
let oculto = 0;
window.__atras = () => { if (!cfg || window.__guardado) return; dentro ? salir() : inicio(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (dentro && Date.now() - oculto > 60000) salir(); else if (cfg && $('#rh')) inicio(); } else oculto = Date.now(); });
(async () => {
  if (!window.isSecureContext) return pintar('<main><h1>Usa la dirección segura</h1><p>Abre esta misma dirección, pero que empiece con <b>https://</b></p></main>');
  if (window.__faltaInstalar) return pintar('<header class="reloj"><b class="n">Refaccionaria Javier</b></header><main><h1>Agrégalo a la pantalla de inicio</h1><p>1. Toca el botón <b>Compartir</b> de Safari (el cuadro con una flecha hacia arriba).</p><p>2. Elige <b>Agregar a inicio</b> y toca <b>Agregar</b>.</p><p>3. Cierra Safari y abre <b>Ref. Javier</b> desde el ícono nuevo.</p><p class="g">Hazlo así desde el principio: lo que se registra en Safari no pasa al ícono.</p></main>');
  if (!crypto.randomUUID || !navigator.mediaDevices) return pintar('<main><h1>Actualiza el celular</h1><p>En iPhone se necesita iOS 16.4 o posterior. En Android, abre esta dirección con Chrome actualizado.</p></main>');
  try { db = await abrir(); cfg = await leer('config', 'cfg'); cfg ? (sincronizar(), await inicio()) : primera(); } catch (e) { console.error(e); pintar('<main><h1>No se pudo abrir la base de datos</h1><p>Revisa que el celular tenga espacio libre y vuelve a abrir la app.</p></main>'); }
})();
