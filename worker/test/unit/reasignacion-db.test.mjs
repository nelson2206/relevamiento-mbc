// Reasignación sobre la base (SQLite en memoria): vista previa, aplicar, idempotencia, stoppers, movimiento manual, deshacer, renombrar y reporte.
//   node --test test/unit/reasignacion-db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../src/reasignacion-db.js';
import { calcularReporteGerencias } from '../../src/reporte-gerencias.js';
import { entorno, sembrar, G, S } from './embudo-ayuda.mjs';

const BLOQUES = [{ id: 'b1', puntos: [['a', 'A'], ['b', 'B']] }, { id: 'b2', puntos: [['c', 'C']] }, { id: 'b3', puntos: [['d', 'D']] }];
const ck = (...ids) => JSON.stringify(Object.fromEntries(ids.map(i => [i, { estado: 'cubierto' }])));
const camp = { id: 'c1', nombre: 'PRUEBA' };
const GF = 'Gerencia Finanzas', SF = 'Sección Tesorería', GC = 'Gerencia Compras', SC = 'Sección Abastecimiento';
let reloj = 0;
const resp = (db, e, p, pregunta, checklist) => db.prepare('INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, checklist, actualizado) VALUES (?,?,?,?,?,?)').run(e, p, pregunta, 'x', checklist, '2026-11-09T10:00:' + String(10 + reloj++).padStart(2, '0') + '.000Z');
const completo = (db, e, p) => { resp(db, e, p, 'b1', ck('a', 'b')); resp(db, e, p, 'b2', ck('c')); resp(db, e, p, 'b3', ck('d')); };
const proceso = (db, id, nombre, extra = {}) => db.prepare("INSERT INTO procesos (id, campana_id, gerencia, seccion, proceso, fuente, entrevista) VALUES (?, 'c1', ?, ?, ?, 'inventario', ?)").run(id, G, S, nombre, extra.entrevista || '');
const persona = (db, id, nombre, g, s) => db.prepare("INSERT INTO encuestados (id, campana_id, token, nombre, correo, gerencia, seccion, creado) VALUES (?, 'c1', ?, ?, ?, ?, ?, '2026-11-01T10:00:00.000Z')").run(id, 'tk' + id + '0123456789', nombre, id + '@x.test', g, s);
const ubic = (db, id) => db.prepare('SELECT gerencia, seccion, gerencia_origen, seccion_origen, fijado FROM procesos WHERE id=?').get(id);

// p0 completo Dani (Finanzas) + Beto parcial → migra · p1 completo Dani y Eva (Compras) → ST-01 · p2 sin respuesta · p3 completo Beto (Legal) → se queda
// p4 entrevista realizada + completo Dani → se queda · p5 en curso de Dani → no migra
async function escenario() {
  const e = entorno(); await sembrar(e.db); const db = e.db;
  persona(db, 'e-dani', 'Dani Paz', GF, SF); persona(db, 'e-eva', 'Eva Soto', GC, SC);
  proceso(db, 'p3', 'Proceso D'); proceso(db, 'p4', 'Proceso E', { entrevista: 'realizada' }); proceso(db, 'p5', 'Proceso F');
  completo(db, 'e-dani', 'p0'); resp(db, 'e-beto', 'p0', 'b1', ck('a'));
  completo(db, 'e-dani', 'p1'); completo(db, 'e-eva', 'p1');
  completo(db, 'e-beto', 'p3'); completo(db, 'e-dani', 'p4'); resp(db, 'e-dani', 'p5', 'b1', ck('a'));
  db.prepare("UPDATE supervisores SET alcance=? WHERE id='s-ger'").run(JSON.stringify({ todo: false, gerencias: [G, GF], secciones: [{ g: GF, s: SF }] }));
  return e;
}
const tot = async e => { const x = await R.cargarEstado(e.env, camp, BLOQUES); return [x.vigentes.length, x.vigentes.filter(p => p.estado === 'Completado').length]; };

