// Datos del reporte de avance por gerencia: estado de cada proceso, quién respondió, puntos pendientes, observados, «participo» y exclusión de los marcadores «por relevar».
//   node --test test/unit/reporte-gerencias.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularReporteGerencias, esPorRelevar } from '../../src/reporte-gerencias.js';
import { entorno, sembrar, G, S } from './embudo-ayuda.mjs';

const BLOQUES = [{ id: 'b1', puntos: [['a', 'Punto A'], ['b', 'Punto B']] }, { id: 'b2', puntos: [['c', 'Punto C']] }, { id: 'b3', puntos: [['d', 'Punto D']] }];
const ck = (...ids) => JSON.stringify(Object.fromEntries(ids.map(i => [i, { estado: 'cubierto' }])));
const camp = { id: 'c1', nombre: 'PRUEBA' };
const resp = (db, e, p, pregunta, checklist, texto = '', t = '2026-11-09T10:00:00.000Z') =>
  db.prepare('INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, checklist, actualizado) VALUES (?,?,?,?,?,?)').run(e, p, pregunta, texto, checklist, t);
const revisar = (db, e, p, estado = 'vigente') => db.prepare('INSERT INTO revisiones (encuestado_id, proceso_id, estado, actualizado) VALUES (?,?,?,?)').run(e, p, estado, '2026-11-05T10:00:00.000Z');
const proceso = (db, id, nombre, extra = {}) => db.prepare("INSERT INTO procesos (id, campana_id, gerencia, seccion, proceso, fuente, entrevista) VALUES (?, 'c1', ?, ?, ?, ?, ?)")
  .run(id, G, S, nombre, extra.fuente || 'inventario', extra.entrevista || '');

// p0 completo (Beto) · p1 en curso (Beto, solo el punto a) · p2 sin iniciar (asignado a Beto; Carla «existe, pero no participo») · p3 marcador «por relevar»
// p4 entrevista realizada · p5 «ya no se hace» de Carla y nadie más (no vigente) · p6 nuevo, agregado en la encuesta
async function escenario() {
  const e = entorno(); await sembrar(e.db);
  proceso(e.db, 'p3', 'Procesos de la sección Legal (por relevar)', { fuente: 'consultor' });
  proceso(e.db, 'p4', 'Proceso entrevistado', { entrevista: 'realizada' });
  proceso(e.db, 'p5', 'Proceso que ya no existe');
  proceso(e.db, 'p6', 'Proceso nuevo', { fuente: 'nuevo' });
  revisar(e.db, 'e-beto', 'p0'); revisar(e.db, 'e-beto', 'p1'); revisar(e.db, 'e-beto', 'p3');
  revisar(e.db, 'e-carla', 'p2', 'no_participo'); revisar(e.db, 'e-carla', 'p5', 'no_existe');
  resp(e.db, 'e-beto', 'p0', 'b1', ck('a', 'b'), 'x'); resp(e.db, 'e-beto', 'p0', 'b2', ck('c')); resp(e.db, 'e-beto', 'p0', 'b3', ck('d'));
  resp(e.db, 'e-beto', 'p1', 'b1', ck('a'), 'algo');
  e.db.prepare("INSERT INTO asignaciones (encuestado_id, proceso_id, creado, origen) VALUES ('e-beto','p2','2026-11-02T10:00:00.000Z','consultor')").run();
  return e;
}
const por = (r, id) => r.procesos.find(x => x.id === id);

test('Estado de cada proceso, origen y exclusiones: los «por relevar», los fuera de alcance y los «no vigentes» no figuran en las tablas', async () => {
  const r = await calcularReporteGerencias((await escenario()).env, camp, BLOQUES);
  assert.deepEqual(r.procesos.map(p => [p.id, p.estado]), [['p0', 'Completado'], ['p1', 'En curso'], ['p2', 'Sin iniciar'], ['p4', 'Completado'], ['p6', 'Sin iniciar']]);
  assert.equal(por(r, 'p3'), undefined, 'el marcador «por relevar» no figura');
  assert.equal(por(r, 'p5'), undefined, 'p5 solo tiene «ya no se hace»: no es vigente');
  assert.deepEqual(r.excluidos, { por_relevar: 1, por_relevar_completados: 0 });
  assert.equal(por(r, 'p0').origen, 'Inventario anterior'); assert.equal(por(r, 'p6').origen, 'Agregado en la encuesta');
});

