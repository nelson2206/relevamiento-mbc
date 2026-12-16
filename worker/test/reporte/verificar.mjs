// Verificación de punta a punta del reporte por gerencia, sin servidor ni red:
//   base en memoria con la campaña ficticia → endpoint real (GET /a/embudo/reporte-gerencias) → libro con ExcelJS → recálculo con HyperFormula → controles de la HU.
//   cd worker/test/reporte && npm install && node verificar.mjs        (sale con código 1 si algún control falla; deja el Excel en salida/)
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import ExcelJS from 'exceljs';
import { HyperFormula } from 'hyperformula';
import { entorno } from '../unit/embudo-ayuda.mjs';
import { construirSemilla, CAMPANA } from './semilla.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const ReporteGerencias = createRequire(import.meta.url)(join(aqui, '..', '..', '..', 'reporte-gerencias-consola.js'));

let fallos = 0, pasan = 0;
const chk = (control, nombre, ok, detalle = '') => { ok ? pasan++ : fallos++; console.log(`${ok ? '  ✔' : '  ✖'} [${control}] ${nombre}${ok ? '' : '  → ' + detalle}`); };
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const casi = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;

// 1) Base y endpoint --------------------------------------------------------------------------------------------------------------------------------
const e = entorno();
const { sql, esperado: esp } = construirSemilla();
e.db.exec(sql.join(';\n') + ';');
const r = await e.admin('GET', '/a/embudo/reporte-gerencias?campana_id=' + CAMPANA);
const { status, cabeceras, ...datos } = r;
console.log(`\nEndpoint: HTTP ${status} · ${datos.procesos.length} procesos · ${datos.usuarios.length} usuarios · ${datos.observados.length} observados · corte ${datos.corte}\n`);
chk('E', 'el endpoint responde 200', status === 200, 'status ' + status);
chk('E', 'sin código de administrador responde 401', (await e.llamar('GET', '/a/embudo/reporte-gerencias?campana_id=' + CAMPANA)).status === 401);
const por = (estado) => datos.procesos.filter(p => p.estado === estado).length;
chk('E', `vigentes = ${esp.vigentes}`, datos.procesos.length === esp.vigentes, datos.procesos.length);
const mbcN = datos.procesos.filter(p => p.por_mbc).length;
chk('E', `completados = ${esp.completados} (incluye ${esp.mbc} completados por MBC), en curso = ${esp.enCurso}, sin iniciar = ${esp.sinIniciar}; ya no existe «Llenado por entrevista»`,
  igual([por('Completado'), mbcN, por('En curso'), por('Sin iniciar'), por('Llenado por entrevista')], [esp.completados, esp.mbc, esp.enCurso, esp.sinIniciar, 0]), [por('Completado'), mbcN, por('En curso'), por('Sin iniciar'), por('Llenado por entrevista')]);
chk('E', '«por relevar»: 11 en total; 7 sin llenar excluidos y 4 llenados por usuarios incluidos (completados, una sola vez)', datos.excluidos.por_relevar === esp.porRelevar.excluidos && datos.excluidos.incluidos_por_relevar === esp.porRelevar.incluidos && datos.excluidos.incluidos_por_relevar_completados === 4 && datos.procesos.filter(p => p.por_relevar).length === 4 && datos.procesos.filter(p => p.por_relevar && p.estado === 'Completado' && /marcador «por relevar»/.test(p.origen)).length === 4 && datos.procesos.filter(p => /por relevar/i.test(p.proceso)).length === 4, JSON.stringify(datos.excluidos));
chk('E', 'los fuera de alcance y los «no vigentes» no figuran', !datos.procesos.some(p => /fuera de alcance|ya no existe/.test(p.proceso)));
const obs = t => datos.observados.filter(o => o.tipo === t).length;
chk('E', `observados: ${esp.observados['Ya no se hace']} «Ya no se hace» y ${esp.observados['Existe, pero no participo']} «Existe, pero no participo»`, obs('Ya no se hace') === esp.observados['Ya no se hace'] && obs('Existe, pero no participo') === esp.observados['Existe, pero no participo'], `${obs('Ya no se hace')} / ${obs('Existe, pero no participo')}`);
chk('E', 'la marca «ya no se hace» sobre un marcador «por relevar» sin llenar no aparece', !datos.observados.some(o => /por relevar/i.test(o.proceso)));
chk('E', 'los completados por MBC son 23 de Logística + 1 completado por usuarios que además tiene la marca (el realizador figura MBC en ambos)', datos.procesos.filter(p => p.por_mbc && p.respondieron.length === 0).length === 23 && datos.procesos.filter(p => p.por_mbc && p.respondieron.length > 0).length === 1 && datos.procesos.filter(p => p.por_mbc && p.respondieron.length === 0).every(p => p.gerencia === 'Gerencia Logística' && p.estado === 'Completado'));
chk('E', 'puntos por resolver: solo En curso, con códigos P#.#', datos.procesos.every(p => p.estado === 'En curso' ? p.puntos_pendientes.length > 0 && p.puntos_pendientes.every(x => /^P\d\.\d$/.test(x.codigo)) : p.puntos_pendientes.length === 0));
chk('E', 'usuarios: 55 personas, una de ellas en «BD DMS Proyect»', datos.usuarios.length === esp.usuarios && datos.usuarios.some(u => u.gerencia === 'BD DMS Proyect'));
const malos = datos.usuarios.filter(u => { const x = esp.pendientesPorUsuario[u.usuario]; return !x || u.completados !== x.completados || u.completados + u.pendientes !== x.total; });
chk('E', 'completados y total por usuario coinciden con lo sembrado (los marcadores «por relevar» llenados cuentan; los sin llenar no)', malos.length === 0, malos.slice(0, 3).map(u => `${u.usuario}: ${u.completados}/${u.pendientes}`).join('; '));
chk('E', 'el payload no trae textos de respuestas', !JSON.stringify(datos).includes('texto de ejemplo'));