test('Vista previa: solo migra lo completado por otra gerencia; ST-01 para dos gerencias; MBC, misma gerencia y en curso no se mueven; no escribe nada', async () => {
  const e = await escenario(), v = await R.vistaPrevia(e.env, camp, BLOQUES);
  assert.deepEqual(v.migraciones.map(m => [m.proceso_id, m.hacia.gerencia, m.hacia.seccion, m.origen.gerencia, m.completo_por]), [['p0', GF, SF, G, ['Dani Paz']]]);
  assert.deepEqual(v.migraciones[0].otros_respondieron.map(x => x.nombre), ['Beto Rojas']);
  assert.deepEqual(v.stoppers.map(s => [s.proceso_id, s.tipo]), [['p1', 'ST-01']]);
  assert.equal(v.cuadra, true); assert.equal(ubic(e.db, 'p0').gerencia, G, 'la vista previa no escribe');
  assert.equal(e.db.prepare('SELECT COUNT(*) n FROM stoppers').get().n, 0);
});

test('Aplicar: reubica, guarda el origen, abre el stopper, registra la bitácora y deja los totales iguales (CA-01, CA-07, CA-10, CA-25)', async () => {
  const e = await escenario(), antes = await tot(e), r = await R.aplicar(e.env, camp, BLOQUES);
  assert.equal(r.aplicado, true); assert.equal(r.reasignados, 1); assert.equal(r.stoppers_abiertos, 1);
  assert.deepEqual({ ...ubic(e.db, 'p0') }, { gerencia: GF, seccion: SF, gerencia_origen: G, seccion_origen: S, fijado: 0 });
  assert.deepEqual(ubic(e.db, 'p1').gerencia, G, 'el stopper no mueve');
  assert.deepEqual(await tot(e), antes);
  const b = e.db.prepare('SELECT * FROM reasignacion_bitacora').all();
  assert.equal(b.length, 1); assert.deepEqual([b[0].tipo, b[0].proceso_id, b[0].gerencia_origen, b[0].gerencia_destino, b[0].respondedores, b[0].actor_nombre], ['auto', 'p0', G, GF, 'Dani Paz', R.ACTOR]);
});

test('CA-06: una segunda ejecución no cambia nada ni duplica stoppers ni bitácora', async () => {
  const e = await escenario(); await R.aplicar(e.env, camp, BLOQUES);
  const r = await R.aplicar(e.env, camp, BLOQUES);
  assert.equal(r.reasignados, 0); assert.equal(r.stoppers_nuevos, 0);
  assert.equal(e.db.prepare('SELECT COUNT(*) n FROM reasignacion_bitacora').get().n, 1); assert.equal(e.db.prepare('SELECT COUNT(*) n FROM stoppers').get().n, 1);
});

test('Stoppers: se resuelve aceptando el sugerido (con motivo), queda fijado y el contador baja (CA-11, CA-12, CA-31)', async () => {
  const e = await escenario(); await R.aplicar(e.env, camp, BLOQUES);
  const [st] = await R.listarStoppers(e.env, 'c1', 'abierto');
  assert.equal(st.tipo, 'ST-01'); assert.ok(st.destino_sugerido.gerencia, 'trae destino sugerido'); assert.equal(st.respondedores.length, 2);
  await assert.rejects(R.resolverStoppers(e.env, camp, BLOQUES, { ids: [st.id], accion: 'sugerido' }), /motivo/, 'sin motivo no se resuelve');
  assert.equal(ubic(e.db, 'p1').gerencia, G, 'nunca se aplica solo');
  await R.resolverStoppers(e.env, camp, BLOQUES, { ids: [st.id], accion: 'sugerido', motivo: 'Lo lidera esa gerencia' });
  assert.equal(ubic(e.db, 'p1').gerencia, st.destino_sugerido.gerencia); assert.equal(ubic(e.db, 'p1').fijado, 1);
  assert.equal((await R.listarStoppers(e.env, 'c1', 'abierto')).length, 0);
  assert.equal(e.db.prepare("SELECT tipo, motivo FROM reasignacion_bitacora WHERE proceso_id='p1'").get().tipo, 'stopper');
  const otra = await R.aplicar(e.env, camp, BLOQUES); assert.equal(otra.stoppers_nuevos, 0, 'lo resuelto a mano no se vuelve a abrir');
});