test('Quién respondió y «participo» (el reporte llama «asignado» a quien eligió el proceso)', async () => {
  const r = await calcularReporteGerencias((await escenario()).env, camp, BLOQUES);
  assert.deepEqual(por(r, 'p0').respondieron, ['Beto Rojas']);
  assert.deepEqual(por(r, 'p2').respondieron, []); assert.equal(por(r, 'p2').asignados, undefined, 'la asignación del equipo ya no se informa');
  assert.deepEqual(por(r, 'p0').participan, ['Beto Rojas']); assert.deepEqual(por(r, 'p2').participan, [], '«no participo» no es «participo»');
});

test('Puntos por resolver: solo En curso y entre todas las personas; Sin iniciar y Completado quedan vacíos', async () => {
  const r = await calcularReporteGerencias((await escenario()).env, camp, BLOQUES);
  assert.deepEqual(por(r, 'p1').puntos_pendientes, [{ id: 'b', codigo: 'P1.2', etiqueta: 'Punto B' }, { id: 'c', codigo: 'P2.1', etiqueta: 'Punto C' }, { id: 'd', codigo: 'P3.1', etiqueta: 'Punto D' }]);
  assert.equal(r.leyenda_puntos.length, 4, 'la leyenda trae todos los puntos con su código');
  assert.deepEqual(por(r, 'p0').puntos_pendientes, []); assert.deepEqual(por(r, 'p2').puntos_pendientes, []);
});

test('Observados: «ya no se hace» aunque el proceso ya no sea vigente, y «existe, pero no participo»; una fila por proceso y tipo', async () => {
  const e = await escenario();
  revisar(e.db, 'e-beto', 'p5', 'no_existe');   // dos personas lo marcan: sus nombres van en la misma fila
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  assert.deepEqual(r.observados.map(o => [o.proceso, o.tipo, o.usuarios]), [
    ['Proceso C', 'Existe, pero no participo', ['Carla Díaz']],
    ['Proceso que ya no existe', 'Ya no se hace', ['Beto Rojas', 'Carla Díaz']]]);
});

test('Usuarios: los marcadores «por relevar» no cuentan ni como seleccionados ni como pendientes', async () => {
  const r = await calcularReporteGerencias((await escenario()).env, camp, BLOQUES);
  const beto = r.usuarios.find(u => u.usuario === 'Beto Rojas');
  // Beto confirmó p0, p1 y el marcador p3, y el equipo le asignó p2: cuentan p0, p1 y p2 (1 completado, 2 pendientes); el marcador p3 no.
  assert.deepEqual([beto.iniciados, beto.completados, beto.pendientes], [2, 1, 2]);
  assert.equal(r.usuarios.length, 2, 'todas las personas cargadas, tengan avance o no');
});

test('Detección de «por relevar»: solo el marcador del consultor, sin importar tildes ni mayúsculas', () => {
  assert.equal(esPorRelevar({ fuente: 'consultor', proceso: 'PROCESOS DE LA SECCIÓN Kaizen (por relevar)', subproceso: '' }), true);
  assert.equal(esPorRelevar({ fuente: 'inventario', proceso: 'Procesos de la sección Kaizen (por relevar)', subproceso: '' }), false, 'un proceso del inventario con ese nombre no se excluye');
  assert.equal(esPorRelevar({ fuente: 'consultor', proceso: 'Gestión de campañas', subproceso: '' }), false);
});

test('El endpoint es solo para administración MBC y no devuelve textos de respuestas', async () => {
  const e = await escenario();
  const sin = await e.llamar('GET', '/a/embudo/reporte-gerencias?campana_id=c1');
  assert.ok(sin.status === 401 || sin.status === 403, 'sin código de administrador: ' + sin.status);
  const con = await e.admin('GET', '/a/embudo/reporte-gerencias?campana_id=c1');
  assert.equal(con.status, 200); assert.equal(con.ok, true);
  assert.ok(!JSON.stringify(con).includes('algo'), 'el texto de la respuesta no sale en el reporte');
  assert.equal((await e.admin('GET', '/a/embudo/reporte-gerencias?campana_id=no-existe')).status, 404);
});

// ---- Completado por MBC (entrevista «Realizada»): cómo cuenta en el reporte y qué NO toca.
const marcar = (db, id, valor, extra = '') => db.prepare(`UPDATE procesos SET entrevista=?${extra} WHERE id=?`).run(valor, id);