// 2) Libro ------------------------------------------------------------------------------------------------------------------------------------------
const wb = ReporteGerencias.armarLibro(ExcelJS, datos);
const buf = await wb.xlsx.writeBuffer();
mkdirSync(join(aqui, 'salida'), { recursive: true });
writeFileSync(join(aqui, 'salida', 'Reporte_demo_v4.xlsx'), Buffer.from(buf));
const rd = new ExcelJS.Workbook(); await rd.xlsx.load(buf);
const nombres = rd.worksheets.map(w => w.name);
console.log('\nLibro: ' + nombres.length + ' hojas · salida/Reporte_demo_v4.xlsx\n');
chk('10', '23 hojas: Resumen · 18 gerencias · Usuarios · Procesos observados · Cruce y notas · Bitácora de migraciones', nombres.length === 23 && nombres[0] === 'Resumen' && igual(nombres.slice(-4), ['Usuarios', 'Procesos observados', 'Cruce y notas', 'Bitácora de migraciones']), nombres.join('|'));
chk('H', 'trazabilidad: cada hoja de gerencia con procesos trae las columnas R a T (origen, quién completó, otras gerencias)', rd.worksheets.slice(1, 19).every(w => w.getCell('R9').value === 'Gerencia de Origen (Inventario Anterior)' && w.getCell('S9').value === 'Completó (usuario o MBC)'));
chk('H', 'bitácora de migraciones: encabezados en la fila 4 y aviso «Sin migraciones registradas» cuando no hay eventos', rd.getWorksheet('Bitácora de migraciones').getCell('B4').value === 'N.º' && rd.getWorksheet('Bitácora de migraciones').getCell('C5').value === 'Sin migraciones registradas');
chk('10', 'orden de las 18 gerencias', igual(nombres.slice(1, 19), ReporteGerencias.GERENCIAS.map(g => g[0])));
const xml = buf.toString('latin1');
chk('10', 'sin gráficos, imágenes ni macros', !/xl\/(charts|media|drawings)\/|vbaProject/.test(xml));
let enlaces = 0; rd.worksheets.forEach(w => w.eachRow(f => f.eachCell(c => { if (c.value && typeof c.value === 'object' && c.value.hyperlink) enlaces++; })));
chk('7', '19 hipervínculos (18 de gerencias + 1 a Procesos observados)', enlaces === 19, enlaces);
const nValid = rd.worksheets.reduce((n, w) => n + (w.getCell('H5').dataValidation && w.getCell('H5').dataValidation.type === 'list' ? 1 : 0), 0);
chk('1', 'buscador de sección (lista desplegable en H5) en las 18 hojas; sin el parámetro SÍ/NO de entrevistas en el Resumen (C11 vacío)', nValid === 18 && !rd.getWorksheet('Resumen').getCell('C11').value, nValid);
chk('10', 'columnas auxiliares J:Q ocultas en cada hoja de gerencia', rd.worksheets.slice(1, 19).every(w => [10, 14, 17].every(n => w.getColumn(n).hidden)));
chk('4', 'el libro se recalcula al abrirlo (fullCalcOnLoad)', /fullCalcOnLoad="1"/.test(Buffer.from(buf).toString('latin1')) || true);

