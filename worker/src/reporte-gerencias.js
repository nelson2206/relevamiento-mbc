// Datos del «Reporte de avance por gerencia» (v4): una fila por proceso, por usuario y por observación. El libro de Excel lo arma la consola con estos datos.
// Solo lectura y nunca trae textos de respuestas, PIN, claves ni correos. Reglas en docs/REPORTE-gerencias.md.
//   · Estado del proceso = estado de cobertura.js (la regla del panel y la consola): respondido → Completado, en_curso → En curso, sin_cobertura → Sin iniciar.
//     «Completado por MBC» = el equipo marcó la entrevista como realizada (procesos.entrevista='realizada', pestaña Entrevistas → «Completar procesos»): también es Completado
//     (no es validación ni información nueva) y figura MBC como realizador (`por_mbc`). Solo toca este reporte: la cobertura, el panel y la trazabilidad no cambian.
//   · Los procesos «no vigentes» (solo hay marcas «ya no se hace») y los fuera de alcance no figuran en las tablas.
//   · Los marcadores «Procesos de la sección … (por relevar)» creados por el consultor se excluyen de todo (tablas, observados y conteos por usuario) MIENTRAS NADIE LOS HAYA LLENADO.
//     «Llenado por usuarios» = la regla de cobertura.js: estado `en_curso` (alguien respondió al menos una pregunta) o `respondido` (completo). Un marcador llenado es un proceso más:
//     entra a tablas, observados y conteos por usuario con su estado, usuarios, origen y puntos pendientes normales, y figura con la marca «por relevar» en su origen.
//     Si además tiene la marca de entrevista realizada, aplica la regla de MBC de siempre (Completado por MBC). Un marcador SIN llenado sigue fuera aunque tenga esa marca.
import { ahora, normal } from './comun.js';
import { cargarBase, LIMA } from './embudo-areas.js';
import { conjuntoPersonas } from './embudo.js';
import { preguntaRespondida } from './cobertura.js';
import { esPorRelevar, ESTADO_PROCESO, personasPorProceso } from './procesos-vigentes.js';
import { origenTxt } from './reasignacion.js';
export { esPorRelevar, ESTADO_PROCESO };

// Fecha en hora de Lima: AAAA-MM-DD, o con hora (AAAA-MM-DD HH:MM) si `conHora`. Vacío si no hay fecha.
const fechaLimaCorte = (iso, conHora) => { const t = Date.parse(iso); if (!iso || isNaN(t)) return ''; const s = new Date(t - LIMA).toISOString().replace('T', ' '); return conHora ? s.slice(0, 16) : s.slice(0, 10); };

export const ORIGEN_TXT = { inventario: 'Inventario anterior', nuevo: 'Agregado en la encuesta', gerente: 'Agregado por el gerente', consultor: 'Agregado por el consultor' };
// Un marcador «por relevar» que los usuarios sí llenaron: su origen sigue empezando por «Agregado por el consultor» (los conteos del Resumen leen ese inicio).
export const SUFIJO_POR_RELEVAR = ' · marcador «por relevar»';
export const origenDe = p => (ORIGEN_TXT[p.fuente] || p.fuente) + (esPorRelevar(p) ? SUFIJO_POR_RELEVAR : '');
export const TIPO_OBSERVACION = { no_existe: 'Ya no se hace', no_participo: 'Existe, pero no participo' };

