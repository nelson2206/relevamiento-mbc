// Prueba real en el navegador: entra a la consola local, abre la campaña de prueba, pulsa «Reporte por gerencia (Excel)» y revisa lo descargado.
// Requiere el ambiente levantado (ver LEEME.md): servidor del worker en :8787, consola en http://localhost:8080 y la campaña cargada (cargar-local.mjs).
//   node navegador.mjs            (usa Chrome o Edge instalados; otra ruta: NAVEGADOR="C:\ruta\chrome.exe" node navegador.mjs)
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import ExcelJS from 'exceljs';

const aqui = dirname(fileURLToPath(import.meta.url));
const CONSOLA = process.env.CONSOLA || 'http://localhost:8080/admin.html';
const codigo = readFileSync(join(aqui, '..', '..', '.dev.vars'), 'utf8').split('\n').find(l => l.startsWith('ADMIN_CODE')).split('=').slice(1).join('=').replace(/["\r ]/g, '');
const navegador = [process.env.NAVEGADOR, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(x => x && existsSync(x));
if (!navegador) { console.error('No encontré Chrome ni Edge: indica la ruta con NAVEGADOR'); process.exit(1); }

let fallos = 0;
const chk = (nombre, ok, detalle = '') => { if (!ok) fallos++; console.log(`${ok ? '  ✔' : '  ✖'} ${nombre}${ok ? '' : '  → ' + detalle}`); };
const b = await chromium.launch({ executablePath: navegador, headless: true, args: ['--no-sandbox'] });
try {
  const p = await (await b.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 1000 } })).newPage();
  const errores = []; p.on('console', m => { if (m.type() === 'error') errores.push(m.text()); }); p.on('pageerror', e => errores.push('pageerror: ' + e.message));
  await p.goto(CONSOLA); await p.fill('#inCodigo', codigo); await p.click('#btnEntrar');
  await p.waitForSelector('button[data-abrir]', { timeout: 20000 });
  await p.locator('tr', { hasText: 'Demo reporte por gerencia' }).locator('button[data-abrir]').click();
  await p.waitForSelector('button.tab[data-tab="matriz"]', { state: 'visible', timeout: 20000 }); await p.click('button.tab[data-tab="matriz"]');
  await p.waitForSelector('#mReporteGer', { timeout: 20000 });
  chk('el botón «Reporte por gerencia (Excel)» está en Matriz y validación junto a «Exportar trazabilidad»', (await p.locator('#mReporteGer').innerText()).toLowerCase().includes('reporte por gerencia') && await p.locator('#mTrazabilidad').isVisible());
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('#mReporteGer')]);
  mkdirSync(join(aqui, 'salida'), { recursive: true });
  const destino = join(aqui, 'salida', d.suggestedFilename()); await d.saveAs(destino);
  chk('descarga con el nombre Reporte_Avance_Inventario_Procesos_TDP_<fecha>_v4.xlsx (' + statSync(destino).size + ' bytes)', /^Reporte_Avance_Inventario_Procesos_TDP_\d{4}-\d{2}-\d{2}_v4\.xlsx$/.test(d.suggestedFilename()), d.suggestedFilename());
  await p.waitForTimeout(500);
  chk('el botón vuelve a quedar habilitado y con su texto', await p.locator('#mReporteGer').isEnabled() && (await p.locator('#mReporteGer').innerText()) === 'Reporte por gerencia (Excel)');
  chk('sin errores en la consola del navegador', errores.length === 0, errores.join(' | '));
  const libro = new ExcelJS.Workbook(); await libro.xlsx.readFile(destino);
  chk('el libro descargado tiene 22 hojas y el Resumen primero', libro.worksheets.length === 22 && libro.worksheets[0].name === 'Resumen', libro.worksheets.length + ' hojas');
} finally { await b.close(); }
console.log(fallos ? `\n✖ ${fallos} con fallo` : '\n✔ prueba en el navegador correcta');
process.exit(fallos ? 1 : 0);
