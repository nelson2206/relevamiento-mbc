// Reasignación automática de procesos a la gerencia y sección oficiales de quien los respondió (HU del 15/12/2026).
// Este archivo es la parte PURA: decide qué se mueve, qué se frena (stoppers) y cuánto cambia cada gerencia. No lee ni escribe la base.
// Reglas (tabla de la HU): la unidad es la fila proceso-subproceso (una fila de `procesos`). MBC (entrevista realizada) y las asignaciones sin respuesta nunca cuentan como respondedor.
// Supuestos (declarados en el plan): se mueve por GERENCIA (misma gerencia con otra sección = sin cambio); respondedores de una misma gerencia nueva pero secciones distintas → ST-02.
import { normal } from './comun.js';

export const STOPPERS = {
  'ST-01': 'Respondedores de gerencias distintas',
  'ST-02': 'Usuario con adscripción ambigua',
  'ST-03': 'Destino inexistente o inactivo',
  'ST-04': 'Colisión de duplicado',
  'ST-05': 'Conflicto con movimiento manual',
  'ST-06': 'Descuadre de totales',
  'ST-07': 'Completado sin responsable único'   // extensión a la HU: completado entre varias personas, ninguna lo completó sola
};
export const ROTULO = { movido: 'Movido', gerencia: 'Sin cambio (gerencia)', pendiente: 'Sin cambio / Pendiente', mbc: 'Sin cambio (completado por MBC)' };

const igual = (a, b) => normal(a) === normal(b);
const claveFila = p => [p.macroproceso, p.proceso, p.subproceso].map(normal).join('|');
const origenDe = p => ({ gerencia: p.gerencia_origen || p.gerencia, seccion: p.seccion_origen || p.seccion });