test('Completado por MBC: una entrevista realizada es Completado con por_mbc, aunque el proceso estuviera en curso o sin iniciar, y no deja puntos pendientes', async () => {
  const e = await escenario(); marcar(e.db, 'p1', 'realizada'); marcar(e.db, 'p2', 'realizada');
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  for (const id of ['p1', 'p2', 'p4']) { assert.equal(por(r, id).estado, 'Completado', id); assert.equal(por(r, id).por_mbc, 1, id); assert.deepEqual(por(r, id).puntos_pendientes, [], id); }
  assert.equal(por(r, 'p0').por_mbc, 0, 'lo completado por usuarios sin marca no es de MBC');
});

test('Completado por MBC: si además respondieron usuarios, se conservan sus nombres; «agendada» no cuenta', async () => {
  const e = await escenario(); marcar(e.db, 'p0', 'realizada'); marcar(e.db, 'p6', 'agendada');
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  assert.deepEqual([por(r, 'p0').estado, por(r, 'p0').por_mbc, por(r, 'p0').respondieron], ['Completado', 1, ['Beto Rojas']]);
  assert.deepEqual([por(r, 'p6').estado, por(r, 'p6').por_mbc], ['Sin iniciar', 0]);
});

test('Completado por MBC: no cambia nada de los usuarios (iniciados, completados, pendientes, situación)', async () => {
  const e = await escenario(); const antes = (await calcularReporteGerencias(e.env, camp, BLOQUES)).usuarios;
  marcar(e.db, 'p1', 'realizada'); marcar(e.db, 'p2', 'realizada'); marcar(e.db, 'p0', 'realizada');
  assert.deepEqual((await calcularReporteGerencias(e.env, camp, BLOQUES)).usuarios, antes);
});

test('Completado por MBC: un proceso fuera de alcance o «no vigente» (todos dicen «ya no se hace») no figura aunque tenga la marca', async () => {
  const e = await escenario(); marcar(e.db, 'p5', 'realizada'); marcar(e.db, 'p6', 'realizada', ', fuera_alcance=1');
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  assert.equal(por(r, 'p5'), undefined); assert.equal(por(r, 'p6'), undefined);
});

test('Completado por MBC: no valida el proceso (validado sigue igual) y el marcador «por relevar» sigue excluido', async () => {
  const e = await escenario(); marcar(e.db, 'p2', 'realizada'); marcar(e.db, 'p3', 'realizada');
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  assert.equal(por(r, 'p2').validado, 0); assert.equal(por(r, 'p3'), undefined); assert.equal(r.excluidos.por_relevar, 1);
});

// ---- Tarea 1 · datos actualizados: cada llamada lee la base en ese momento (no hay caché en el código) y la respuesta no se cachea fuera.
test('Datos al día: un proceso agregado, una respuesta nueva y un «completado por MBC» posteriores a la primera llamada salen en la segunda', async () => {
  const e = await escenario();
  const a = await e.admin('GET', '/a/embudo/reporte-gerencias?campana_id=c1');
  assert.equal(a.procesos.length, 5); assert.equal(por(a, 'p2').estado, 'Sin iniciar');
  proceso(e.db, 'p7', 'Proceso agregado después', { fuente: 'nuevo' });                      // agregado en la encuesta
  resp(e.db, 'e-carla', 'p2', 'b1', ck('a'), 'nuevo texto', '2026-11-10T10:00:00.000Z');     // respondido por un usuario
  marcar(e.db, 'p6', 'realizada');                                                           // completado por MBC
  const b = await e.admin('GET', '/a/embudo/reporte-gerencias?campana_id=c1');
  assert.equal(b.procesos.length, 6, 'el proceso nuevo ya figura');
  assert.equal(por(b, 'p2').estado, 'En curso'); assert.equal(por(b, 'p6').estado, 'Completado'); assert.equal(por(b, 'p6').por_mbc, 1);
  assert.ok(b.procesos.some(p => p.id === 'p7'));
});

test('Sin caché: la respuesta del reporte lleva cache-control: no-store y las demás rutas de /a/ no se tocan', async () => {
  const e = await escenario();
  const r = await e.admin('GET', '/a/embudo/reporte-gerencias?campana_id=c1');
  assert.equal(r.cabeceras.get('cache-control'), 'no-store');
  assert.equal(r.cabeceras.get('vary'), 'Origin', 'se conservan las cabeceras CORS');
  const otra = await e.admin('GET', '/a/health');
  assert.equal(otra.cabeceras.get('cache-control'), null, 'el cambio se limita a esta ruta');
});