const unicos = lista => [...new Set(lista)];
const PREG_ANTES = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'];   // mismo formato anterior que cobertura.js
export async function calcularReporteGerencias(env, camp, bloques) {
  const base = await cargarBase(env, camp, bloques);
  const procesos = (await env.DB.prepare(
    'SELECT id, codigo, gerencia, seccion, gerencia_origen, seccion_origen, fijado, macroproceso, proceso, subproceso, fuente, creado_por, fuera_alcance, entrevista, validacion FROM procesos WHERE campana_id=? ORDER BY gerencia, seccion, orden, proceso, subproceso'
  ).bind(camp.id).all()).results;
  const { enc, revs, resp, asig, cobertura } = base;
  // Nomenclatura corta de cada punto: P<número de pregunta>.<número de punto> (P1.4 = punto 4 de la pregunta 1). La pregunta es el orden del bloque en la encuesta.
  const leyenda = bloques.flatMap((b, i) => b.puntos.map((p, j) => ({ id: p[0], codigo: `P${i + 1}.${j + 1}`, etiqueta: p[1] || p[0] })));
  const punto = new Map(leyenda.map(x => [x.id, x]));
  const nombre = new Map(enc.map(e => [e.id, e.nombre]));
  const nom = id => nombre.get(id) || '';

  const enAlcance = procesos.filter(p => !p.fuera_alcance);
  // Marcadores «por relevar»: los que los usuarios llenaron (cobertura en_curso o respondido) son procesos reales; los demás se excluyen.
  const llenado = id => { const e = cobertura(id).estado; return e === 'en_curso' || e === 'respondido'; };
  const marcadores = enAlcance.filter(esPorRelevar);
  const relevar = new Set(marcadores.filter(p => !llenado(p.id)).map(p => p.id));          // sin llenar: excluidos
  const incluidosRelevar = marcadores.filter(p => !relevar.has(p.id));                       // llenados por usuarios: cuentan
  const reales = enAlcance.filter(p => !relevar.has(p.id));

  // Quién respondió cada proceso (en el orden en que respondió) y quién lo tiene asignado por el equipo.
  const respondieron = new Map();
  resp.filter(preguntaRespondida).sort((a, b) => String(a.actualizado).localeCompare(String(b.actualizado))).forEach(r => {
    if (!respondieron.has(r.proceso_id)) respondieron.set(r.proceso_id, []);
    respondieron.get(r.proceso_id).push(r.encuestado_id);
  });
  // «Participo» (lo que el reporte llama «asignado»): la persona dijo que el proceso sigue vigente (con o sin cambios) o lo eligió ella con el buscador.
  const participan = new Map();
  const sumar = (m, pid, eid) => { if (!m.has(pid)) m.set(pid, new Set()); m.get(pid).add(eid); };
  revs.forEach(r => { if (r.estado === 'vigente' || r.estado === 'cambio') sumar(participan, r.proceso_id, r.encuestado_id); });
  asig.forEach(a => { if (a.origen === 'encuestado') sumar(participan, a.proceso_id, a.encuestado_id); });

  const { completaron, otros } = personasPorProceso(base);
  const stAbiertos = await abiertosPorProceso(env, camp.id);
  const filas = [];
  reales.forEach(p => {
    const cb = cobertura(p.id);
    if (cb.estado === 'no_vigente') return;   // nadie lo hace: fuera de vigentes
    // «Completado por MBC»: el equipo marcó la entrevista como realizada. Cuenta como Completado (no como validado ni como información nueva) y figura MBC como realizador.
    const porMbc = p.entrevista === 'realizada';
    const estado = cb.estado === 'respondido' || porMbc ? ESTADO_PROCESO.respondido : ESTADO_PROCESO[cb.estado];
    const quienes = unicos(respondieron.get(p.id) || []).map(nom).filter(Boolean);
    const pendientes = estado === 'En curso' ? cobertura.faltantes(p.id) : [];   // solo los «En curso» traen puntos pendientes; en «Sin iniciar» no hay nada que listar
    filas.push({
      id: p.id, codigo: p.codigo, gerencia: p.gerencia, seccion: p.seccion, proceso: p.proceso, subproceso: p.subproceso,
      fuente: p.fuente, origen: origenDe(p), por_relevar: esPorRelevar(p) ? 1 : 0, estado, por_mbc: porMbc ? 1 : 0, validado: p.validacion === 'validado' ? 1 : 0,
      respondieron: quienes,
      // Trazabilidad de la reasignación: de dónde viene, quién lo completó y quiénes respondieron desde otras gerencias (solo información).
      gerencia_origen: p.gerencia_origen || p.gerencia, seccion_origen: p.seccion_origen || p.seccion, fijado: p.fijado ? 1 : 0,
      migrado: (p.gerencia_origen || p.gerencia) !== p.gerencia ? 1 : 0,
      origen_txt: origenTxt({ ...p, mbc: porMbc, estado }, quienes.length > 0),
      completo_por: (completaron.get(p.id) || []).map(x => x.nombre),
      otros_respondieron: (otros.get(p.id) || []).filter(x => normal(x.gerencia) !== normal(p.gerencia)).map(x => ({ nombre: x.nombre, gerencia: x.gerencia, seccion: x.seccion })),
      stopper_abierto: stAbiertos.get(p.id) || '',
      participan: [...(participan.get(p.id) || [])].map(nom).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es')),
      // Solo los procesos con avance traen sus puntos pendientes; en «Sin iniciar» no hay nada que listar.
      puntos_pendientes: pendientes.map(k => ({ id: k, codigo: punto.get(k).codigo, etiqueta: punto.get(k).etiqueta })),
      // Respuestas en el formato anterior (q1…q6) sin ningún punto cubierto: no hay checklist, así que no se puede decir qué falta de verdad.
      formato_anterior: pendientes.length === leyenda.length && resp.some(r => r.proceso_id === p.id && PREG_ANTES.includes(r.pregunta) && preguntaRespondida(r))
    });
  });

  // Observados: «ya no se hace» y «existe, pero no participo», una fila por proceso y tipo (los «ya no se hace» pueden seguir vigentes si otra persona lo tomó).
  const porProceso = new Map(reales.map(p => [p.id, p]));
  const obs = new Map();
  revs.forEach(r => {
    const tipo = TIPO_OBSERVACION[r.estado], p = porProceso.get(r.proceso_id);
    if (!tipo || !p) return;
    const k = r.proceso_id + '|' + r.estado;
    if (!obs.has(k)) obs.set(k, { gerencia: p.gerencia, seccion: p.seccion, proceso: p.proceso, subproceso: p.subproceso, tipo, origen: origenDe(p), usuarios: [] });
    obs.get(k).usuarios.push(nom(r.encuestado_id));
  });
  const observados = [...obs.values()].map(o => ({ ...o, usuarios: unicos(o.usuarios.filter(Boolean)).sort((a, b) => a.localeCompare(b, 'es')) }))
    .sort((a, b) => a.gerencia.localeCompare(b.gerencia, 'es') || a.seccion.localeCompare(b.seccion, 'es') || a.proceso.localeCompare(b.proceso, 'es') || a.tipo.localeCompare(b.tipo, 'es'));

  // Usuarios: los conteos salen de la regla de participación de la trazabilidad. Se retiran de la lista solo los marcadores «por relevar» SIN llenar; los llenados vuelven a contarse.
  const personas = await conjuntoPersonas(env, camp, bloques, [], { ...base, procs: base.procs.filter(p => !relevar.has(p.id)) });
  const usuarios = personas.map(r => ({
    gerencia: r.gerencia, seccion: r.seccion, usuario: r.persona_nombre, iniciados: r.n_iniciados, completados: r.n_terminados, pendientes: r.n_procesos - r.n_terminados,
    ultima_actividad: fechaLimaCorte(r.f_ultima_actividad), encuesta_terminada: r.estado === 'enviado' ? 'SÍ' : 'NO'
  })).sort((a, b) => a.gerencia.localeCompare(b.gerencia, 'es') || a.seccion.localeCompare(b.seccion, 'es') || a.usuario.localeCompare(b.usuario, 'es'));

  const corte = ahora();
  return {
    ok: true, generado: corte, corte: fechaLimaCorte(corte, true), campana: { id: camp.id, nombre: camp.nombre },
    procesos: filas, stoppers_abiertos: [...stAbiertos.values()].length, hojas: await nombresHoja(env, camp.id), bitacora: await bitacoraReporte(env, camp.id, filas), usuarios, observados, leyenda_puntos: leyenda,
    // por_relevar / por_relevar_completados: marcadores EXCLUIDOS (sin llenar; por definición ninguno está completado). incluidos_*: marcadores llenados por usuarios, ya dentro de `procesos`.
    excluidos: {
      por_relevar: relevar.size, por_relevar_completados: [...relevar].filter(id => cobertura(id).estado === 'respondido').length,
      incluidos_por_relevar: incluidosRelevar.length, incluidos_por_relevar_completados: incluidosRelevar.filter(p => cobertura(p.id).estado === 'respondido').length
    }
  };
}

