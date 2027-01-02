// Reglas del checador, sin pantalla ni base de datos (se prueban con Node).
(function (g) {
  const TIPOS = { entrada: 'Entrada', comida: 'Salida a comer', regreso: 'Regreso de comer', salida: 'Salida' };
  const TURNO_MAX = 16 * 3600e3; // un turno abierto por más de 16 h se da por no cerrado
  const dos = n => String(n).padStart(2, '0');
  const dia = ts => { const d = new Date(ts); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
  const hora = ts => { const d = new Date(ts); return `${dos(d.getHours())}:${dos(d.getMinutes())}`; };
  const validos = rs => rs.filter(r => !r.anulado).sort((a, b) => a.ts - b.ts);

  // Turnos de UN empleado: cada entrada abre uno y la salida lo cierra.
  function turnos(registros) {
    const out = []; let t = null;
    for (const r of validos(registros)) {
      if (r.tipo === 'entrada' || !t || r.ts - t.inicio > TURNO_MAX) {
        t = { inicio: r.ts, marcas: [], cerrado: false }; out.push(t);
      }
      t.marcas.push(r);
      if (r.tipo === 'salida') { t.cerrado = true; t = null; }
    }
    return out;
  }
  function estado(registros, ahora) {
    const ult = turnos(registros).pop();
    if (!ult || ult.cerrado || ahora - ult.inicio > TURNO_MAX) return { clave: 'fuera', opciones: ['entrada'] };
    const u = ult.marcas[ult.marcas.length - 1];
    if (u.tipo === 'comida') return { clave: 'comida', opciones: ['regreso', 'salida'], desde: u.ts };
    const comio = ult.marcas.some(m => m.tipo === 'comida');
    return { clave: 'turno', opciones: comio ? ['salida'] : ['comida', 'salida'], desde: ult.inicio };
  }
  // Sin tocar la pantalla, la app decide qué registro sigue.
  function siguiente(registros, emp, ahora) {
    const s = estado(registros, ahora); if (s.clave === 'fuera') return 'entrada';
    let falta = Infinity; // minutos para su hora de salida
    if (emp.horaSalida) {
      const [h, m] = emp.horaSalida.split(':').map(Number), f = new Date(ahora); f.setHours(h, m, 0, 0);
      falta = (f - ahora) / 60000; if (falta > 720) falta -= 1440; if (falta < -720) falta += 1440; // turnos que cruzan medianoche
    }
    if (s.clave === 'comida') return falta <= 0 ? 'salida' : 'regreso';
    return emp.comida && s.opciones.includes('comida') && falta > 60 ? 'comida' : 'salida';
  }
  function resumenTurno(t, emp) {
    const p = tipo => t.marcas.find(m => m.tipo === tipo);
    const e = p('entrada'), c = p('comida'), g2 = p('regreso'), s = p('salida');
    const avisos = []; let ms = null;
    if (!e) avisos.push('Falta entrada');
    if (!s) avisos.push('Sin salida');
    if (c && !g2) avisos.push('Falta regreso de comida');
    if (!c && g2) avisos.push('Falta salida a comer');
    const mi = x => Math.floor(x.ts / 60000) * 60000; // se cuenta por minuto, igual que se muestra
    if (e && s) {
      ms = mi(s) - mi(e);
      if (c && g2) ms -= mi(g2) - mi(c);
      else if (c) ms = mi(c) - mi(e); // sin regreso solo se cuenta lo comprobado
    }
    let retardo = 0;
    if (e && emp && emp.horaEntrada) {
      const [h, m] = emp.horaEntrada.split(':').map(Number), d = new Date(e.ts);
      const dif = d.getHours() * 60 + d.getMinutes() - (h * 60 + m);
      if (dif > (emp.tolerancia || 0)) retardo = dif;
    }
    return { dia: dia(t.inicio), entrada: e && e.ts, comida: c && c.ts, regreso: g2 && g2.ts, salida: s && s.ts, ms, retardo, avisos };
  }
  // El retardo solo cuenta en la primera entrada del día.
  function reporte(registros, emp) {
    const vistos = new Set();
    return turnos(registros).map(t => {
      const r = resumenTurno(t, emp);
      if (vistos.has(r.dia)) r.retardo = 0;
      if (r.entrada) vistos.add(r.dia);
      return r;
    });
  }
  // Semana de lunes a domingo, con el límite de la ley para el año en que empieza el día trabajado.
  const MAXIMO = { 2027: 46, 2028: 44, 2029: 42 }, DOBLE = { 2028: 10, 2029: 11 };
  const maximo = a => a < 2027 ? 48 : a > 2029 ? 40 : MAXIMO[a], topeDoble = a => a < 2028 ? 9 : a > 2029 ? 12 : DOBLE[a];
  const lunes = f => { const [a, m, d] = f.split('-').map(Number), x = new Date(a, m - 1, d, 12); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return dia(x); };
  // Reparte las horas de UN empleado en normales y extra: por día (jornada) y por semana (máximo legal).
  function extras(filas, jornada) {
    const sem = {}, H = 3600e3;
    return [...filas].sort((a, b) => a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : (a.entrada || 0) - (b.entrada || 0)).map(f => {
      const anio = +f.dia.slice(0, 4), w = lunes(f.dia), s = sem[w] ||= { n: 0, dias: {} }, mx = maximo(anio), hoy = s.dias[f.dia] || 0;
      const normal = f.ms == null ? 0 : Math.max(0, Math.min(f.ms, jornada * H - hoy, mx * H - s.n)), previas = s.n; s.n += normal; s.dias[f.dia] = hoy + normal;
      return { ...f, semana: w, maximo: mx, topeDoble: topeDoble(anio), jornada: +((jornada * H - hoy) / H).toFixed(4), acumulado: previas, normal, extra: f.ms == null ? 0 : f.ms - normal };
    });
  }
  function distancia(a, b) {
    const k = Math.PI / 180, dLa = (b.lat - a.lat) * k, dLo = (b.lng - a.lng) * k;
    const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(dLo / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  // Única fuente del texto de ubicación: sin coordenadas reales nunca dice "en el negocio".
  function textoUbicacion(ub, negocio) {
    if (!ub || !Number.isFinite(ub.lat) || !Number.isFinite(ub.lng)) return { nivel: 'mal', texto: 'Sin ubicación' + (ub && ub.error ? ': ' + ub.error : '') };
    const prec = Math.round(ub.precision || 0);
    if (!negocio) return { nivel: 'ok', texto: `Ubicación guardada (±${prec} m)` };
    const d = distancia(ub, negocio);
    if (d - prec > negocio.radio) return { nivel: 'mal', texto: `Fuera del negocio (a ${d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m'})` };
    if (d + prec <= negocio.radio) return { nivel: 'ok', texto: 'En el negocio' };
    return { nivel: 'medio', texto: `Cerca del negocio, señal imprecisa (±${prec} m)` };
  }
  const duracion = ms => { if (ms == null) return ''; const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)}:${dos(m % 60)}`; };
  // Excel ejecuta lo que empieza con = + - @, por eso se neutraliza.
  const celda = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const csv = filas => '\ufeff' + filas.map(f => f.map(celda).join(',')).join('\r\n');
  g.L = { extras, lunes, TIPOS, siguiente, dia, hora, turnos, estado, reporte, distancia, textoUbicacion, duracion, csv, validos };
  if (typeof module !== 'undefined') module.exports = g.L;
})(typeof window !== 'undefined' ? window : globalThis);
