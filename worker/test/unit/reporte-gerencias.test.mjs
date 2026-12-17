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
  assert.deepEqual(r.excluidos, { por_relevar: 1, por_relevar_completados: 0, incluidos_por_relevar: 0, incluidos_por_relevar_completados: 0 });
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

test('Usuarios: los marcadores «por relevar» SIN llenar no cuentan ni como seleccionados ni como pendientes', async () => {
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

// ---- Tarea 2 · marcadores «(por relevar)» llenados por usuarios sí cuentan; sin llenar siguen fuera.
// «Llenado» = cobertura en_curso o respondido (regla de cobertura.js). En el escenario p3 es un marcador que Beto solo «confirmó» (sin respuestas): no está llenado.
test('Marcador «por relevar» sin llenar: sigue excluido aunque alguien lo haya confirmado (y aunque tenga la marca de entrevista)', async () => {
  const e = await escenario(); marcar(e.db, 'p3', 'realizada');
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  assert.equal(por(r, 'p3'), undefined);
  assert.deepEqual(r.excluidos, { por_relevar: 1, por_relevar_completados: 0, incluidos_por_relevar: 0, incluidos_por_relevar_completados: 0 });
});

test('Marcador «por relevar» en curso (alguien respondió una pregunta): entra una sola vez, con puntos pendientes, usuarios y origen marcado', async () => {
  const e = await escenario(); resp(e.db, 'e-beto', 'p3', 'b1', ck('a'), 'dato');
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  assert.equal(r.procesos.filter(p => p.id === 'p3').length, 1, 'sin duplicado');
  const m = por(r, 'p3');
  assert.deepEqual([m.estado, m.por_relevar, m.respondieron, m.origen], ['En curso', 1, ['Beto Rojas'], 'Agregado por el consultor · marcador «por relevar»']);
  assert.deepEqual(m.puntos_pendientes.map(x => x.codigo), ['P1.2', 'P2.1', 'P3.1']);
  assert.deepEqual(r.excluidos, { por_relevar: 0, por_relevar_completados: 0, incluidos_por_relevar: 1, incluidos_por_relevar_completados: 0 });
  assert.ok(!JSON.stringify(r).includes('dato'), 'el texto de la respuesta no sale');
});

test('Marcador «por relevar» respondido (completo): entra como Completado y figura en completados, no en pendientes', async () => {
  const e = await escenario(); resp(e.db, 'e-beto', 'p3', 'b1', ck('a', 'b'), 'x'); resp(e.db, 'e-beto', 'p3', 'b2', ck('c')); resp(e.db, 'e-beto', 'p3', 'b3', ck('d'));
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  assert.equal(por(r, 'p3').estado, 'Completado'); assert.equal(por(r, 'p3').por_mbc, 0);
  assert.deepEqual(r.excluidos, { por_relevar: 0, por_relevar_completados: 0, incluidos_por_relevar: 1, incluidos_por_relevar_completados: 1 });
  assert.equal(r.procesos.length, 6);
});

test('Marcador «por relevar» llenado y con entrevista realizada: sigue la regla de MBC (Completado por MBC) y conserva a quien respondió', async () => {
  const e = await escenario(); resp(e.db, 'e-beto', 'p3', 'b1', ck('a'), 'dato'); marcar(e.db, 'p3', 'realizada');
  const m = por(await calcularReporteGerencias(e.env, camp, BLOQUES), 'p3');
  assert.deepEqual([m.estado, m.por_mbc, m.respondieron, m.puntos_pendientes, m.por_relevar], ['Completado', 1, ['Beto Rojas'], [], 1]);
});

test('Nombre real con sufijo «(por relevar)» (inventario) no se excluye ni se marca: aparece una sola vez y sin cambios', async () => {
  const e = await escenario(); proceso(e.db, 'p8', 'Conciliación bancaria (por relevar)');
  proceso(e.db, 'p9', 'Procesos de la sección Legal (por relevar)', { fuente: 'nuevo' });
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  for (const id of ['p8', 'p9']) { assert.equal(r.procesos.filter(p => p.id === id).length, 1, id); assert.equal(por(r, id).por_relevar, 0, id); }
  assert.equal(por(r, 'p8').origen, 'Inventario anterior'); assert.equal(por(r, 'p9').origen, 'Agregado en la encuesta');
  assert.equal(r.excluidos.por_relevar, 1, 'solo el marcador del consultor p3 se excluye');
});

test('Origen: «gerente» sale legible', async () => {
  const e = await escenario(); proceso(e.db, 'p8', 'Proceso del gerente', { fuente: 'gerente' });
  assert.equal(por(await calcularReporteGerencias(e.env, camp, BLOQUES), 'p8').origen, 'Agregado por el gerente');
});

test('Usuarios: con el marcador llenado vuelve a contarse; sin llenar sigue fuera', async () => {
  const e = await escenario();
  const antes = (await calcularReporteGerencias(e.env, camp, BLOQUES)).usuarios.find(u => u.usuario === 'Beto Rojas');
  assert.deepEqual([antes.iniciados, antes.completados, antes.pendientes], [2, 1, 2]);
  resp(e.db, 'e-beto', 'p3', 'b1', ck('a'), 'dato');   // Beto (que ya lo había confirmado) escribe: el marcador pasa a «En curso»
  const en = (await calcularReporteGerencias(e.env, camp, BLOQUES)).usuarios.find(u => u.usuario === 'Beto Rojas');
  assert.deepEqual([en.iniciados, en.completados, en.pendientes], [3, 1, 3]);
  e.db.prepare("UPDATE respuestas SET checklist=? WHERE proceso_id='p3' AND pregunta='b1'").run(ck('a', 'b')); resp(e.db, 'e-beto', 'p3', 'b2', ck('c')); resp(e.db, 'e-beto', 'p3', 'b3', ck('d'));
  const fin = (await calcularReporteGerencias(e.env, camp, BLOQUES)).usuarios.find(u => u.usuario === 'Beto Rojas');
  assert.deepEqual([fin.iniciados, fin.completados, fin.pendientes], [3, 2, 2]);
});

test('Observados: la marca «ya no se hace» sobre un marcador llenado sí figura; sobre uno sin llenar no', async () => {
  const e = await escenario(); revisar(e.db, 'e-carla', 'p3', 'no_existe');
  assert.ok(!(await calcularReporteGerencias(e.env, camp, BLOQUES)).observados.some(o => /por relevar/.test(o.proceso)));
  resp(e.db, 'e-beto', 'p3', 'b1', ck('a'), 'dato');
  const o = (await calcularReporteGerencias(e.env, camp, BLOQUES)).observados.find(x => /por relevar/.test(x.proceso));
  assert.deepEqual([o.tipo, o.usuarios, o.origen], ['Ya no se hace', ['Carla Díaz'], 'Agregado por el consultor · marcador «por relevar»']);
});

// ---- Tarea 3 · renombre «… Operadores» → «… Operaciones»: la consola acepta ambos nombres (alias) y la migración 028 renombra la base.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ReporteGerencias = createRequire(import.meta.url)(fileURLToPath(new URL('../../../reporte-gerencias-consola.js', import.meta.url)));
const VIEJO = 'Gerencia de Estrategia Comercial y Operadores', NUEVO = 'Gerencia de Estrategia Comercial y Operaciones';
const sembrarGerencia = (db, nombre) => {
  db.prepare("INSERT INTO procesos (id, campana_id, gerencia, seccion, proceso, fuente) VALUES ('pe1','c1',?, 'Sección Comercial','Proceso comercial','inventario')").run(nombre);
  db.prepare("INSERT INTO encuestados (id, campana_id, token, nombre, correo, gerencia, seccion, creado) VALUES ('e-ec','c1','tokenec012345678901','Elena Comercial','e@x.test',?, 'Sección Comercial','2026-11-01T10:00:00.000Z')").run(nombre);
  db.prepare("INSERT INTO estructura (campana_id, clave, area, gerencia, seccion, orden) VALUES ('c1','gerencia de estrategia comercial y operadores|seccion comercial','',?, 'Sección Comercial',1)").run(nombre);
};

test('Renombre: con el nombre ANTIGUO en la base, el alias lleva procesos y personas a la hoja «Estrategia Comercial» con el nombre nuevo, sin hoja extra', async () => {
  const e = await escenario(); sembrarGerencia(e.db, VIEJO);
  const r = await calcularReporteGerencias(e.env, camp, BLOQUES);
  const rep = ReporteGerencias.repartir(r);
  const hoja = rep.entradas.find(x => x.hoja === 'Estrategia Comercial');
  assert.equal(hoja.nombre, NUEVO); assert.deepEqual(hoja.procesos.map(p => p.id), ['pe1']);
  assert.deepEqual(rep.entradas.filter(x => x.extra), [], 'no hay hojas extra');
  assert.deepEqual(rep.sinHoja, [], 'ninguna persona queda sin hoja');
  const u = rep.usuarios.find(x => x.usuario === 'Elena Comercial'); assert.equal(u.gerenciaTxt, NUEVO);
  assert.equal(rep.nombreActual(VIEJO), NUEVO);
});

test('Renombre: con el nombre NUEVO en la base también cae en la misma hoja (antes y después de renombrarla desde la consola)', async () => {
  const e = await escenario(); sembrarGerencia(e.db, NUEVO);
  const rep = ReporteGerencias.repartir(await calcularReporteGerencias(e.env, camp, BLOQUES));
  assert.deepEqual(rep.entradas.find(x => x.hoja === 'Estrategia Comercial').procesos.map(p => p.id), ['pe1']);
  assert.equal(rep.entradas.filter(x => x.extra).length, 0); assert.deepEqual(rep.sinHoja, []);
});