test('Mover a mano (CA-14…CA-19): fija, conserva el origen del inventario, no cambia totales, se puede liberar y deshacer', async () => {
  const e = await escenario(), antes = await tot(e);
  const previa = await R.moverProcesos(e.env, camp, BLOQUES, { ids: ['p3'], gerencia: GF, seccion: SF, vista_previa: true });
  assert.equal(previa.movimientos, 1); assert.equal(ubic(e.db, 'p3').gerencia, G);
  await assert.rejects(R.moverProcesos(e.env, camp, BLOQUES, { ids: ['p3'], gerencia: GF, seccion: SF }), /motivo/);
  await R.moverProcesos(e.env, camp, BLOQUES, { ids: ['p3'], gerencia: GF, seccion: SF, motivo: 'Pedido del cliente' });
  await R.moverProcesos(e.env, camp, BLOQUES, { ids: ['p3'], gerencia: GC, seccion: SC, motivo: 'Segundo cambio' });
  assert.deepEqual({ ...ubic(e.db, 'p3') }, { gerencia: GC, seccion: SC, gerencia_origen: G, seccion_origen: S, fijado: 1 }, 'CA-16: el origen sigue siendo el del inventario anterior');
  assert.deepEqual(await tot(e), antes);
  const ev = (await R.bitacora(e.env, camp, BLOQUES, { criterio: 'manual' })).eventos;
  assert.equal(ev.length, 2); assert.equal(ev[0].estado, 'Completado');
  await assert.rejects(R.deshacer(e.env, camp, { id: ev[1].id }), /más reciente/, 'solo se deshace el último movimiento');
  await R.deshacer(e.env, camp, { id: ev[0].id });
  assert.equal(ubic(e.db, 'p3').gerencia, GF);
  await R.liberarProcesos(e.env, camp, { ids: ['p3'] }); assert.equal(ubic(e.db, 'p3').fijado, 0);
});

test('Mover: sección nueva solo si se pide (CA-29) y se mueve solo de sección dentro de la misma gerencia (CA-14)', async () => {
  const e = await escenario();
  await assert.rejects(R.moverProcesos(e.env, camp, BLOQUES, { ids: ['p2'], gerencia: G, seccion: 'Sección Nueva', motivo: 'x' }), /no existe/);
  await R.moverProcesos(e.env, camp, BLOQUES, { ids: ['p2'], gerencia: G, seccion: 'Sección Nueva', crear_seccion: true, motivo: 'x' });
  assert.deepEqual([ubic(e.db, 'p2').gerencia, ubic(e.db, 'p2').seccion, ubic(e.db, 'p2').gerencia_origen], [G, 'Sección Nueva', G]);
});

test('Renombrar gerencia: cambia el texto en todo (procesos, personas, origen, alcances JSON), valida duplicados y no altera cifras (CA-20…CA-22, CA-24)', async () => {
  const e = await escenario(); await R.aplicar(e.env, camp, BLOQUES); const antes = await tot(e);
  const NUEVO = 'Gerencia de Finanzas y Tesorería';
  await assert.rejects(R.renombrar(e.env, camp, BLOQUES, { tipo: 'gerencia', gerencia: GF, nuevo: '  ' }), /vacío/);
  await assert.rejects(R.renombrar(e.env, camp, BLOQUES, { tipo: 'gerencia', gerencia: GF, nuevo: 'gerencia compras' }), /Ya existe/);
  const r = await R.renombrar(e.env, camp, BLOQUES, { tipo: 'gerencia', gerencia: GF, nuevo: NUEVO });
  assert.ok(r.tablas_actualizadas.procesos && r.tablas_actualizadas.encuestados && r.tablas_actualizadas.supervisores);
  assert.equal(ubic(e.db, 'p0').gerencia, NUEVO);
  assert.equal(e.db.prepare("SELECT gerencia FROM encuestados WHERE id='e-dani'").get().gerencia, NUEVO);
  assert.deepEqual(JSON.parse(e.db.prepare("SELECT alcance FROM supervisores WHERE id='s-ger'").get().alcance), { todo: false, gerencias: [G, NUEVO], secciones: [{ g: NUEVO, s: SF }] });
  assert.deepEqual(await tot(e), antes);
  assert.equal((await R.aplicar(e.env, camp, BLOQUES)).reasignados, 0, 'ningún indicador queda en cero ni se vuelve a mover');
  assert.equal(e.db.prepare("SELECT COUNT(*) n FROM reasignacion_bitacora WHERE tipo='renombre'").get().n, 1);
  assert.equal(e.db.prepare("SELECT gerencia_destino FROM reasignacion_bitacora WHERE tipo='auto'").get().gerencia_destino, NUEVO, 'la bitácora también usa el nombre nuevo');
});