// Destino sugerido de ST-01: la gerencia con más respondedores; si hay empate, la del usuario que respondió primero (el que completó el proceso).
export function destinoSugerido(resps) {
  const cuenta = new Map();
  resps.forEach(r => { const k = normal(r.gerencia); if (!cuenta.has(k)) cuenta.set(k, { gerencia: r.gerencia, n: 0, secs: new Map() }); const c = cuenta.get(k); c.n++; c.secs.set(r.seccion, (c.secs.get(r.seccion) || 0) + 1); });
  const max = Math.max(...[...cuenta.values()].map(c => c.n));
  const empatadas = [...cuenta.values()].filter(c => c.n === max);
  const g = empatadas.length === 1 ? empatadas[0] : cuenta.get(normal(resps[0].gerencia));
  const sec = [...g.secs.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { gerencia: g.gerencia, seccion: sec };
}

// Reglas confirmadas por el responsable (16/12/2026). «Respondió» = COMPLETÓ el proceso (formulario completo de una persona, cobertura.persona().completo).
//   · Solo migra un proceso Completado por un usuario; «En curso» y «Sin iniciar» no migran. Completado por MBC se queda.
//   · Misma gerencia (aunque sea otra sección) → no se mueve. Otra gerencia → pasa a la gerencia y sección de quien lo completó.
//   · 2+ personas que completaron en gerencias distintas (ST-01) o secciones distintas (ST-02) → stopper; si coinciden en gerencia y sección → migra sin stopper.
//   · Completado pero ninguna persona lo completó sola (varias lo cubrieron entre todas) → ST-07 (extensión a la HU).
//   · Los que solo respondieron parcialmente (`otros`) no deciden nada: se informan junto a la migración.
// procesos: filas vigentes ya filtradas (sin fuera de alcance, «por relevar» ni «no vigentes»): {id, gerencia, seccion, gerencia_origen, seccion_origen, fijado, mbc, estado, macroproceso, proceso, subproceso}
// completaron / otros: Map proceso_id -> [{id, nombre, gerencia, seccion}] (completaron = formulario completo; otros = respondieron sin completar).
// catalogo: [{gerencia, secciones: [..]}] vigente · ambiguos: Set de ids de usuarios que figuran en dos secciones.
// todos: todas las filas de la campaña (para detectar colisiones ST-04); por defecto, `procesos`.
export function planificar({ procesos, completaron, otros = new Map(), catalogo, ambiguos = new Set(), todos }) {
  const hay = (g, s) => catalogo.some(c => igual(c.gerencia, g) && c.secciones.some(x => igual(x, s)));
  const existentes = todos || procesos;
  const migraciones = [], stoppers = [], sinCambio = [];
  const parar = (p, tipo, resps, sugerido, detalle) => stoppers.push({ proceso_id: p.id, tipo, respondedores: resps, otros_respondieron: otros.get(p.id) || [], destino_sugerido: sugerido || null, detalle: detalle || '' });
  const quedar = (p, rotulo) => sinCambio.push({ proceso_id: p.id, origen: ROTULO[rotulo], rotulo });

  procesos.forEach(p => {
    const comp = completaron.get(p.id) || [], parciales = otros.get(p.id) || [];
    let conocidos = []; try { conocidos = p.fijado_con ? JSON.parse(p.fijado_con) : []; } catch (e) { conocidos = []; }
    // En un proceso fijado a mano solo cuentan como conflicto (ST-05) quienes lo completaron DESPUÉS de fijarlo.
    const ajenos = comp.filter(r => r.gerencia && !igual(r.gerencia, p.gerencia) && !(p.fijado && conocidos.includes(r.id)));
    if (p.fijado) { if (ajenos.length) parar(p, 'ST-05', comp, null, 'Lo completó alguien de otra gerencia y el proceso está fijado a mano'); else quedar(p, 'gerencia'); return; }
    if (p.mbc) return quedar(p, 'mbc');
    if (p.estado !== 'Completado') return quedar(p, p.estado === 'Sin iniciar' && !parciales.length ? 'pendiente' : 'gerencia');
    if (!comp.length) return parar(p, 'ST-07', parciales, null, 'Está completado entre varias personas, pero ninguna lo completó sola');
    if (comp.some(r => !r.gerencia || !r.seccion || ambiguos.has(r.id))) return parar(p, 'ST-02', comp, null, 'Quien lo completó figura sin gerencia o sección, o en dos secciones');
    if (new Set(comp.map(r => normal(r.gerencia))).size > 1) return parar(p, 'ST-01', comp, destinoSugerido(comp), 'Lo completaron personas de gerencias distintas');
    if (!ajenos.length) return quedar(p, 'gerencia');
    if (new Set(comp.map(r => normal(r.seccion))).size > 1) return parar(p, 'ST-02', comp, null, 'Lo completaron personas de secciones distintas de la gerencia destino');
    const destino = { gerencia: comp[0].gerencia, seccion: comp[0].seccion };
    if (!hay(destino.gerencia, destino.seccion)) return parar(p, 'ST-03', comp, destino, 'La gerencia o sección destino no está en el catálogo vigente');
    const choque = existentes.find(x => x.id !== p.id && igual(x.gerencia, destino.gerencia) && claveFila(x) === claveFila(p));
    if (choque) return parar(p, 'ST-04', comp, destino, 'Ya existe el mismo proceso-subproceso en la gerencia destino');
    migraciones.push({ proceso_id: p.id, desde: { gerencia: p.gerencia, seccion: p.seccion }, hacia: destino, origen: origenDe(p), completo_por: comp.map(r => r.nombre), otros_respondieron: parciales.map(r => ({ nombre: r.nombre, gerencia: r.gerencia, seccion: r.seccion })) });
  });
  return { migraciones, stoppers, sinCambio };
}

// Rótulo de la columna «Gerencia de Origen (Inventario Anterior)» de un proceso ya ubicado. Siempre usa la gerencia del inventario anterior, no la intermedia (CA-16).
export function origenTxt(p, tieneRespuesta) {
  const o = origenDe(p);
  if (!igual(o.gerencia, p.gerencia)) return o.gerencia + ' · ' + o.seccion;
  if (p.mbc) return ROTULO.mbc;
  return tieneRespuesta || !(p.estado === 'Sin iniciar') ? ROTULO.gerencia : ROTULO.pendiente;
}

// Aplica movimientos sobre una copia de las filas (para simular antes de escribir). movs: [{proceso_id, hacia}]
export function simular(procesos, movs) {
  const m = new Map(movs.map(x => [x.proceso_id, x.hacia]));
  return procesos.map(p => (m.has(p.id) ? { ...p, gerencia: m.get(p.id).gerencia, seccion: m.get(p.id).seccion } : p));
}

// Indicadores por gerencia (vigentes, completados, pendientes, % de avance) y totales generales.
export function indicadores(procesos) {
  const por = new Map();
  procesos.forEach(p => {
    const k = normal(p.gerencia);
    if (!por.has(k)) por.set(k, { gerencia: p.gerencia, vigentes: 0, completados: 0, pendientes: 0, pct: 0 });
    const g = por.get(k); g.vigentes++; if (p.estado === 'Completado') g.completados++; else g.pendientes++;
  });
  por.forEach(g => { g.pct = g.vigentes ? Math.round((g.completados / g.vigentes) * 1000) / 10 : 0; });
  const total = { vigentes: procesos.length, completados: procesos.filter(p => p.estado === 'Completado').length };
  total.pendientes = total.vigentes - total.completados;
  return { gerencias: [...por.values()].sort((a, b) => a.gerencia.localeCompare(b.gerencia, 'es')), total };
}

// Vista previa: impacto por gerencia antes y después, y verificación CA-07 (los totales deben ser idénticos; si no, el lote NO se aplica: ST-06).
export function impacto(procesos, movs) {
  const antes = indicadores(procesos), despues = indicadores(simular(procesos, movs));
  const nombres = [...new Set([...antes.gerencias, ...despues.gerencias].map(g => g.gerencia))].sort((a, b) => a.localeCompare(b, 'es'));
  const f = (r, n) => r.gerencias.find(g => igual(g.gerencia, n)) || { vigentes: 0, completados: 0, pendientes: 0, pct: 0 };
  const filas = nombres.map(n => ({ gerencia: n, antes: f(antes, n), despues: f(despues, n) }));
  const cuadra = ['vigentes', 'completados', 'pendientes'].every(k => antes.total[k] === despues.total[k]) && despues.gerencias.reduce((s, g) => s + g.vigentes, 0) === despues.total.vigentes;
  return { filas, total_antes: antes.total, total_despues: despues.total, cuadra };
}