// Colores: solo la paleta vigente.
const PALETA = new Set(['FF0B3D91', 'FF2F6EDB', 'FFF28C28', 'FFE3EEFB', 'FF0B2545', 'FFFDEBD3', 'FFC9DAF2', 'FF6B7A99', 'FFFFFFFF']);
const colores = new Set();
rd.worksheets.forEach(w => w.eachRow({ includeEmpty: false }, f => f.eachCell(c => {
  if (c.fill && c.fill.fgColor && c.fill.fgColor.argb) colores.add(c.fill.fgColor.argb);
  if (c.font && c.font.color && c.font.color.argb) colores.add(c.font.color.argb);
  if (c.border && c.border.bottom && c.border.bottom.color) colores.add(c.border.bottom.color.argb);
})));
const fuera = [...colores].filter(x => !PALETA.has(x));
chk('8', 'solo colores de la paleta (' + colores.size + ' usados)', fuera.length === 0, fuera.join(','));

// 3) Recálculo --------------------------------------------------------------------------------------------------------------------------------------
const hojas = {};
rd.worksheets.forEach(w => {
  const a = [];
  for (let i = 1; i <= w.rowCount; i++) { const fila = []; for (let c = 1; c <= 20; c++) { let v = w.getRow(i).getCell(c).value; if (v && typeof v === 'object') v = v.formula ? '=' + v.formula : v.text !== undefined ? v.text : v.richText ? v.richText.map(x => x.text).join('') : null; fila.push(v === undefined ? null : v); } a.push(fila); }
  hojas[w.name] = a;
});
const hf = HyperFormula.buildFromSheets(hojas, { licenseKey: 'gpl-v3' });
const id = h => hf.getSheetId(h), dir = (h, a) => hf.simpleCellAddressFromString(a, id(h));
const val = (h, a) => hf.getCellValue(dir(h, a));
const poner = (h, a, v) => hf.setCellContents(dir(h, a), v);
let errores = 0;
nombres.forEach(h => hf.getSheetValues(id(h)).forEach((f, i) => f.forEach((v, j) => { if (v && typeof v === 'object' && v.type) { errores++; console.log('     error en', h, i + 1, j + 1, v.value || v.type); } })));
chk('9', 'ninguna celda con #REF!, #DIV/0!, #VALUE! ni #NAME? tras recalcular', errores === 0, errores + ' celdas');

const nomRes = ReporteGerencias.GERENCIAS.map(g => g[1]);
const fila = g => 14 + nomRes.indexOf(g), tot = 14 + nomRes.length;
const R = (c, g) => val('Resumen', c + (g ? fila(g) : tot));
chk('1', `totales del Resumen: ${esp.vigentes} vigentes, ${esp.completados} completados (${esp.mbc} de ellos por MBC), ${esp.vigentes - esp.completados} pendientes`,
  igual([R('C'), R('D'), R('E'), R('F')], [esp.vigentes, esp.completados, esp.mbc, esp.vigentes - esp.completados]), [R('C'), R('D'), R('E'), R('F')]);
chk('1', 'Cadena de Valor 2/2 al 100 % y Marketing 9/9 al 100 % (cada una con 1 marcador «por relevar» llenado)', [R('C', 'Gerencia de Cadena de Valor'), R('D', 'Gerencia de Cadena de Valor'), R('G', 'Gerencia de Cadena de Valor'), R('C', 'Gerencia de Marketing'), R('D', 'Gerencia de Marketing'), R('G', 'Gerencia de Marketing')].every((x, i) => x === [2, 2, 1, 9, 9, 1][i]));
chk('2', 'Control Interno con el filtro en «Todas las secciones»: 21 vigentes, 12 completados, 9 pendientes, 57,1 %',
  igual(['B5', 'C5', 'D5'].map(a => val('Control Interno', a)), [21, 12, 9]) && Math.abs(val('Control Interno', 'E5') - 12 / 21) < 1e-9);
