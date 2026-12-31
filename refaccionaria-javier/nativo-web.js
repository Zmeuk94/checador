'use strict';
// Hace en iPhone (Safari) lo que en Android hace la parte nativa de la app.
(() => {
  const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalada = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  // Safari y el ícono de inicio guardan datos por separado: solo se usa desde el ícono.
  window.__faltaInstalar = esIOS && !instalada;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);

  // La hora se compara con la del servidor; sin internet no se puede comprobar y vale la última revisión.
  let horaBien = true;
  const revisarHora = async () => { try { const p = Date.now(), r = await fetch('manifest.webmanifest?h=' + p, { method: 'HEAD', cache: 'no-store' }), s = Date.parse(r.headers.get('date')); if (s) horaBien = Math.abs(Date.now() - s) < 120000; } catch { /* sin internet */ } };
  revisarHora(); setInterval(revisarHora, 120000);

  let candado; const despierto = async () => { try { if (document.visibilityState === 'visible') { revisarHora(); candado = await navigator.wakeLock?.request('screen'); } } catch { /* se usa Bloqueo automático: Nunca */ } };
  despierto(); document.addEventListener('visibilitychange', despierto); addEventListener('pointerdown', () => { if (!candado || candado.released) despierto(); });

  // iPhone solo permite hablar después de que alguien toca la pantalla una vez.
  addEventListener('pointerdown', () => { try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* sin voz */ } }, { once: true });

  let partes = [];
  window.Nativo = {
    horaAutomatica: () => horaBien,
    decir(t) { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'es-MX'; speechSynthesis.speak(u); } catch { /* sin voz */ } },
    // text/plain evita la consulta previa entre sitios, que Google no contesta.
    enviar(url, cuerpo) {
      const c = new AbortController(), t = setTimeout(() => c.abort(), 45000);
      fetch(url, { method: 'POST', body: cuerpo, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: c.signal })
        .then(async r => window.__enviado(r.ok ? await r.text() : '', r.ok ? '' : 'Google respondió ' + r.status), () => window.__enviado('', navigator.onLine ? 'Google no dio acceso o no hay internet' : 'sin internet')).finally(() => clearTimeout(t));
    },
    abrirArchivo() { partes = []; return true; },
    parte(b) { partes.push(Uint8Array.from(atob(b), x => x.charCodeAt(0))); return true; },
    // Compartir en iPhone exige un toque directo, por eso aparece este botón.
    guardarComo(nombre, tipo) {
      const f = new File(partes, nombre, { type: tipo }); partes = [];
      const d = document.createElement('div'); d.className = 'capa'; d.innerHTML = '<div><h1>Archivo listo</h1><p id="an"></p><button class="btn" id="as">Guardar o compartir</button><button class="btn s" id="ax">Cancelar</button></div>';
      document.body.append(d); d.querySelector('#an').textContent = nombre;
      const fin = x => { d.remove(); window.__guardado(x); };
      d.querySelector('#ax').onclick = () => fin(false);
      d.querySelector('#as').onclick = async () => {
        if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return fin(true); } catch (e) { return fin(e.name === 'AbortError' ? false : 'error'); } }
        const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = nombre; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); fin(true);
      };
    }
  };
  navigator.storage?.persist?.().catch(() => {});
})();
