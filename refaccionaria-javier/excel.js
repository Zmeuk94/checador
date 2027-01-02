'use strict';
// Arma el reporte de Excel dentro del celular (ExcelJS y JSZip, licencia MIT).
window.Excel = (() => {
  const AZUL = 'FF0070C4', NOCHE = 'FF10213F', CLARO = 'FFEAF4FC', LINEA = 'FFD5DCEC', GRIS = 'FF5B6784', NARANJA = 'FFE07A00', ROJO = 'FFB42318', BLANCO = 'FFFFFFFF';
  const F = 'Calibri', x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Excel guarda fecha y hora como número de días; así no cambia con la zona horaria.
  const serie = ts => { const d = new Date(ts); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) / 864e5 + 25569; };
  const dia = f => { const [a, m, d] = f.split('-').map(Number); return Date.UTC(a, m - 1, d) / 864e5 + 25569; };
  const minuto = ts => { const d = new Date(ts); return (d.getHours() * 60 + d.getMinutes()) / 1440; };
  const fondo = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } }), raya = { style: 'thin', color: { argb: LINEA } };
  const guion = u => new Promise((ok, mal) => { if (document.querySelector(`script[src="${u}"]`)) return ok(); const s = document.createElement('script'); s.src = u; s.onload = ok; s.onerror = () => { s.remove(); mal(new Error('no se pudo cargar el generador de Excel')); }; document.head.append(s); });
  async function miniatura(blob) {
    const u = URL.createObjectURL(blob);
    try { const i = new Image(); await new Promise((ok, mal) => { i.onload = ok; i.onerror = mal; i.src = u; }); const e = Math.min(1, 220 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(i.naturalWidth * e); c.height = Math.round(i.naturalHeight * e); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); return { b: c.toDataURL('image/jpeg', .75), w: c.width, h: c.height }; } catch { return null; } finally { URL.revokeObjectURL(u); }
  }
  const poner = (libro, h, m, col, fila, lado, izq = 4) => { const e = lado / Math.max(m.w, m.h); h.addImage(libro.addImage({ base64: m.b, extension: 'jpeg' }), { tl: { col: col - 1 + izq / 100, row: fila - 1 + .07 }, ext: { width: m.w * e, height: m.h * e }, editAs: 'oneCell' }); };
  function encabezado(h, fila, titulos) {
    titulos.forEach((t, i) => { const c = h.getCell(fila, i + 1); c.value = t; c.font = { name: F, size: 11, bold: true, color: { argb: BLANCO } }; c.fill = fondo(NOCHE); c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }; }); h.getRow(fila).height = 32;
  }
  function hoja(libro, nombre, titulo, d, anchos, titulos, color) {
    const h = libro.addWorksheet(nombre, { properties: { tabColor: { argb: color } }, views: [{ state: 'frozen', ySplit: 3, showGridLines: false }], pageSetup: { orientation: 'landscape', paperSize: 1, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: .4, right: .4, top: .5, bottom: .5, header: .2, footer: .25 } }, headerFooter: { oddFooter: '&L' + d.negocio.replace(/&/g, '&&') + '&RPágina &P de &N' } });
    h.pageSetup.printTitlesRow = '3:3'; anchos.forEach((w, i) => { h.getColumn(i + 1).width = w; });
    h.mergeCells(1, 1, 1, titulos.length); const c = h.getCell(1, 1); c.value = titulo; c.font = { name: F, size: 18, bold: true, color: { argb: NOCHE } }; h.getRow(1).height = 30; c.alignment = { vertical: 'middle' };
    const v = h.getCell(2, 1); v.value = { text: '← Volver al inicio', hyperlink: "#'Inicio'!A1" }; v.font = { name: F, size: 10, color: { argb: AZUL }, underline: true };
    encabezado(h, 3, titulos); return h;
  }
  const celda = (h, f, c, valor, o = {}) => { const k = h.getCell(f, c); k.value = valor; k.font = { name: F, size: 11, color: { argb: o.color || NOCHE }, bold: !!o.b, strike: !!o.tacha }; k.alignment = { vertical: 'middle', horizontal: o.a || 'center', wrapText: !!o.w }; k.border = { bottom: raya }; if (o.n) k.numFmt = o.n; if (o.f) k.fill = fondo(o.f); return k; };
  const H = '[h]:mm', FE = 'dd/mm/yyyy', HO = 'hh:mm';

  // d: { negocio, desde, hasta, logo, empleados:[{id,nombre}], filas:[...], registros:[...], foto(id)->Blob, avance(n,total) }
  async function crear(d) {
    await guion('exceljs.min.js'); await guion('jszip.min.js');
    const libro = new ExcelJS.Workbook(); libro.creator = 'H-Tech Soluciones'; libro.title = 'Reporte de asistencia'; libro.created = new Date(); libro.calcProperties = { fullCalcOnLoad: true };
    const I = libro.addWorksheet('Inicio', { properties: { tabColor: { argb: AZUL } }, views: [{ showGridLines: false }], pageSetup: { orientation: 'landscape', paperSize: 1, fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true, margins: { left: .3, right: .3, top: .35, bottom: .35, header: .1, footer: .1 } } });
    const nF = d.filas.length, ult = 3 + nF;

    /* ---- Horas por día ---- */
    const D = hoja(libro, 'Horas por día', 'Horas por día', d, [24, 13, 13, 11, 11, 11, 11, 11, 11, 11, 11, 34], ['Empleado', 'Semana del', 'Fecha', 'Entrada', 'Salida a comer', 'Regreso', 'Salida', 'Horas trabajadas', 'Horas normales', 'Horas extra', 'Retardo (min)', 'Notas'], AZUL);
    d.filas.forEach((f, i) => {
      const r = 4 + i, z = i % 2 ? 'FFF7FAFE' : undefined, t = f.ms == null ? '' : f.ms / 864e5, nor = f.ms == null ? '' : f.normal / 864e5, ex = f.ms == null ? '' : f.extra / 864e5, hr = y => y ? serie(y) : null;
      celda(D, r, 1, f.nombre, { a: 'left', b: 1, f: z }); celda(D, r, 2, dia(f.semana), { n: FE, f: z }); celda(D, r, 3, dia(f.dia), { n: FE, f: z });
      [f.entrada, f.comida, f.regreso, f.salida].forEach((y, k) => celda(D, r, 4 + k, hr(y), { n: HO, f: z }));
      celda(D, r, 8, { formula: `IF(OR(D${r}="",G${r}=""),"",IF(AND(E${r}<>"",F${r}<>""),G${r}-D${r}-(F${r}-E${r}),IF(E${r}<>"",E${r}-D${r},G${r}-D${r})))`, result: t }, { n: H, b: 1, f: z });
      const antes = i ? `SUMIFS(I$3:I${r - 1},A$3:A${r - 1},A${r},B$3:B${r - 1},B${r})` : '0';
      celda(D, r, 9, { formula: `IF(H${r}="","",MIN(H${r},${f.jornada}/24,MAX(0,${f.maximo}/24-${+(f.previas / 864e5).toFixed(8)}-${antes})))`, result: nor }, { n: H, f: z });
      celda(D, r, 10, { formula: `IF(H${r}="","",ROUND(H${r}-I${r},8))`, result: ex }, { n: H, f: z, color: f.extra ? NARANJA : GRIS, b: f.extra });
      celda(D, r, 11, f.retardo || 0, { n: '0;;"–"', f: z, color: f.retardo ? ROJO : GRIS, b: f.retardo }); celda(D, r, 12, f.avisos.join('. '), { a: 'left', w: 1, f: z, color: ROJO }); D.getRow(r).height = f.avisos.join('. ').length > 36 ? 34 : 22;
    });
    if (nF) D.autoFilter = { from: { row: 3, column: 1 }, to: { row: ult, column: 12 } };

    /* ---- Por semana ---- */
    const sem = [...new Map(d.filas.map(f => [f.nombre + '|' + f.semana, f])).values()];
    const W = hoja(libro, 'Por semana', 'Horas extra por semana', d, [26, 15, 15, 14, 14, 16, 16, 16], ['Empleado', 'Semana del', 'Horas trabajadas', 'Horas normales', 'Horas extra', 'Máximo normal', 'Extra al doble', 'Extra al triple'], NARANJA);
    const R = (c) => `'Horas por día'!$${c}$4:$${c}$${Math.max(4, ult)}`, suma = (k, g) => d.filas.filter(g).reduce((a, f) => a + (f[k] || 0), 0);
    sem.forEach((f, i) => {
      const r = 4 + i, z = i % 2 ? 'FFF7FAFE' : undefined, g = y => y.nombre === f.nombre && y.semana === f.semana, ms = suma('ms', g), n = suma('normal', g), e = suma('extra', g), q = c => `SUMIFS(${R(c)},${R('A')},A${r},${R('B')},B${r})`;
      celda(W, r, 1, f.nombre, { a: 'left', b: 1, f: z }); celda(W, r, 2, dia(f.semana), { n: FE, f: z });
      celda(W, r, 3, { formula: q('H'), result: ms / 864e5 }, { n: H, b: 1, f: z }); celda(W, r, 4, { formula: q('I'), result: n / 864e5 }, { n: H, f: z }); celda(W, r, 5, { formula: q('J'), result: e / 864e5 }, { n: H, f: z, color: e ? NARANJA : GRIS, b: e });
      celda(W, r, 6, f.maximo / 24, { n: H, f: z, color: GRIS }); celda(W, r, 7, { formula: `MIN(E${r},${f.topeDoble}/24)`, result: Math.min(e / 864e5, f.topeDoble / 24) }, { n: H, f: z }); celda(W, r, 8, { formula: `MAX(0,E${r}-${f.topeDoble}/24)`, result: Math.max(0, e / 864e5 - f.topeDoble / 24) }, { n: H, f: z }); W.getRow(r).height = 22;
    });
    const nota = W.getCell(5 + sem.length, 1); W.mergeCells(5 + sem.length, 1, 5 + sem.length, 8); nota.value = `Es hora extra lo que pasa de ${d.jornada} horas al día o del máximo semanal de ley (48 h en 2026, 46 h en 2027, 44 h en 2028, 42 h en 2029 y 40 h en 2030). La semana va de lunes a domingo. Si el periodo corta una semana, aquí solo se ven los días incluidos. Revisa el cálculo con tu contador antes de pagar.`; nota.font = { name: F, size: 10, italic: true, color: { argb: GRIS } }; nota.alignment = { wrapText: true, vertical: 'top' }; W.getRow(5 + sem.length).height = 46;

    /* ---- Registros con foto ---- */
    const G = hoja(libro, 'Registros y fotos', 'Registros y fotos', d, [13, 10, 24, 20, 13, 30, 12, 42, 11], ['Fecha', 'Hora', 'Empleado', 'Registro', 'Foto', 'Ubicación', 'Mapa', 'Notas', 'Estado'], 'FF0B7A55');
    const ultima = {}, conFoto = d.registros.filter(r => r.foto).length; let hechas = 0;
    for (let i = 0; i < d.registros.length; i++) {
      const q = d.registros[i], r = 4 + i, o = { tacha: q.anulado, color: q.anulado ? GRIS : NOCHE }; G.getRow(r).height = 58;
      celda(G, r, 1, Math.floor(serie(q.ts)), { ...o, n: FE }); celda(G, r, 2, minuto(q.ts), { ...o, n: HO, b: 1 }); celda(G, r, 3, q.nombre, { ...o, a: 'left', b: 1 }); celda(G, r, 4, q.tipo, o); celda(G, r, 5, q.foto ? null : 'Sin foto', { color: GRIS });
      celda(G, r, 6, q.ubicacion, { a: 'left', w: 1, color: q.malUbicacion ? ROJO : NOCHE }); celda(G, r, 7, q.mapa ? { text: 'Ver mapa', hyperlink: q.mapa } : null, { color: AZUL }); celda(G, r, 8, q.notas, { a: 'left', w: 1, color: GRIS }); celda(G, r, 9, q.anulado ? 'Anulado' : 'Válido', { color: q.anulado ? ROJO : 'FF0B6B4B', b: 1 });
      if (q.foto) { const b = await d.foto(q.id), m = b && await miniatura(b); if (m) { poner(libro, G, m, 5, r, 70, 12); if (!q.anulado) ultima[q.emp] = m; } else G.getCell(r, 5).value = 'Sin foto'; if (++hechas % 5 === 0) { d.avance(hechas, conFoto); await new Promise(y => setTimeout(y)); } }
    }
    if (d.registros.length) G.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + d.registros.length, column: 9 } };

    /* ---- Inicio: tablero ---- */
    [2, 9, 25, 13, 15, 15, 15, 13, 15, 13, 2].forEach((w, i) => { I.getColumn(i + 1).width = w; });
    for (let r = 1; r <= 4; r++) { I.getRow(r).height = [10, 34, 24, 12][r - 1]; for (let c = 1; c <= 11; c++) I.getCell(r, c).fill = fondo(NOCHE); }
    if (d.logo) I.addImage(libro.addImage({ base64: d.logo, extension: 'png' }), { tl: { col: 1.05, row: .55 }, ext: { width: 84, height: 84 }, editAs: 'oneCell' });
    I.mergeCells('D2:G2'); I.mergeCells('D3:G3'); I.mergeCells('H2:J2'); I.mergeCells('H3:J3');
    const t = (c, val, s, col, b, a) => { const k = I.getCell(c); k.value = val; k.font = { name: F, size: s, bold: b, color: { argb: col } }; k.alignment = { vertical: 'middle', horizontal: a || 'left' }; };
    t('D2', 'Reporte de asistencia', 24, BLANCO, true); t('D3', d.negocio, 15, 'FFB9D9F2', true); t('H2', 'Periodo', 11, 'FFB9D9F2', false, 'right'); const fm = f => f.split('-').reverse().join('/'); t('H3', `${fm(d.desde)} al ${fm(d.hasta)}`, 14, BLANCO, true, 'right');
    I.getRow(5).height = 14;
    const n = d.empleados.length, t0 = 12, tf = t0 + n, rg = c => `${c}${t0}:${c}${Math.max(t0, tf - 1)}`, tot = k => d.filas.reduce((a, f) => a + (f[k] || 0), 0), rev = d.filas.filter(f => f.avisos.length).length, ret = d.filas.filter(f => f.retardo).length;
    const tarjetas = [['B', 'C', 'Horas trabajadas', { formula: `SUM(${rg('E')})`, result: tot('ms') / 864e5 }, H, AZUL], ['D', 'E', 'Horas extra', { formula: `SUM(${rg('G')})`, result: tot('extra') / 864e5 }, H, NARANJA], ['F', 'F', 'Retardos', { formula: `SUM(${rg('H')})`, result: ret }, '0', ROJO], ['G', 'H', 'Días trabajados', { formula: `SUM(${rg('D')})`, result: nF }, '0', 'FF0B7A55'], ['I', 'J', 'Por revisar', { formula: `SUM(${rg('J')})`, result: rev }, '0', GRIS]];
    I.getRow(6).height = 22; I.getRow(7).height = 42; I.getRow(8).height = 8; I.getRow(9).height = 8;
    tarjetas.forEach(([a, b, nom, val, nf, col]) => { if (a !== b) { I.mergeCells(`${a}6:${b}6`); I.mergeCells(`${a}7:${b}7`); } const c1 = I.getCell(a + '6'), c2 = I.getCell(a + '7'); for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) for (const r of [6, 7]) { const k = I.getCell(String.fromCharCode(c) + r); k.fill = fondo(CLARO); k.border = { ...(r === 6 ? { top: { style: 'thick', color: { argb: col } } } : {}), left: c === a.charCodeAt(0) ? { style: 'medium', color: { argb: BLANCO } } : undefined, right: c === b.charCodeAt(0) ? { style: 'medium', color: { argb: BLANCO } } : undefined }; } c1.value = nom; c1.font = { name: F, size: 11, color: { argb: GRIS } }; c1.alignment = { horizontal: 'center', vertical: 'middle' }; c2.value = val; c2.numFmt = nf; c2.font = { name: F, size: 26, bold: true, color: { argb: col } }; c2.alignment = { horizontal: 'center', vertical: 'middle' }; });
    I.getRow(10).height = 24; I.mergeCells('B10:E10'); t('B10', 'Resumen por empleado', 15, NOCHE, true);
    [["F10:G10", 'F10', 'Ver horas por día', "#'Horas por día'!A1"], [null, 'H10', 'Ver semanas', "#'Por semana'!A1"], ['I10:J10', 'I10', 'Ver registros y fotos', "#'Registros y fotos'!A1"]].forEach(([m, c, tx, u]) => { if (m) I.mergeCells(m); const k = I.getCell(c); k.value = { text: tx, hyperlink: u }; k.font = { name: F, size: 11, underline: true, color: { argb: AZUL } }; k.alignment = { horizontal: 'center', vertical: 'middle' }; });
    ['Foto', 'Empleado', 'Días trabajados', 'Horas trabajadas', 'Horas normales', 'Horas extra', 'Retardos', 'Minutos de retardo', 'Por revisar'].forEach((tx, i) => { const k = I.getCell(11, i + 2); k.value = tx; k.font = { name: F, size: 11, bold: true, color: { argb: BLANCO } }; k.fill = fondo(AZUL); k.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; }); I.getRow(11).height = 32;
    d.empleados.forEach((e, i) => {
      const r = t0 + i, g = f => f.nombre === e.nombre, q = c => `SUMIFS(${R(c)},${R('A')},C${r})`, mios = d.filas.filter(g); I.getRow(r).height = 46; celda(I, r, 2, null); if (ultima[e.id]) poner(libro, I, ultima[e.id], 2, r, 54, 14);
      celda(I, r, 3, e.nombre, { a: 'left', b: 1 }); celda(I, r, 4, { formula: `COUNTIFS(${R('A')},C${r})`, result: mios.length }); celda(I, r, 5, { formula: q('H'), result: suma('ms', g) / 864e5 }, { n: H, b: 1 }); celda(I, r, 6, { formula: q('I'), result: suma('normal', g) / 864e5 }, { n: H }); celda(I, r, 7, { formula: q('J'), result: suma('extra', g) / 864e5 }, { n: H, b: 1, color: NARANJA });
      celda(I, r, 8, { formula: `COUNTIFS(${R('A')},C${r},${R('K')},">0")`, result: mios.filter(f => f.retardo).length }, { b: 1, color: ROJO }); celda(I, r, 9, { formula: q('K'), result: suma('retardo', g) }); celda(I, r, 10, { formula: `COUNTIFS(${R('A')},C${r},${R('L')},"?*")`, result: mios.filter(f => f.avisos.length).length }, { color: GRIS });
    });
    const g0 = tf + 1; I.getRow(tf).height = 12; I.getRow(g0).height = 24; I.mergeCells(`B${g0}:F${g0}`); t('B' + g0, 'Horas por empleado', 15, NOCHE, true); I.mergeCells(`G${g0}:J${g0}`); t('G' + g0, 'Retardos por empleado', 15, NOCHE, true);
    const alto = Math.max(11, Math.ceil(n * 1.7) + 4), g1 = g0 + alto + 1; for (let r = g0 + 1; r <= g1; r++) I.getRow(r).height = 18;
    I.mergeCells(`B${g1 + 1}:J${g1 + 1}`); const pie = I.getCell('B' + (g1 + 1)); pie.value = `Generado el ${new Date().toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' })} con el checador de H-Tech Soluciones`; pie.font = { name: F, size: 10, color: { argb: GRIS } }; pie.alignment = { horizontal: 'center', vertical: 'middle' }; I.getRow(g1 + 1).height = 22; I.pageSetup.printArea = `A1:K${g1 + 1}`;
    const datos = await libro.xlsx.writeBuffer(); if (!n) return new Blob([datos], { type: TIPO });
    return graficas(datos, d, { t0, fin: tf - 1, g0, g1, suma });
  }
  const TIPO = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  /* ---- Gráficas nativas: ExcelJS no las hace, se agregan al archivo ya armado ---- */
  async function graficas(datos, d, p) {
    const z = await JSZip.loadAsync(datos), rel = 'xl/worksheets/_rels/sheet1.xml.rels'; const dib = (await z.file(rel).async('string')).match(/drawings\/(drawing\d+\.xml)/)[1], ruta = 'xl/drawings/' + dib, rr = 'xl/drawings/_rels/' + dib + '.rels';
    const nom = d.empleados.map(e => e.nombre), val = k => d.empleados.map(e => p.suma(k, f => f.nombre === e.nombre) / 864e5), ret = d.empleados.map(e => d.filas.filter(f => f.nombre === e.nombre && f.retardo).length);
    const cat = `<c:cat><c:strRef><c:f>Inicio!$C$${p.t0}:$C$${p.fin}</c:f><c:strCache><c:ptCount val="${nom.length}"/>${nom.map((s, i) => `<c:pt idx="${i}"><c:v>${x(s)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat>`;
    const txt = (s, c, b = 0) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${s}" b="${b}"><a:solidFill><a:srgbClr val="${c}"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:pPr><a:endParaRPr lang="es-MX"/></a:p></c:txPr>`;
    const ser = (i, n, col, color, v, fmt, min = 0) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Inicio!$${col}$11</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${n}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/><c:dLbls>${v.map((q, k) => q <= min ? `<c:dLbl><c:idx val="${k}"/><c:delete val="1"/></c:dLbl>` : '').join('')}<c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${txt(1100, 'FFFFFF', 1)}<c:dLblPos val="${fmt.includes('h') ? 'ctr' : 'inEnd'}"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>${cat}<c:val><c:numRef><c:f>Inicio!$${col}$${p.t0}:$${col}$${p.fin}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${v.length}"/>${v.map((q, k) => `<c:pt idx="${k}"><c:v>${q}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val></c:ser>`;
    const graf = (series, apil, fmt, paso, ley) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/><c:barChart><c:barDir val="bar"/><c:grouping val="${apil ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${series}<c:gapWidth val="55"/>${apil ? '<c:overlap val="100"/>' : ''}<c:axId val="111"/><c:axId val="112"/></c:barChart><c:catAx><c:axId val="111"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln><a:solidFill><a:srgbClr val="B8C4DC"/></a:solidFill></a:ln></c:spPr>${txt(1100, '10213F')}<c:crossAx val="112"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="112"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E3E9F4"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${fmt}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txt(1000, '5B6784')}<c:crossAx val="111"/><c:crosses val="max"/><c:crossBetween val="between"/><c:majorUnit val="${paso}"/></c:valAx><c:spPr><a:noFill/></c:spPr></c:plotArea>${ley ? `<c:legend><c:legendPos val="t"/><c:overlay val="0"/>${txt(1100, '10213F')}</c:legend>` : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="D5DCEC"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
    const nn = val('normal'), ee = val('extra'), maxH = Math.max(1, ...nn.map((q, i) => (q + ee[i]) * 24)), paso = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(s => maxH / s <= 6) || 1000, maxR = Math.max(1, ...ret), pr = [1, 2, 5, 10, 20, 50].find(s => maxR / s <= 6) || 100;
    // Los ceros no llevan etiqueta.
    z.file('xl/charts/chart1.xml', graf(ser(0, 'Horas normales', 'F', '0070C4', nn, '[&gt;0][h]:mm;;') + ser(1, 'Horas extra', 'G', 'C76A00', ee, '[&gt;0][h]:mm;;', maxH / 24 * .1), true, '[h]', paso / 24, true)); z.file('xl/charts/chart2.xml', graf(ser(0, 'Retardos', 'H', 'B42318', ret, '[&gt;0]0;;'), false, '0', pr, false));
    const marco = (i, c0, c1, n) => `<xdr:twoCellAnchor><xdr:from><xdr:col>${c0}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${p.g0}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c1}</xdr:col><xdr:colOff>${i === 1 ? 930000 : 0}</xdr:colOff><xdr:row>${p.g1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${9000 + i}" name="${n}" descr="${n}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdG${i}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
    z.file(ruta, (await z.file(ruta).async('string')).replace('</xdr:wsDr>', marco(1, 1, 5, 'Horas por empleado') + marco(2, 6, 10, 'Retardos por empleado') + '</xdr:wsDr>'));
    z.file(rr, (await z.file(rr).async('string')).replace('</Relationships>', [1, 2].map(i => `<Relationship Id="rIdG${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${i}.xml"/>`).join('') + '</Relationships>'));
    const ct = '[Content_Types].xml'; z.file(ct, (await z.file(ct).async('string')).replace('</Types>', [1, 2].map(i => `<Override PartName="/xl/charts/chart${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('') + '</Types>'));
    // Los enlaces entre hojas se escriben como ubicación interna, no como dirección externa.
    for (const f of Object.keys(z.files).filter(f => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))) {
      const rl = f.replace('worksheets/', 'worksheets/_rels/') + '.rels'; if (!z.file(rl)) continue; let a = await z.file(rl).async('string'), h = await z.file(f).async('string');
      for (const m of a.match(/<Relationship [^>]*Target="#[^>]*>/g) || []) { const id = m.match(/Id="([^"]+)"/)[1], de = m.match(/Target="#([^"]+)"/)[1]; a = a.replace(m, ''); h = h.replace(new RegExp(`(<hyperlink [^>]*)r:id="${id}"( location="[^"]*")?`), `$1location="${de}"`); }
      z.file(rl, a); z.file(f, h);
    }
    return z.generateAsync({ type: 'blob', mimeType: TIPO, compression: 'DEFLATE' });
  }
  return { crear };
})();