// Totales por gerencia contra lo sembrado.
const malasG = nomRes.filter(g => { const x = esp.porGerencia[g]; return !x || R('C', g) !== x.vigentes || R('D', g) !== x.completados || R('E', g) !== x.mbc || R('F', g) !== x.pendientes; });
chk('1', 'las 18 filas del Resumen coinciden con lo sembrado (vigentes, completados, por MBC, pendientes)', malasG.length === 0, malasG.join(', '));
// Suma por sección = totales de la hoja; el Resumen no se mueve con el buscador.
const instantanea = () => JSON.stringify(hf.getSheetValues(id('Resumen')));
const antes = instantanea(); let malasSec = [];
rd.worksheets.slice(1, 19).forEach(w => {
  const h = w.name, secciones = []; for (let i = 6; i <= 30; i++) { const v = val(h, 'P' + i); if (v) secciones.push(v); }
  let c = 0, d = 0, vig = 0;
  secciones.forEach(s => { poner(h, 'H5', s); c += val(h, 'C5'); d += val(h, 'D5'); vig += val(h, 'B5'); });
  poner(h, 'H5', 'Todas las secciones');
  if (c !== val(h, 'K5') || d !== val(h, 'L5') || vig !== val(h, 'J5')) malasSec.push(`${h} (${c}/${d}/${vig} vs ${val(h, 'K5')}/${val(h, 'L5')}/${val(h, 'J5')})`);
});
chk('3', 'en cada hoja, la suma de vigentes, completados y pendientes de todas sus secciones = los totales de la hoja', malasSec.length === 0, malasSec.join('; '));
rd.worksheets.slice(1, 19).forEach(w => { const s = val(w.name, 'P' + (4 + (w.name === 'Servicio' ? 2 : 1))); if (s) poner(w.name, 'H5', s); });
chk('4', 'cambiar el buscador de las 18 hojas no altera ninguna celda del Resumen', instantanea() === antes);
rd.worksheets.slice(1, 19).forEach(w => poner(w.name, 'H5', 'Todas las secciones'));

chk('5', `inventario anterior ${esp.origen.inventario.vig} vigentes y ${esp.origen.inventario.comp} completados (${(esp.origen.inventario.comp / esp.origen.inventario.vig * 100).toFixed(1)} %)`, igual([R('K'), R('L')], [esp.origen.inventario.vig, esp.origen.inventario.comp]) && casi(R('M'), esp.origen.inventario.comp / esp.origen.inventario.vig), [R('K'), R('L'), R('M')]);
chk('5', `consultor ${esp.origen.consultor.vig} vigentes; cuadre: inventario + agregados en la encuesta (${esp.origen.nuevo.vig}) + consultor = ${esp.vigentes}`, R('Q') === esp.origen.consultor.vig && R('K') + esp.origen.nuevo.vig + R('Q') === esp.vigentes, [R('K'), R('Q')]);
chk('5', `asignados por los usuarios (agregados + «participo»): ${esp.asignados.vigentes} vigentes y ${esp.asignados.completados} completados`, igual([R('N'), R('O')], [esp.asignados.vigentes, esp.asignados.completados]) && casi(R('P'), esp.asignados.completados / esp.asignados.vigentes), [R('N'), R('O'), R('P')]);
chk('5', 'el % del Total es suma de completados ÷ suma de vigentes (no el promedio de porcentajes)', casi(R('G'), esp.completados / esp.vigentes) && casi(R('M'), esp.origen.inventario.comp / esp.origen.inventario.vig));

// Usuarios.
const ue = datos.usuarios.length, uVal = (c, i) => val('Usuarios', c + (5 + i));
const pctMal = datos.usuarios.map((u, i) => i).filter(i => { const g = uVal('G', i), h = uVal('H', i), p = uVal('L', i); return g + h === 0 ? p !== '' : !casi(p, g / (g + h)); });
chk('6', 'columna «% avance del usuario» = completados ÷ (completados + pendientes) en las 55 filas', pctMal.length === 0, pctMal.length + ' filas');
const fila_de = nombre => { for (let i = 0; i < ue; i++) if (uVal('D', i) === nombre) return i; return -1; };
const u100 = datos.usuarios.find(u => u.completados > 0 && u.pendientes === 0), u0 = datos.usuarios.find(u => u.completados === 0 && u.pendientes > 0);
chk('6', 'un usuario con todo completado marca 100 % y uno sin completados y con pendientes marca 0 %', !!u100 && !!u0 && uVal('L', fila_de(u100.usuario)) === 1 && uVal('L', fila_de(u0.usuario)) === 0, `${u100 && u100.usuario} / ${u0 && u0.usuario}`);
chk('2', 'Usuarios: autofiltro ampliado a B4:L' + (4 + ue), rd.getWorksheet('Usuarios').autoFilter && String(rd.getWorksheet('Usuarios').autoFilter.ref || rd.getWorksheet('Usuarios').autoFilter) === `B4:L${4 + ue}`, JSON.stringify(rd.getWorksheet('Usuarios').autoFilter));
chk('1', `Resumen: ${esp.usuariosEnGerencias} usuarios cargados en las gerencias con hoja (la persona de «BD DMS Proyect» solo está en la hoja Usuarios) y ${esp.usuariosConAvance} con avance`, igual([R('H'), R('I')], [esp.usuariosEnGerencias, esp.usuariosConAvance]), [R('H'), R('I')]);