test('Renombrar sección y nombre de hoja de Excel (CA-23): hasta 31 caracteres, único y propio de la gerencia', async () => {
  const e = await escenario();
  await R.renombrar(e.env, camp, BLOQUES, { tipo: 'seccion', gerencia: G, seccion: S, nuevo: 'Sección Jurídica' });
  assert.equal(ubic(e.db, 'p0').seccion, 'Sección Jurídica'); assert.ok(!ubic(e.db, 'p0').seccion_origen || ubic(e.db, 'p0').seccion_origen === 'Sección Jurídica', 'el origen (vacío = igual a la actual) también sigue el nombre nuevo');
  await assert.rejects(R.renombrar(e.env, camp, BLOQUES, { tipo: 'gerencia', gerencia: G, nombre_hoja: 'x'.repeat(32) }), /31/);
  await R.renombrar(e.env, camp, BLOQUES, { tipo: 'gerencia', gerencia: G, nombre_hoja: 'Legal' });
  await assert.rejects(R.renombrar(e.env, camp, BLOQUES, { tipo: 'gerencia', gerencia: GF, nombre_hoja: 'LEGAL' }), /ya usa/);
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES); assert.deepEqual(r.hojas, { [G]: 'Legal' });
});

test('Reporte: trae origen, quién completó, otras gerencias como información y el stopper abierto (HU: trazabilidad en el reporte)', async () => {
  const e = await escenario(); await R.aplicar(e.env, camp, BLOQUES);
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES), p = id => r.procesos.find(x => x.id === id);
  assert.deepEqual([p('p0').gerencia, p('p0').gerencia_origen, p('p0').migrado, p('p0').completo_por], [GF, G, 1, ['Dani Paz']]);
  assert.deepEqual(p('p0').otros_respondieron.map(x => [x.nombre, x.gerencia]), [['Beto Rojas', G]]);
  assert.equal(p('p0').origen_txt, G + ' · ' + S); assert.equal(p('p2').origen_txt, 'Sin cambio / Pendiente'); assert.equal(p('p4').origen_txt, 'Sin cambio (completado por MBC)');
  assert.equal(p('p1').stopper_abierto, 'ST-01'); assert.equal(r.stoppers_abiertos, 1);
});

test('Rutas: solo con el código de administrador; la vista previa y los stoppers responden', async () => {
  const e = await escenario();
  assert.equal((await e.llamar('GET', '/a/reasignacion/vista-previa?campana_id=c1')).status, 401);
  assert.equal((await e.cliente('/a/reasignacion/aplicar', { campana_id: 'c1' })).status, 401, 'el cliente no entra');
  // Las rutas usan los BLOQUES reales de la encuesta (otros ids de punto): aquí solo se comprueba el cableado, el contenido se prueba arriba.
  const v = await e.admin('GET', '/a/reasignacion/vista-previa?campana_id=c1'); assert.equal(v.status, 200); assert.ok(Array.isArray(v.migraciones) && v.cuadra);
  const a = await e.admin('POST', '/a/reasignacion/aplicar', { campana_id: 'c1' }); assert.equal(a.status, 200); assert.equal(a.aplicado, true);
  assert.deepEqual((await e.admin('GET', '/a/reasignacion/stoppers?campana_id=c1&estado=abierto')).stoppers, []);
  assert.equal((await e.admin('GET', '/a/reasignacion/bitacora?campana_id=c1')).status, 200);
  const cat = await e.admin('GET', '/a/reasignacion/catalogo?campana_id=c1'); assert.ok(cat.gerencias.some(g => g.gerencia === GF && g.secciones.includes(SF)));
  assert.equal((await e.admin('POST', '/a/reasignacion/mover', { campana_id: 'c1', ids: ['p0'], gerencia: GF, seccion: SF })).status, 400, 'sin motivo');
});
