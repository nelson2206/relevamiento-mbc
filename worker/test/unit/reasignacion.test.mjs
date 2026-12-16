// Motor puro de reasignación: tabla de reglas de la HU (CA-01…CA-08), stoppers ST-01…ST-05, idempotencia e impacto.
//   node --test test/unit/reasignacion.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { planificar, impacto, simular, origenTxt, destinoSugerido } from '../../src/reasignacion.js';

const cat = [{ gerencia: 'Compras', secciones: ['Abastecimiento', 'Contratos'] }, { gerencia: 'Finanzas', secciones: ['Tesorería'] }, { gerencia: 'Ventas', secciones: ['Canales'] }];
const P = (id, g, s, extra = {}) => ({ id, gerencia: g, seccion: s, gerencia_origen: '', seccion_origen: '', fijado: 0, mbc: false, estado: 'Sin iniciar', macroproceso: '', proceso: 'Proc ' + id, subproceso: '', ...extra });
const U = (id, g, s) => ({ id, nombre: 'Usuario ' + id, gerencia: g, seccion: s });
const plan = (procesos, comp, extra = {}) => planificar({ procesos, completaron: new Map(Object.entries(comp)), catalogo: cat, ...extra });
const C = { estado: 'Completado' };

test('CA-01: completado por usuarios de otra gerencia → migra a su gerencia y sección y conserva el origen', () => {
  const r = plan([P('a', 'Ventas', 'Canales', C)], { a: [U('u1', 'Compras', 'Contratos')] });
  assert.deepEqual(r.migraciones.map(m => [m.proceso_id, m.hacia.gerencia, m.hacia.seccion, m.origen.gerencia, m.origen.seccion, m.completo_por]), [['a', 'Compras', 'Contratos', 'Ventas', 'Canales', ['Usuario u1']]]);
});
test('CA-02/03/04: sin respuesta, misma gerencia (aunque otra sección) y MBC no se mueven; rótulos de la HU', () => {
  const ps = [P('a', 'Ventas', 'Canales'), P('b', 'Ventas', 'Canales', C), P('c', 'Ventas', 'Canales', { ...C, mbc: true })];
  const r = plan(ps, { b: [U('u1', 'ventas', 'otra sección')], c: [U('u2', 'Compras', 'Contratos')] });
  assert.equal(r.migraciones.length, 0); assert.equal(r.stoppers.length, 0);
  assert.deepEqual(r.sinCambio.map(x => x.origen), ['Sin cambio / Pendiente', 'Sin cambio (gerencia)', 'Sin cambio (completado por MBC)']);
});
test('Regla nueva (invierte CA-05): un proceso «En curso» NO migra aunque tenga respuestas de otra gerencia; esas respuestas solo se informan', () => {
  const r = planificar({ procesos: [P('a', 'Ventas', 'Canales', { estado: 'En curso' })], completaron: new Map(), otros: new Map([['a', [U('u1', 'Finanzas', 'Tesorería')]]]), catalogo: cat });
  assert.equal(r.migraciones.length, 0); assert.equal(r.stoppers.length, 0); assert.equal(r.sinCambio[0].rotulo, 'gerencia');
});
test('Los que respondieron sin completar viajan como información extra de la migración', () => {
  const r = planificar({ procesos: [P('a', 'Ventas', 'Canales', C)], completaron: new Map([['a', [U('u1', 'Compras', 'Contratos')]]]), otros: new Map([['a', [U('u2', 'Finanzas', 'Tesorería')]]]), catalogo: cat });
  assert.deepEqual(r.migraciones[0].otros_respondieron, [{ nombre: 'Usuario u2', gerencia: 'Finanzas', seccion: 'Tesorería' }]); assert.equal(r.stoppers.length, 0);
});
test('ST-01: completaron personas de gerencias distintas → stopper con destino sugerido (mayoría; empate = quien completó primero); no se mueve', () => {
  const r = plan([P('a', 'Ventas', 'Canales', C)], { a: [U('u1', 'Compras', 'Contratos'), U('u2', 'Finanzas', 'Tesorería'), U('u3', 'Finanzas', 'Tesorería')] });
  assert.equal(r.migraciones.length, 0); assert.equal(r.stoppers[0].tipo, 'ST-01'); assert.deepEqual(r.stoppers[0].destino_sugerido, { gerencia: 'Finanzas', seccion: 'Tesorería' });
  assert.equal(destinoSugerido([U('u1', 'Compras', 'Contratos'), U('u2', 'Finanzas', 'Tesorería')]).gerencia, 'Compras');
});
test('Varios completaron: misma gerencia y sección → migra sin stopper; misma gerencia, secciones distintas → ST-02', () => {
  const mismas = plan([P('a', 'Ventas', 'Canales', C)], { a: [U('u1', 'Compras', 'Contratos'), U('u2', 'Compras', 'Contratos')] });
  assert.equal(mismas.migraciones.length, 1); assert.equal(mismas.stoppers.length, 0);
  assert.equal(plan([P('a', 'Ventas', 'Canales', C)], { a: [U('u1', 'Compras', 'Contratos'), U('u2', 'Compras', 'Abastecimiento')] }).stoppers[0].tipo, 'ST-02');
});
test('ST-02: quien lo completó figura sin sección o en dos secciones', () => {
  assert.equal(plan([P('a', 'Ventas', 'Canales', C)], { a: [U('u1', 'Compras', '')] }).stoppers[0].tipo, 'ST-02');
  assert.equal(plan([P('a', 'Ventas', 'Canales', C)], { a: [U('u1', 'Compras', 'Contratos')] }, { ambiguos: new Set(['u1']) }).stoppers[0].tipo, 'ST-02');
});
test('ST-07: completado entre varias personas sin que ninguna lo complete sola → no migra y abre stopper', () => {
  const r = planificar({ procesos: [P('a', 'Ventas', 'Canales', C)], completaron: new Map(), otros: new Map([['a', [U('u1', 'Compras', 'Contratos')]]]), catalogo: cat });
  assert.equal(r.migraciones.length, 0); assert.equal(r.stoppers[0].tipo, 'ST-07');
});
test('ST-03: destino fuera del catálogo · ST-04: ya existe el mismo proceso en la gerencia destino', () => {
  assert.equal(plan([P('a', 'Ventas', 'Canales', C)], { a: [U('u1', 'Compras', 'Inexistente')] }).stoppers[0].tipo, 'ST-03');
  const a = P('a', 'Ventas', 'Canales', { ...C, proceso: 'Igual' }), b = P('b', 'Compras', 'Contratos', { proceso: 'igual' });
  assert.equal(plan([a, b], { a: [U('u1', 'Compras', 'Contratos')] }).stoppers[0].tipo, 'ST-04');
});
test('CA-17 / ST-05: un proceso fijado a mano no se mueve; si lo completa alguien de otra gerencia abre ST-05', () => {
  const fijo = P('a', 'Ventas', 'Canales', { ...C, fijado: 1 });
  assert.equal(plan([fijo], {}).migraciones.length, 0);
  assert.equal(plan([fijo], { a: [U('u1', 'Compras', 'Contratos')] }).stoppers[0].tipo, 'ST-05');
});
test('CA-06: idempotente — tras aplicar, una segunda corrida no propone nada', () => {
  const ps = [P('a', 'Ventas', 'Canales', C)], resp = { a: [U('u1', 'Compras', 'Contratos')] };
  const r1 = plan(ps, resp), ps2 = simular(ps, r1.migraciones.map(m => ({ proceso_id: m.proceso_id, hacia: m.hacia })));
  assert.equal(plan(ps2, resp).migraciones.length, 0);
});
test('CA-07/08: el impacto por gerencia cambia pero los totales cuadran', () => {
  const ps = [P('a', 'Ventas', 'Canales', { estado: 'Completado' }), P('b', 'Compras', 'Contratos'), P('c', 'Ventas', 'Canales')];
  const i = impacto(ps, [{ proceso_id: 'a', hacia: { gerencia: 'Compras', seccion: 'Contratos' } }]);
  assert.equal(i.cuadra, true); assert.deepEqual(i.total_antes, i.total_despues);
  const v = i.filas.find(f => f.gerencia === 'Ventas'), c = i.filas.find(f => f.gerencia === 'Compras');
  assert.deepEqual([v.antes.completados, v.despues.completados, c.antes.completados, c.despues.completados, c.despues.pct], [1, 0, 0, 1, 50]);
});
test('CA-16: la columna de origen muestra la gerencia del inventario anterior, no la intermedia', () => {
  const p = P('a', 'Finanzas', 'Tesorería', { gerencia_origen: 'Ventas', seccion_origen: 'Canales', estado: 'Completado' });
  assert.equal(origenTxt(p, true), 'Ventas · Canales');
  assert.equal(origenTxt(P('b', 'Ventas', 'Canales'), false), 'Sin cambio / Pendiente');
});
test('ST-05 solo por quien completó DESPUÉS de fijarlo: lo que ya se conocía al fijar no reabre nada', () => {
  const fijo = P('a', 'Compras', 'Contratos', { ...C, fijado: 1, fijado_con: JSON.stringify(['u1', 'u2']) });
  assert.equal(plan([fijo], { a: [U('u1', 'Compras', 'Contratos'), U('u2', 'Finanzas', 'Tesorería')] }).stoppers.length, 0);
  assert.equal(plan([fijo], { a: [U('u1', 'Compras', 'Contratos'), U('u3', 'Finanzas', 'Tesorería')] }).stoppers[0].tipo, 'ST-05');
});
