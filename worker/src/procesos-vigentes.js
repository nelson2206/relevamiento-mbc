// Base común del reporte por gerencia y de la reasignación: qué procesos son «vigentes», su estado y quién los completó.
// Función pura sobre lo que devuelve cargarBase (embudo-areas.js); no toca la base.
import { normal } from './comun.js';
import { preguntaRespondida } from './cobertura.js';

export const ESTADO_PROCESO = { respondido: 'Completado', en_curso: 'En curso', sin_cobertura: 'Sin iniciar' };

// «Procesos de la sección X (por relevar)»: marcador que crea el equipo del proyecto, no un proceso real. Se compara sin tildes ni mayúsculas.
export const esPorRelevar = p => p.fuente === 'consultor' && [p.proceso, p.subproceso].some(t => /^procesos de la seccion\b.*\(por relevar\)\s*$/.test(normal(t)));

// Quién respondió cada proceso (en el orden en que respondió) separado en: completaron (formulario completo de esa persona, cobertura.persona().completo)
// y otros (respondieron sin completar). Solo cuentan personas con una pregunta respondida: validar un campo de la matriz no las vuelve responsables.
// Devuelve Maps proceso_id -> [{id, nombre, gerencia, seccion}].
export function personasPorProceso(base) {
  const { enc, resp, cobertura } = base;
  const persona = new Map(enc.map(e => [e.id, { id: e.id, nombre: e.nombre, gerencia: e.gerencia, seccion: e.seccion }]));
  const orden = new Map();
  resp.filter(preguntaRespondida).sort((a, b) => String(a.actualizado).localeCompare(String(b.actualizado))).forEach(r => {
    if (!orden.has(r.proceso_id)) orden.set(r.proceso_id, []);
    const l = orden.get(r.proceso_id); if (!l.includes(r.encuestado_id)) l.push(r.encuestado_id);
  });
  const completaron = new Map(), otros = new Map();
  orden.forEach((ids, pid) => {
    ids.forEach(eid => {
      const p = persona.get(eid); if (!p) return;
      const mapa = cobertura.persona(pid, eid).completo ? completaron : otros;
      if (!mapa.has(pid)) mapa.set(pid, []);
      mapa.get(pid).push(p);
    });
  });
  return { completaron, otros };
}

// Filas vigentes de la campaña con su estado, listas para planificar y para el reporte. `filas` = filas de `procesos` con
// id, gerencia, seccion, gerencia_origen, seccion_origen, fijado, macroproceso, proceso, subproceso, fuente, fuera_alcance, entrevista.
export function procesosVigentes(filas, cobertura) {
  return filas.filter(p => !p.fuera_alcance && !esPorRelevar(p)).map(p => {
    const cb = cobertura(p.id);
    if (cb.estado === 'no_vigente') return null;
    const mbc = p.entrevista === 'realizada';
    return { ...p, mbc, estado: cb.estado === 'respondido' || mbc ? ESTADO_PROCESO.respondido : ESTADO_PROCESO[cb.estado] };
  }).filter(Boolean);
}