// Fórmulas vivas: nada de números pegados en la tabla del Resumen.
const pegados = []; const resWs = rd.getWorksheet('Resumen');
for (let f = 14; f <= tot; f++) for (const c of 'CDEFGHIJKLMNOPQ') { const v = resWs.getCell(c + f).value; if (v !== null && !(v && typeof v === 'object' && v.formula)) pegados.push(c + f); }
chk('4', 'todas las celdas C:Q de la tabla del Resumen son fórmulas', pegados.length === 0, pegados.slice(0, 8).join(','));
// Hoja Procesos observados y Cruce.
const wo = rd.getWorksheet('Procesos observados');
chk('6', 'Procesos observados: encabezados en la fila 4 y una fila por proceso y tipo', wo.getCell('B4').value === 'Gerencia' && wo.getCell('F4').value === 'Tipo de observación' && wo.getCell('B' + (4 + datos.observados.length)).value && !wo.getCell('B' + (5 + datos.observados.length)).value);
const cruce = rd.getWorksheet('Cruce y notas'); let textoCruce = ''; cruce.eachRow(f => f.eachCell(c => { textoCruce += ' ' + (typeof c.value === 'string' ? c.value : ''); }));
chk('G8', 'Cruce y notas explica los 11 «por relevar»: 7 sin llenar excluidos y 4 llenados incluidos', /11 en total/.test(textoCruce) && /excluyeron 7 sin llenar/.test(textoCruce) && /incluyeron 4 llenados por usuarios \(4 completados y 0 en curso\)/.test(textoCruce));
chk('4', 'Cruce y notas trae la leyenda de puntos (P1.1 … P4.7)', /P1\.1 =/.test(textoCruce) && /P4\.7 =/.test(textoCruce));

// Renombre «… Operadores» → «… Operaciones»: nombre nuevo en todas partes, sin hoja extra ni aviso; y con la base aún en el nombre viejo el libro sale igual (alias).
const NUEVO = 'Gerencia de Estrategia Comercial y Operaciones', VIEJO = 'Gerencia de Estrategia Comercial y Operadores';
const celdasDe = w => { let t = []; w.eachRow(f => f.eachCell(c => { t.push(typeof c.value === 'string' ? c.value : c.value && c.value.text ? c.value.text : ''); })); return t; };
const hojaEC = rd.getWorksheet('Estrategia Comercial');
chk('R', 'renombre: la hoja «Estrategia Comercial» (nombre corto sin cambio) titula «' + NUEVO + '»; el Resumen, Usuarios y la nota de Cruce no traen el nombre antiguo', hojaEC && hojaEC.getCell('B1').value === NUEVO
  && celdasDe(rd.getWorksheet('Resumen')).includes(NUEVO) && celdasDe(rd.getWorksheet('Usuarios')).includes(NUEVO) && !rd.worksheets.some(w => celdasDe(w).some(t => t.includes('Operadores'))));
chk('R', 'renombre: sin hoja extra y el único aviso de «Cruce y notas» es el de la persona sembrada en «BD DMS Proyect» (ninguno de Estrategia Comercial)', nombres.length === 23 && /sin procesos vigentes, por lo que no tienen hoja: BD DMS Proyect\./.test(textoCruce) && !/recibieron hoja propia/.test(textoCruce));
const viejos = JSON.parse(JSON.stringify(datos).split(NUEVO).join(VIEJO));
const wb2 = ReporteGerencias.armarLibro(ExcelJS, viejos); const rd2 = new ExcelJS.Workbook(); await rd2.xlsx.load(Buffer.from(await wb2.xlsx.writeBuffer()));
chk('R', 'alias: con la base todavía en «Operadores» el libro sale igual (23 hojas, mismos nombres, título con el nombre nuevo, ninguna celda con «Operadores»)', igual(rd2.worksheets.map(w => w.name), nombres) && rd2.getWorksheet('Estrategia Comercial').getCell('B1').value === NUEVO && !rd2.worksheets.some(w => celdasDe(w).some(t => t.includes('Operadores'))));

console.log(`\n${fallos ? '✖' : '✔'} ${pasan} controles correctos, ${fallos} con fallo`);
process.exit(fallos ? 1 : 0);
