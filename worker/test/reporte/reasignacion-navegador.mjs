// Prueba real en el navegador de la pestaña «Reasignación» (consola local + worker local + campaña demo): vista previa, aplicar, mover, deshacer, renombrar y bitácora.
// Modifica la base local: al terminar corre `node cargar-local.mjs`.   node reasignacion-navegador.mjs
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';

const aqui = dirname(fileURLToPath(import.meta.url));
const CONSOLA = process.env.CONSOLA || 'http://localhost:8080/admin.html';
const codigo = readFileSync(join(aqui, '..', '..', '.dev.vars'), 'utf8').split('\n').find(l => l.startsWith('ADMIN_CODE')).split('=').slice(1).join('=').replace(/["\r ]/g, '');
const navegador = [process.env.NAVEGADOR, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(x => x && existsSync(x));
if (!navegador) { console.error('No encontré Chrome ni Edge: indica la ruta con NAVEGADOR'); process.exit(1); }
let fallos = 0;
const chk = (n, ok, d = '') => { if (!ok) fallos++; console.log(`${ok ? '  ✔' : '  ✖'} ${n}${ok ? '' : '  → ' + d}`); };
const b = await chromium.launch({ executablePath: navegador, headless: true, args: ['--no-sandbox'] });
try {
  const p = await (await b.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  const errores = []; p.on('console', m => { if (m.type() === 'error') errores.push(m.text()); }); p.on('pageerror', e => errores.push('pageerror: ' + e.message));
  await p.goto(CONSOLA); await p.fill('#inCodigo', codigo); await p.click('#btnEntrar');
  await p.waitForSelector('button[data-abrir]', { timeout: 20000 });
  await p.locator('tr', { hasText: 'Demo reporte por gerencia' }).locator('button[data-abrir]').click();
  await p.waitForSelector('button.tab[data-tab="reasignacion"]', { state: 'visible', timeout: 20000 }); await p.click('button.tab[data-tab="reasignacion"]');
  await p.waitForSelector('#raCuerpo h3', { timeout: 20000 });
  chk('vista previa: migraciones, stoppers e impacto con totales que cuadran', /Migraciones propuestas/.test(await p.locator('#raCuerpo').innerText()) && /cuadran ✔/.test(await p.locator('#raCuerpo').innerText()));
  await p.click('#raAplicar'); await p.click('dialog [data-r="si"]'); await p.waitForFunction(() => /Se reasignaron/.test(document.querySelector('#raMsg').textContent), null, { timeout: 20000 });
  chk('aplicar muestra el aviso con reasignados y stoppers abiertos', /Se reasignaron \d+ procesos y hay \d+ stoppers/.test(await p.locator('#raMsg').innerText()));
  await p.click('#raBandeja'); await p.waitForSelector('#raCuerpo h3:has-text("Bandeja")'); chk('bandeja de stoppers abre', true);
  await p.click('#raMover'); await p.waitForSelector('#raBuscar'); await p.fill('#raBuscar', 'Legal');
  await p.locator('.raPr').first().check(); await p.click('[data-a="moverA"]');
  await p.waitForSelector('dialog #raG'); const gers = await p.locator('dialog #raG option').allInnerTexts();
  await p.selectOption('dialog #raG', gers[gers.length - 1]); await p.waitForFunction(() => /cambian de lugar|existe|ya existe/i.test(document.querySelector('dialog #raImp').textContent), null, { timeout: 10000 });
  await p.fill('dialog [name="motivo"]', 'Prueba de navegador'); await p.click('dialog [data-r="si"]');
  await p.waitForFunction(() => /Se movieron 1 proceso/.test(document.querySelector('#raMsg').textContent), null, { timeout: 20000 });
  chk('mover un proceso a mano con vista previa de impacto y motivo', true);
  await p.click('#raBit'); await p.waitForSelector('#raBitTabla table'); chk('bitácora lista el movimiento manual', /Manual/.test(await p.locator('#raBitTabla').innerText()));
  await p.locator('[data-a="deshacer"]').first().click(); await p.fill('dialog [name="motivo"]', 'Prueba'); await p.click('dialog [data-r="si"]');
  await p.waitForTimeout(1500); const mDes = await p.locator('#raMsg').innerText(); chk('deshacer desde la bitácora', /deshecho/.test(mDes), mDes);
  await p.click('#raGer'); await p.waitForSelector('[data-a="renGer"]'); await p.locator('[data-a="renGer"]').first().click();
  const nuevo = 'Gerencia Renombrada ' + Date.now().toString().slice(-6); await p.fill('dialog [name="nuevo"]', nuevo); await p.click('dialog [data-r="si"]');
  await p.waitForFunction(() => /Listo: /.test(document.querySelector('#raMsg').textContent), null, { timeout: 20000 });
  chk('renombrar gerencia actualiza la lista', (await p.locator('#raCuerpo').innerText()).includes(nuevo));
  chk('sin errores en la consola del navegador', errores.length === 0, errores.join(' | '));
} finally { await b.close(); }
console.log(fallos ? `\n✖ ${fallos} con fallo` : '\n✔ prueba de Reasignación en el navegador correcta');
process.exit(fallos ? 1 : 0);
