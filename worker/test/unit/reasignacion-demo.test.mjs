// La campaña de demostración de la reasignación (test/reasignacion/semilla.mjs) se comporta como dice cada fila de la HU. Usa los BLOQUES reales de la encuesta por la ruta del administrador.
//   node --test test/unit/reasignacion-demo.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { construirSemilla, CAMPANA, GCOM, GFIN } from '../reasignacion/semilla.mjs';
import { entorno } from './embudo-ayuda.mjs';

function montar() { const e = entorno(), { sql, esperado, CASOS } = construirSemilla(); sql.forEach(s => e.db.exec(s)); return { e, esperado, CASOS }; }
const url = r => `/a/reasignacion/${r}${r.includes('?') ? '&' : '?'}campana_id=${CAMPANA}`;

test('Vista previa: 3 migraciones, 7 stoppers (uno de cada caso) y los totales cuadran', async () => {
  const { e, esperado } = montar(), v = await e.admin('GET', url('vista-previa'));
  assert.equal(v.status, 200); assert.equal(v.cuadra, true);
  assert.deepEqual(v.migraciones.map(m => m.codigo).sort(), esperado.migraciones.map(x => x.cod).sort());
  assert.deepEqual(Object.fromEntries(v.stoppers.map(s => [s.codigo, s.tipo])), Object.fromEntries(esperado.stoppers.map(x => [x.cod, x.valor])));
  const destino = Object.fromEntries(v.migraciones.map(m => [m.codigo, m.hacia.gerencia]));
  esperado.migraciones.forEach(x => assert.equal(destino[x.cod], x.valor, x.cod));
  assert.equal(v.impacto.total_antes.vigentes, esperado.totalProcesos); assert.deepEqual(v.impacto.total_antes, v.impacto.total_despues);
});

test('Los destinos sugeridos de ST-01 y la información extra de RE-02 son los de la HU', async () => {
  const { e, CASOS } = montar(), v = await e.admin('GET', url('vista-previa'));
  CASOS.filter(c => c.sugerido).forEach(c => assert.equal(v.stoppers.find(s => s.codigo === c.cod).destino_sugerido.gerencia, c.sugerido, c.cod));
  const re02 = v.migraciones.find(m => m.codigo === 'RE-02');
  assert.deepEqual(re02.completo_por, ['Luis Soto']); assert.deepEqual(re02.otros_respondieron.map(x => x.nombre).sort(), ['Carla Lara', 'Nora Cruz']);
});

test('Aplicar y volver a aplicar: 3 reubicados, 7 stoppers abiertos, nada nuevo en la segunda corrida; el reporte los refleja', async () => {
  const { e, esperado } = montar();
  const a = await e.admin('POST', '/a/reasignacion/aplicar', { campana_id: CAMPANA });
  assert.deepEqual([a.reasignados, a.stoppers_abiertos], [3, 7]);
  const b = await e.admin('POST', '/a/reasignacion/aplicar', { campana_id: CAMPANA }); assert.deepEqual([b.reasignados, b.stoppers_nuevos], [0, 0]);
  const rep = await e.admin('GET', `/a/embudo/reporte-gerencias?campana_id=${CAMPANA}`), p = cod => rep.procesos.find(x => x.codigo === cod);
  assert.equal(p('RE-01').gerencia, GCOM); assert.equal(p('RE-01').gerencia_origen, 'Gerencia de Ventas'); assert.equal(p('RE-01').migrado, 1);
  assert.equal(p('ST-01a').stopper_abierto, 'ST-01'); assert.equal(rep.stoppers_abiertos, 7);
  assert.equal(p('RE-05').origen_txt, 'Sin cambio (completado por MBC)');
  assert.equal(rep.bitacora.length, 3); assert.equal(esperado.migraciones.length, 3);
});

test('Resolver ST-01a aceptando el sugerido y renombrar la gerencia de Compras deja todo consistente', async () => {
  const { e } = montar(); await e.admin('POST', '/a/reasignacion/aplicar', { campana_id: CAMPANA });
  const st = (await e.admin('GET', url('stoppers?estado=abierto'))).stoppers.find(s => s.codigo === 'ST-01a');
  const r = await e.admin('POST', '/a/reasignacion/stoppers/resolver', { campana_id: CAMPANA, ids: [st.id], accion: 'sugerido', motivo: 'Lo lidera Compras' }); assert.equal(r.resueltos, 1);
  const nuevo = 'Gerencia de Compras y Abastecimiento';
  assert.equal((await e.admin('POST', '/a/reasignacion/renombrar', { campana_id: CAMPANA, tipo: 'gerencia', gerencia: GCOM, nuevo })).status, 200);
  const rep = await e.admin('GET', `/a/embudo/reporte-gerencias?campana_id=${CAMPANA}`);
  assert.equal(rep.procesos.find(x => x.codigo === 'ST-01a').gerencia, nuevo); assert.equal(rep.procesos.find(x => x.codigo === 'RE-01').gerencia, nuevo);
  assert.equal(rep.stoppers_abiertos, 6); assert.ok(!rep.procesos.some(x => x.gerencia === GCOM));
  assert.equal(e.db.prepare("SELECT alcance FROM supervisores WHERE campana_id=?").get(CAMPANA).alcance.includes(nuevo), true);
});