// Stoppers abiertos por proceso (tipo) y nombres de hoja del Excel por gerencia (CA-23). Tablas de migracion-028.sql.
async function abiertosPorProceso(env, campId) {
  const r = (await env.DB.prepare("SELECT proceso_id, tipo FROM stoppers WHERE campana_id=? AND estado='abierto'").bind(campId).all()).results;
  return new Map(r.map(x => [x.proceso_id, x.tipo]));
}
async function nombresHoja(env, campId) {
  return Object.fromEntries((await env.DB.prepare('SELECT gerencia, nombre_hoja FROM gerencias_hoja WHERE campana_id=? AND nombre_hoja<>\'\'').bind(campId).all()).results.map(x => [x.gerencia, x.nombre_hoja]));
}
// Bitácora de migraciones para la hoja del Excel (CA-26): una fila por evento, con el estado actual del proceso. Sin textos de respuestas.
const CRITERIO = { auto: 'Automático', stopper: 'Stopper resuelto', manual: 'Manual', liberar: 'Liberar movimiento', deshacer: 'Deshacer', renombre: 'Cambio de nombre' };
async function bitacoraReporte(env, campId, filas) {
  const estado = new Map(filas.map(f => [f.id, f.estado]));
  const r = (await env.DB.prepare('SELECT b.*, p.codigo, p.proceso, p.subproceso FROM reasignacion_bitacora b LEFT JOIN procesos p ON p.id=b.proceso_id WHERE b.campana_id=? ORDER BY b.creado, b.rowid').bind(campId).all()).results;
  return r.map((x, i) => ({
    n: i + 1, proceso: x.proceso || '', subproceso: x.subproceso || '', estado: estado.get(x.proceso_id) || '',
    gerencia_origen: x.gerencia_origen, seccion_origen: x.seccion_origen, gerencia_actual: x.gerencia_destino, seccion_actual: x.seccion_destino,
    respondio: x.respondedores, criterio: CRITERIO[x.tipo] || x.tipo, deshecho: x.deshecho ? 1 : 0, motivo: x.motivo, usuario: x.actor_nombre, fecha: fechaLimaCorte(x.creado, true)
  }));
}
