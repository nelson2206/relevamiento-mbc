// Recorre la pestaña «Reasignación» con la campaña demo y genera docs/mockup-reasignacion.html (un solo archivo, con capturas reales de la pantalla).
// Requiere el ambiente levantado (LEEME.md) y la campaña cargada. Modifica la base local: al terminar vuelve a cargarla.   node capturas.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { CASOS, CAMPANA, GCOM } from './semilla.mjs';

const aqui = dirname(fileURLToPath(import.meta.url)), worker = join(aqui, '..', '..');
const { chromium } = createRequire(join(aqui, '..', 'reporte', 'x.js'))('playwright-core');   // se instala con `npm install` en test/reporte
const CONSOLA = process.env.CONSOLA || 'http://localhost:8080/admin.html', API = process.env.API || 'http://127.0.0.1:8787';
const codigo = readFileSync(join(worker, '.dev.vars'), 'utf8').split('\n').find(l => l.startsWith('ADMIN_CODE')).split('=').slice(1).join('=').replace(/["\r ]/g, '');
const navegador = [process.env.NAVEGADOR, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(x => x && existsSync(x));
if (!navegador) { console.error('No encontré Chrome ni Edge: indica la ruta con NAVEGADOR'); process.exit(1); }
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const b = await chromium.launch({ executablePath: navegador, headless: true, args: ['--no-sandbox'] });
const fotos = [];
try {
  const p = await (await b.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  const foto = async (clave, titulo, mirar, objetivo) => { const png = await (objetivo || p.locator('#tReasignacion')).screenshot(); fotos.push({ clave, titulo, mirar, b64: png.toString('base64') }); };
  await p.goto(CONSOLA); await p.fill('#inCodigo', codigo); await p.click('#btnEntrar');
  await p.waitForSelector('button[data-abrir]', { timeout: 20000 });
  await p.locator('tr', { hasText: 'Demo reasignación' }).locator('button[data-abrir]').click();
  await p.waitForSelector('button.tab[data-tab="reasignacion"]', { state: 'visible', timeout: 20000 }); await p.click('button.tab[data-tab="reasignacion"]');
  await p.waitForSelector('#raCuerpo h3', { timeout: 20000 });
  await foto('previa', '1 · Vista previa antes de aplicar', 'Lista de migraciones con de dónde vienen, a dónde van, quién completó y quiénes respondieron desde otras gerencias (solo información). Abajo, los stoppers detectados y el impacto por gerencia; los totales deben cuadrar.');
  await p.click('#raAplicar'); await p.click('dialog [data-r="si"]'); await p.waitForFunction(() => /Se reasignaron/.test(document.querySelector('#raMsg').textContent), null, { timeout: 20000 }); await p.waitForTimeout(800);
  await foto('aplicado', '2 · Después de aplicar', 'Aviso con los procesos reasignados y los stoppers abiertos (solo dentro de la herramienta, solo para MBC). El contador de stoppers abiertos queda junto al título y en la pestaña.');
  await p.click('#raBandeja'); await p.waitForSelector('#raCuerpo h3:has-text("Bandeja")'); await p.waitForTimeout(500);
  await foto('bandeja', '3 · Bandeja de stoppers', 'Cada caso con su ubicación actual, quién completó o respondió (con gerencia y sección), tipo, fecha de detección y destino sugerido. Se resuelve por caso o en bloque: aceptar el sugerido, elegir otro destino o mantener; sin marcar queda abierto.');
  await p.locator('.raSt').first().check(); await p.click('[data-a="stOtro"]'); await p.waitForSelector('dialog #raG'); await p.fill('dialog [name="motivo"]', 'Lo lidera la gerencia elegida');
  await foto('resolver', '4 · Resolver un stopper eligiendo otra gerencia y sección', 'El selector pide primero la gerencia y luego la sección (que depende de la gerencia). El motivo es obligatorio y queda en la bitácora con usuario, fecha y hora.', p.locator('dialog[open]'));
  await p.click('dialog [data-r="no"]');
  await p.click('#raMover'); await p.waitForSelector('#raBuscar'); await p.fill('#raBuscar', 'Registro de marcas'); await p.locator('.raPr').first().check(); await p.click('[data-a="moverA"]');
  await p.waitForSelector('dialog #raG'); await p.selectOption('dialog #raG', GCOM); await p.waitForFunction(() => /cambian de lugar/.test(document.querySelector('dialog #raImp').textContent), null, { timeout: 10000 }); await p.fill('dialog [name="motivo"]', 'Pedido del cliente');
  await foto('mover', '5 · Mover procesos a mano, con impacto antes de confirmar', 'Antes de confirmar se ve el efecto por gerencia (completados, pendientes y % de avance antes y después). El proceso movido queda «fijado» hasta que se libere.', p.locator('dialog[open]'));
  await p.click('dialog [data-r="si"]'); await p.waitForFunction(() => /Se movieron 1 proceso/.test(document.querySelector('#raMsg').textContent), null, { timeout: 20000 });
  await p.click('#raGer'); await p.waitForSelector('[data-a="renGer"]'); await p.waitForTimeout(400);
  await foto('gerencias', '6 · Gerencias y secciones: renombrar', 'Un solo cambio, un solo lugar: el nombre nuevo se propaga a procesos, personas, alcances, bitácora y reporte sin tocar cifras. El nombre de la hoja de Excel es un campo propio (hasta 31 caracteres).');
  await p.click('#raBit'); await p.waitForSelector('#raBitTabla table'); await p.waitForTimeout(400);
  await foto('bitacora', '7 · Bitácora de migraciones', 'Cada movimiento (automático, stopper resuelto, manual, deshacer o cambio de nombre) con origen, destino, quién respondió, motivo, usuario y hora de Lima. Se filtra, se exporta a Excel y cada movimiento se puede deshacer.');
  // Reporte: columnas nuevas de la hoja de Compras, leídas del mismo endpoint que arma el Excel.
  const rep = await (await fetch(`${API}/a/embudo/reporte-gerencias?campana_id=${CAMPANA}`, { headers: { 'x-admin-code': codigo, origin: 'http://localhost:8080' } })).json();
  const filas = rep.procesos.filter(x => x.gerencia === GCOM || x.migrado).sort((a, c) => a.gerencia.localeCompare(c.gerencia, 'es') || a.codigo.localeCompare(c.codigo));
  var excel = '<table><thead><tr><th>Gerencia actual › sección</th><th>Proceso</th><th>Estado</th><th>Gerencia de Origen (Inventario Anterior)</th><th>Completó (usuario o MBC)</th><th>Respondieron desde otras gerencias (información)</th></tr></thead><tbody>' +
    filas.map(x => `<tr${x.migrado || x.stopper_abierto ? ' class="mig"' : ''}><td>${esc(x.gerencia + ' › ' + x.seccion)}</td><td>${esc(x.codigo + ' · ' + x.proceso)}</td><td>${esc(x.estado)}</td><td>${esc(x.stopper_abierto ? 'Stopper abierto (' + x.stopper_abierto + '): pendiente de resolver' : x.migrado ? x.gerencia_origen + ' · ' + x.seccion_origen : x.origen_txt)}</td><td>${esc(x.por_mbc ? 'MBC' : (x.completo_por || []).join(', '))}</td><td>${esc((x.otros_respondieron || []).map(u => u.nombre + ' (' + u.gerencia + ')').join('; '))}</td></tr>`).join('') + '</tbody></table>';
  const casos = '<table><thead><tr><th>Caso</th><th>Proceso (origen)</th><th>Qué pasa</th><th>Regla que demuestra</th></tr></thead><tbody>' + CASOS.map(c => `<tr><td><b>${esc(c.cod)}</b></td><td>${esc(c.nombre)}<br><span class="m">${esc(c.g + ' › ' + c.s)}</span></td><td>${esc(c.esperado.startsWith('migra') ? 'Migra a ' + c.esperado.split(':')[1] : c.esperado.startsWith('stopper') ? 'Stopper ' + c.esperado.split(':')[1] : 'No se mueve')}</td><td>${esc(c.regla)}</td></tr>`).join('') + '</tbody></table>';
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mockup · Reasignación de procesos y gestión de gerencias</title>
<style>body{font:15px/1.5 system-ui,Segoe UI,Arial,sans-serif;color:#0b2545;max-width:1180px;margin:0 auto;padding:24px;background:#f6f9fe}h1{font-size:26px;color:#0b3d91;margin:0 0 4px}h2{font-size:19px;color:#0b3d91;margin:34px 0 6px}p{margin:6px 0}.m{color:#6b7a99;font-size:13px}
figure{margin:10px 0 0;background:#fff;border:1px solid #c9daf2;border-radius:12px;padding:10px}img{max-width:100%;display:block;border-radius:8px}table{border-collapse:collapse;width:100%;background:#fff;font-size:13px}th{background:#2f6edb;color:#fff;text-align:left;padding:6px 8px}td{padding:6px 8px;border-bottom:1px solid #c9daf2;vertical-align:top}tr.mig td:nth-child(4){background:#fdebd3;font-weight:600}
.aviso{background:#fdebd3;border:1px solid #f28c28;border-radius:10px;padding:10px 14px;margin:14px 0}</style></head><body>
<h1>Reasignación automática de procesos y gestión de gerencias</h1>
<p class="m">Mockup para revisión · capturas reales de la herramienta con la campaña ficticia «Demo reasignación» (45 procesos, 5 gerencias, 12 personas; sin datos de ningún cliente) · generado el ${new Date().toISOString().slice(0, 10)}</p>
<div class="aviso"><b>Qué se decide al revisar:</b> (1) ¿las reglas de la tabla de casos son las que quieren? (2) ¿se entiende la vista previa y la bandeja? (3) ¿el reporte muestra lo que necesitan (origen, destino, quién completó, otras gerencias)? Las cifras reales del corte 15/12 [A VALIDAR]: esta demo no las reproduce.</div>
<h2>Los 14 casos de la demo y su resultado</h2><p class="m">Cada fila prueba una regla. «Migra» = cambia de gerencia y sección. Total esperado: 3 migraciones y 7 stoppers.</p>${casos}
${fotos.map(f => `<h2>${esc(f.titulo)}</h2><p>${esc(f.mirar)}</p><figure><img alt="${esc(f.titulo)}" src="data:image/png;base64,${f.b64}"></figure>`).join('')}
<h2>8 · Reporte Excel: columnas nuevas de cada hoja de gerencia (vista de los datos)</h2><p>En el libro van a la derecha (columnas R a T). Los procesos que migraron o tienen stopper abierto se resaltan. Aquí se muestra la gerencia de Compras y todo lo que migró.</p>${excel}
<p class="m">El libro además trae la hoja «Bitácora de migraciones», el contador de stoppers abiertos en el Resumen y pide confirmación al emitir con stoppers abiertos.</p>
</body></html>`;
  const destino = join(worker, '..', 'docs', 'mockup-reasignacion.html'); writeFileSync(destino, html, 'utf8');
  console.log('Mockup generado: docs/mockup-reasignacion.html (' + Math.round(html.length / 1024) + ' KB, ' + fotos.length + ' capturas)');
} finally { await b.close(); }
spawnSync('node', [join(aqui, 'cargar-local.mjs')], { cwd: aqui, stdio: 'inherit', shell: true });
