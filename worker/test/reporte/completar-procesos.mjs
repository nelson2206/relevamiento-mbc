// Prueba real en el navegador de «Completar procesos» (pestaña Entrevistas): busca procesos por texto, marca varios, guarda, comprueba el reporte
// (Completado con MBC como realizador, sin tocar las cifras por usuario) y luego desmarca uno.
// Requiere el ambiente levantado y la campaña cargada (LEEME.md). Modifica la base LOCAL: al terminar corre cargar-local.mjs para restaurarla.
//   node completar-procesos.mjs
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import ExcelJS from 'exceljs';

const aqui = dirname(fileURLToPath(import.meta.url));
const CONSOLA = process.env.CONSOLA || 'http://localhost:8080/admin.html', API = process.env.API || 'http://127.0.0.1:8787';
const vars = readFileSync(join(aqui, '..', '..', '.dev.vars'), 'utf8').split('\n');
const leer = k => vars.find(l => l.startsWith(k + '=')).split('=').slice(1).join('=').replace(/["\r ]/g, '');
const codigo = leer('ADMIN_CODE'), origen = leer('ALLOWED_ORIGINS').split(',')[0];
const navegador = [process.env.NAVEGADOR, 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(x => x && existsSync(x));
if (!navegador) { console.error('No encontré Chrome: indica la ruta con NAVEGADOR'); process.exit(1); }

let fallos = 0;
const chk = (nombre, ok, detalle = '') => { if (!ok) fallos++; console.log(`${ok ? '  ✔' : '  ✖'} ${nombre}${ok ? '' : '  → ' + detalle}`); };
const datos = async () => (await (await fetch(`${API}/a/embudo/reporte-gerencias?campana_id=demo-reporte-gerencias`, { headers: { origin: origen, 'x-admin-code': codigo } })).json());
const cuenta = (j, e) => j.procesos.filter(p => p.estado === e).length;

const antes = await datos();
// Dos sin iniciar y uno en curso, distintos entre sí (códigos únicos).
const unico = p => antes.procesos.filter(x => x.codigo === p.codigo).length === 1;
const sinIniciar = antes.procesos.filter(p => p.estado === 'Sin iniciar' && p.fuente === 'inventario' && !p.por_mbc && unico(p)).slice(-2), enCurso = antes.procesos.filter(p => p.estado === 'En curso' && unico(p)).slice(-1);
const elegidos = [...sinIniciar, ...enCurso];
chk('hay 3 procesos pendientes para probar', elegidos.length === 3, elegidos.length);

const b = await chromium.launch({ executablePath: navegador, headless: true, args: ['--no-sandbox'] });
try {
  const p = await (await b.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 1000 } })).newPage();
  const errores = []; p.on('console', m => { if (m.type() === 'error') errores.push(m.text()); }); p.on('pageerror', e => errores.push('pageerror: ' + e.message));
  await p.goto(CONSOLA); await p.fill('#inCodigo', codigo); await p.click('#btnEntrar');
  await p.waitForSelector('button[data-abrir]', { timeout: 20000 });
  await p.locator('tr', { hasText: 'Demo reporte por gerencia' }).locator('button[data-abrir]').click();
  await p.waitForSelector('button.tab[data-tab="entrevistas"]', { state: 'visible', timeout: 20000 });
  await p.click('button.tab[data-tab="entrevistas"]'); await p.waitForSelector('#enCompletar');

  // 1) Abrir, buscar y marcar varios (la selección se conserva entre búsquedas)
  await p.click('#enCompletar'); await p.waitForSelector('#cpTexto');
  chk('la ventana abre con buscador y lista', await p.locator('#cpLista label').count() > 0);
  chk('un texto sin coincidencias avisa', await (async () => { await p.fill('#cpTexto', 'zzzz-no-existe'); return /No hay procesos con ese texto/.test(await p.locator('#cpLista').innerText()); })());
  for (const x of elegidos) {
    await p.fill('#cpTexto', x.codigo);
    await p.waitForFunction(c => document.querySelectorAll('#cpLista input[type=checkbox]').length >= 1 && /./.test(document.querySelector('#cpLista').innerText) && document.querySelector('#cpLista').innerText.includes(c), x.codigo);
    await p.locator('#cpLista input[type=checkbox]').first().check();
  }
  chk('el botón Guardar cuenta los 3 cambios', /Guardar 3 cambio/.test(await p.locator('#cpGuardar').innerText()), await p.locator('#cpGuardar').innerText());
  await p.click('#cpGuardar');
  await p.waitForFunction(() => /Listo: 3 marcados/.test(document.querySelector('#enCompMsg').textContent), null, { timeout: 20000 });
  chk('el mensaje confirma 3 marcados como completados por MBC', true);

  // 2) Efecto en el reporte (datos) y en el Excel
  const despues = await datos();
  chk('Completado sube en 3, pendientes bajan en 3 y por_mbc sube en 3', cuenta(despues, 'Completado') === cuenta(antes, 'Completado') + 3 && cuenta(despues, 'Sin iniciar') === cuenta(antes, 'Sin iniciar') - 2 && cuenta(despues, 'En curso') === cuenta(antes, 'En curso') - 1 && despues.procesos.filter(x => x.por_mbc).length === antes.procesos.filter(x => x.por_mbc).length + 3);
  chk('las cifras por usuario no cambian (usuarios completados, iniciados y pendientes)', JSON.stringify(despues.usuarios) === JSON.stringify(antes.usuarios));
  chk('los procesos marcados no se validan (validado sigue igual)', elegidos.every(e => despues.procesos.find(x => x.id === e.id).validado === e.validado));
  await p.click('button.tab[data-tab="matriz"]'); await p.waitForSelector('#mReporteGer');
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('#mReporteGer')]);
  mkdirSync(join(aqui, 'salida'), { recursive: true }); const destino = join(aqui, 'salida', 'Reporte_completar.xlsx'); await d.saveAs(destino);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(destino);
  const hojaDe = e => wb.worksheets.find(w => { let ok = false; w.eachRow(r => { if (r.getCell(3).value === e.proceso) ok = true; }); return ok; });
  const celdaMbc = e => { const w = hojaDe(e); let v = null; if (w) w.eachRow(r => { if (r.getCell(3).value === e.proceso && r.getCell(4).value === e.subproceso) v = [r.getCell(5).value, r.getCell(6).value]; }); return v; };
  const filas = elegidos.map(celdaMbc);
  chk('en el Excel, los 3 figuran como Completado con «MBC» como realizador', filas.every(f => f && f[0] === 'Completado' && /^MBC/.test(String(f[1]))), JSON.stringify(filas));

  // 3) Desmarcar uno
  await p.click('button.tab[data-tab="entrevistas"]'); await p.click('#enCompletar'); await p.waitForSelector('#cpTexto');
  await p.fill('#cpTexto', elegidos[0].codigo);
  await p.waitForFunction(c => document.querySelector('#cpLista').innerText.includes(c), elegidos[0].codigo);
  chk('al reabrir, el proceso marcado aparece con la casilla activa', await p.locator('#cpLista input[type=checkbox]').first().isChecked());
  await p.locator('#cpLista input[type=checkbox]').first().uncheck();
  await p.click('#cpGuardar');
  await p.waitForFunction(() => /desmarcados/.test(document.querySelector('#enCompMsg').textContent), null, { timeout: 20000 });
  const fin = await datos();
  chk('desmarcar devuelve el proceso a pendiente', cuenta(fin, 'Completado') === cuenta(antes, 'Completado') + 2 && !fin.procesos.find(x => x.id === elegidos[0].id).por_mbc);
  chk('sin errores en la consola del navegador', errores.length === 0, errores.join(' | '));
} finally { await b.close(); }
console.log(fallos ? `\n✖ ${fallos} con fallo` : '\n✔ prueba de «Completar procesos» correcta (corre cargar-local.mjs para restaurar la campaña de prueba)');
process.exit(fallos ? 1 : 0);
