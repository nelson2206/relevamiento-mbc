// Reasignación de procesos (HU del 15/12/2026): lectura de datos, vista previa, aplicar, stoppers, movimiento manual, deshacer y renombrar.
// La decisión vive en reasignacion.js (pura); aquí solo se lee la base y se escribe con env.DB.batch (atómico). Solo se invoca desde /a/* (administrador MBC).
import { ahora, uid, normal, txt, HttpError } from './comun.js';
import { cargarBase, LIMA } from './embudo-areas.js';
import { areasDeEstructura, crearEstructura } from './estructura.js';
import { procesosVigentes, personasPorProceso } from './procesos-vigentes.js';
import { planificar, impacto, STOPPERS } from './reasignacion.js';

export const ACTOR = 'Administrador MBC';   // la consola entra con un solo código de administrador: no hay nombre de persona
const igual = (a, b) => normal(a) === normal(b);
const COLS = 'id, codigo, gerencia, seccion, gerencia_origen, seccion_origen, fijado, fijado_con, macroproceso, proceso, subproceso, fuente, fuera_alcance, entrevista';
const fechaLima = iso => { const t = Date.parse(iso); return iso && !isNaN(t) ? new Date(t - LIMA).toISOString().replace('T', ' ').slice(0, 19) : ''; };

// Catálogo vigente de gerencias y secciones: el esqueleto de la campaña si existe; si no, lo que tienen procesos y personas.
function catalogoDe(estructura, filas, enc) {
  if (estructura.length) return areasDeEstructura(estructura);
  const m = new Map();
  [...filas, ...enc].forEach(x => { if (!normal(x.gerencia) || !normal(x.seccion)) return; const k = normal(x.gerencia); if (!m.has(k)) m.set(k, { gerencia: x.gerencia, secciones: [] }); const c = m.get(k); if (!c.secciones.some(s => igual(s, x.seccion))) c.secciones.push(x.seccion); });
  return [...m.values()];
}

export async function cargarEstado(env, camp, bloques) {
  const base = await cargarBase(env, camp, bloques);
  const filas = (await env.DB.prepare(`SELECT ${COLS} FROM procesos WHERE campana_id=?`).bind(camp.id).all()).results;
  const vigentes = procesosVigentes(filas, base.cobertura);
  const { completaron, otros } = personasPorProceso(base);
  // Usuario que figura en dos secciones (mismo nombre en secciones distintas): adscripción ambigua (ST-02).
  const porNombre = new Map();
  base.enc.forEach(e => { const k = normal(e.nombre); if (!porNombre.has(k)) porNombre.set(k, []); porNombre.get(k).push(e); });
  const ambiguos = new Set();
  porNombre.forEach(l => { if (new Set(l.map(e => normal(e.gerencia) + '|' + normal(e.seccion))).size > 1) l.forEach(e => ambiguos.add(e.id)); });
  return { base, filas, vigentes, completaron, otros, ambiguos, catalogo: catalogoDe(base.estructura, filas, base.enc) };
}

const planDe = e => planificar({ procesos: e.vigentes, completaron: e.completaron, otros: e.otros, catalogo: e.catalogo, ambiguos: e.ambiguos, todos: e.filas });
const nombreProc = p => [p.proceso, p.subproceso].filter(Boolean).join(' › ');
const detalleProc = (e, id) => { const p = e.filas.find(x => x.id === id) || {}; return { proceso_id: id, codigo: p.codigo || '', proceso: p.proceso || '', subproceso: p.subproceso || '', gerencia: p.gerencia || '', seccion: p.seccion || '' }; };

// Vista previa: migraciones propuestas, stoppers (nuevos y ya abiertos) e impacto por gerencia antes y después. No escribe nada (CA-08).
export async function vistaPrevia(env, camp, bloques) {
  const e = await cargarEstado(env, camp, bloques), plan = planDe(e);
  const imp = impacto(e.vigentes, plan.migraciones);
  return {
    ok: true, campana: camp.id, cuadra: imp.cuadra, impacto: imp,
    migraciones: plan.migraciones.map(m => ({ ...detalleProc(e, m.proceso_id), ...m })),
    stoppers: plan.stoppers.map(s => ({ ...detalleProc(e, s.proceso_id), ...s, tipo_txt: STOPPERS[s.tipo] })),
    abiertos: (await env.DB.prepare("SELECT COUNT(*) AS n FROM stoppers WHERE campana_id=? AND estado='abierto'").bind(camp.id).first()).n
  };
}

const sqlMover = env => env.DB.prepare(`UPDATE procesos SET
  gerencia_origen=CASE WHEN gerencia_origen='' THEN gerencia ELSE gerencia_origen END, seccion_origen=CASE WHEN seccion_origen='' THEN seccion ELSE seccion_origen END,
  matriz=CASE WHEN json_valid(matriz) AND json_extract(matriz,'$.gerencia') IS NOT NULL THEN json_set(matriz,'$.gerencia',?1,'$.seccion',?2) ELSE matriz END,
  gerencia=?1, seccion=?2, fijado=?3, fijado_con=?4 WHERE id=?5 AND campana_id=?6`);
const conocidos = (e, id) => JSON.stringify((e.completaron.get(id) || []).map(x => x.id));   // quiénes ya habían completado al fijar
const sqlBitacora = env => env.DB.prepare('INSERT INTO reasignacion_bitacora (id, campana_id, lote_id, tipo, proceso_id, gerencia_origen, seccion_origen, gerencia_destino, seccion_destino, respondedores, motivo, actor_nombre, creado) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
const evento = (env, camp, lote, tipo, p, hacia, quienes, motivo, t) => sqlBitacora(env).bind(uid(), camp.id, lote, tipo, p.id, p.gerencia, p.seccion, hacia.gerencia, hacia.seccion, (quienes || []).join('; '), motivo || '', ACTOR, t);

// Ejecuta la reasignación automática. Si los totales no cuadran (CA-07) NO aplica el lote y abre ST-06. Idempotente (CA-06): solo UPDATE de lo que cambia.
export async function aplicar(env, camp, bloques) {
  const e = await cargarEstado(env, camp, bloques), plan = planDe(e), imp = impacto(e.vigentes, plan.migraciones), t = ahora(), lote = uid();
  if (!imp.cuadra) {
    const ya = await env.DB.prepare("SELECT id FROM stoppers WHERE campana_id=? AND tipo='ST-06' AND estado='abierto'").bind(camp.id).first();
    if (!ya) await env.DB.prepare("INSERT INTO stoppers (id, campana_id, tipo, proceso_id, detectado) VALUES (?,?,'ST-06','',?)").bind(uid(), camp.id, t).run();
    return { ok: true, aplicado: false, motivo: 'Los totales no cuadran después de simular el lote: no se aplicó nada (ST-06).', impacto: imp };
  }
  const st = [];
  const por = new Map(e.filas.map(p => [p.id, p]));
  plan.migraciones.forEach(m => {
    const p = por.get(m.proceso_id);
    st.push(sqlMover(env).bind(m.hacia.gerencia, m.hacia.seccion, 0, '', p.id, camp.id));
    st.push(evento(env, camp, lote, 'auto', p, m.hacia, m.completo_por, '', t));
  });
  // Stoppers: los nuevos se abren; los que ya estaban abiertos y siguen aplicando se actualizan; los que dejaron de aplicar se cierran solos.
  const abiertos = (await env.DB.prepare("SELECT id, proceso_id, tipo FROM stoppers WHERE campana_id=? AND estado='abierto' AND proceso_id<>''").bind(camp.id).all()).results;
  const vigenteTipo = new Map(plan.stoppers.map(s => [s.proceso_id, s.tipo]));
  let nuevos = 0;
  abiertos.forEach(a => { if (vigenteTipo.get(a.proceso_id) !== a.tipo) st.push(env.DB.prepare("UPDATE stoppers SET estado='resuelto', resuelto=?, resolucion='ya_no_aplica', motivo='Dejó de aplicar en una nueva ejecución', actor_nombre=? WHERE id=?").bind(t, ACTOR, a.id)); });
  plan.stoppers.forEach(s => {
    const json = x => JSON.stringify(x || []);
    const ya = abiertos.find(a => a.proceso_id === s.proceso_id && a.tipo === s.tipo);
    const resp = json([...s.respondedores.map(r => ({ ...r, rol: 'completó' })), ...(s.otros_respondieron || []).map(r => ({ ...r, rol: 'respondió' }))]);
    if (ya) st.push(env.DB.prepare('UPDATE stoppers SET respondedores=?, destino_sugerido=? WHERE id=?').bind(resp, s.destino_sugerido ? JSON.stringify(s.destino_sugerido) : '', ya.id));
    else { nuevos++; st.push(env.DB.prepare('INSERT INTO stoppers (id, campana_id, tipo, proceso_id, respondedores, destino_sugerido, detectado) VALUES (?,?,?,?,?,?,?)').bind(uid(), camp.id, s.tipo, s.proceso_id, resp, s.destino_sugerido ? JSON.stringify(s.destino_sugerido) : '', t)); }
  });
  if (st.length) await env.DB.batch(st);
  const abiertosHoy = (await env.DB.prepare("SELECT COUNT(*) AS n FROM stoppers WHERE campana_id=? AND estado='abierto'").bind(camp.id).first()).n;
  return { ok: true, aplicado: true, lote, reasignados: plan.migraciones.length, stoppers_nuevos: nuevos, stoppers_abiertos: abiertosHoy, impacto: imp,
    aviso: `Se reasignaron ${plan.migraciones.length} procesos y hay ${abiertosHoy} stoppers abiertos.` };
}

export async function listarStoppers(env, campId, estado) {
  const filtro = estado === 'abierto' || estado === 'resuelto' ? ' AND s.estado=?' : '';
  const r = (await env.DB.prepare(`SELECT s.*, p.codigo, p.proceso, p.subproceso, p.gerencia, p.seccion FROM stoppers s LEFT JOIN procesos p ON p.id=s.proceso_id WHERE s.campana_id=?${filtro} ORDER BY s.estado, s.detectado DESC`)
    .bind(...(filtro ? [campId, estado] : [campId])).all()).results;
  const j = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (e) { return d; } };
  return r.map(s => ({ ...s, tipo_txt: STOPPERS[s.tipo] || s.tipo, respondedores: j(s.respondedores, []), destino_sugerido: j(s.destino_sugerido, null), detectado_lima: fechaLima(s.detectado), resuelto_lima: fechaLima(s.resuelto) }));
}

// Valida el destino contra el catálogo y devuelve {gerencia, seccion} con los nombres tal como están guardados. Con `crear`, crea la sección nueva en la gerencia (CA-29).
async function destinoValido(env, e, camp, g, s, crear) {
  g = txt(g, 150); s = txt(s, 150);
  if (!g || !s) throw new HttpError(400, 'Elige la gerencia y la sección de destino');
  const ger = e.catalogo.find(c => igual(c.gerencia, g));
  if (!ger) throw new HttpError(404, 'La gerencia de destino no existe en el catálogo vigente');
  const sec = ger.secciones.find(x => igual(x, s));
  if (sec) return { gerencia: ger.gerencia, seccion: sec };
  if (!crear) throw new HttpError(404, 'La sección de destino no existe. Marca «crear sección nueva» si quieres crearla.');
  await crearEstructura(env, camp.id, ger.gerencia, s);
  return { gerencia: ger.gerencia, seccion: s };
}
const motivoDe = b => { const m = txt(b && b.motivo, 300); if (!m) throw new HttpError(400, 'Escribe el motivo'); return m; };
const ids = (b, max = 500) => { const l = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(x => txt(x, 60)).filter(Boolean))].slice(0, max); if (!l.length) throw new HttpError(400, 'Elige al menos un proceso'); return l; };

// Mueve a mano uno o varios procesos a otra sección o gerencia (CA-14…CA-19). Quedan «fijados». Con vista_previa solo calcula el impacto.
export async function moverProcesos(env, camp, bloques, b) {
  const lista = ids(b), e = await cargarEstado(env, camp, bloques), por = new Map(e.filas.map(p => [p.id, p]));
  const faltan = lista.filter(id => !por.has(id)); if (faltan.length) throw new HttpError(404, 'Hay procesos que no existen en esta campaña');
  const previa = b.vista_previa === true;
  const destino = await destinoValido(env, e, camp, b.gerencia, b.seccion, !previa && b.crear_seccion === true).catch(err => { if (previa && b.crear_seccion === true && err.status === 404) return { gerencia: txt(b.gerencia, 150), seccion: txt(b.seccion, 150) }; throw err; });
  const movs = lista.map(id => ({ proceso_id: id, hacia: destino })).filter(m => { const p = por.get(m.proceso_id); return !igual(p.gerencia, destino.gerencia) || !igual(p.seccion, destino.seccion); });
  // ST-04: no se mueve si ya existe el mismo proceso-subproceso en la gerencia destino.
  const clave = p => [p.macroproceso, p.proceso, p.subproceso].map(normal).join('|');
  const choques = movs.filter(m => !igual(por.get(m.proceso_id).gerencia, destino.gerencia) && e.filas.some(x => x.id !== m.proceso_id && igual(x.gerencia, destino.gerencia) && clave(x) === clave(por.get(m.proceso_id))));
  if (choques.length) throw new HttpError(409, 'Ya existe el mismo proceso en la gerencia destino (ST-04): ' + choques.map(m => nombreProc(por.get(m.proceso_id))).slice(0, 3).join(', '));
  const imp = impacto(e.vigentes, movs);
  if (previa) return { ok: true, vista_previa: true, destino, movimientos: movs.length, impacto: imp };
  const motivo = motivoDe(b), t = ahora(), lote = uid();
  if (!imp.cuadra) throw new HttpError(409, 'Los totales no cuadran después del movimiento: no se aplicó (ST-06).');
  const st = [];
  lista.forEach(id => { const p = por.get(id); st.push(sqlMover(env).bind(destino.gerencia, destino.seccion, 1, conocidos(e, id), id, camp.id)); st.push(evento(env, camp, lote, 'manual', p, destino, [], motivo, t)); });
  await env.DB.batch(st);
  return { ok: true, movidos: lista.length, destino, impacto: imp };
}

export async function liberarProcesos(env, camp, b) {
  const lista = ids(b), t = ahora(), lote = uid(), motivo = txt(b.motivo, 300) || 'Liberar movimiento';
  const filas = (await env.DB.prepare(`SELECT id, gerencia, seccion FROM procesos WHERE campana_id=? AND fijado=1 AND id IN (${lista.map(() => '?').join(',')})`).bind(camp.id, ...lista).all()).results;
  if (!filas.length) throw new HttpError(409, 'Ninguno de los procesos elegidos está fijado');
  await env.DB.batch(filas.flatMap(p => [env.DB.prepare("UPDATE procesos SET fijado=0, fijado_con='' WHERE id=?").bind(p.id), evento(env, camp, lote, 'liberar', p, p, [], motivo, t)]));
  return { ok: true, liberados: filas.length };
}

// Resuelve stoppers desde la bandeja, por caso o en bloque. accion: sugerido | otro | mantener | abierto (no hace nada). El destino sugerido nunca se aplica solo (CA-31).
export async function resolverStoppers(env, camp, bloques, b) {
  const lista = ids(b), accion = txt(b.accion, 20);
  if (!['sugerido', 'otro', 'mantener', 'abierto'].includes(accion)) throw new HttpError(400, 'Acción no válida');
  if (accion === 'abierto') return { ok: true, resueltos: 0 };
  const motivo = motivoDe(b), e = await cargarEstado(env, camp, bloques), por = new Map(e.filas.map(p => [p.id, p]));
  const sts = (await env.DB.prepare(`SELECT * FROM stoppers WHERE campana_id=? AND estado='abierto' AND id IN (${lista.map(() => '?').join(',')})`).bind(camp.id, ...lista).all()).results;
  if (!sts.length) throw new HttpError(404, 'Esos stoppers no están abiertos');
  if (sts.some(s => s.tipo === 'ST-06')) throw new HttpError(409, 'ST-06 (descuadre de totales) no se resuelve desde la bandeja');
  const t = ahora(), lote = uid(), st = [], movs = [];
  for (const s of sts) {
    const p = por.get(s.proceso_id); if (!p) throw new HttpError(404, 'El proceso de un stopper ya no existe');
    let hacia = { gerencia: p.gerencia, seccion: p.seccion };
    if (accion === 'sugerido') { let d = null; try { d = JSON.parse(s.destino_sugerido); } catch (err) { d = null; } if (!d) throw new HttpError(400, 'El stopper ' + s.tipo + ' de «' + nombreProc(p) + '» no tiene destino sugerido: elige otro'); hacia = await destinoValido(env, e, camp, d.gerencia, d.seccion, false); }
    if (accion === 'otro') hacia = await destinoValido(env, e, camp, b.gerencia, b.seccion, b.crear_seccion === true);
    if (!igual(hacia.gerencia, p.gerencia) || !igual(hacia.seccion, p.seccion)) movs.push({ proceso_id: p.id, hacia });
    st.push(sqlMover(env).bind(hacia.gerencia, hacia.seccion, 1, conocidos(e, p.id), p.id, camp.id));   // resuelto a mano = fijado: la reasignación automática no vuelve a decidirlo
    st.push(evento(env, camp, lote, 'stopper', p, hacia, (JSON.parse(s.respondedores || '[]')).filter(r => r.rol !== 'respondió').map(r => r.nombre), motivo, t));
    st.push(env.DB.prepare("UPDATE stoppers SET estado='resuelto', resuelto=?, resolucion=?, motivo=?, actor_nombre=? WHERE id=?").bind(t, accion, motivo, ACTOR, s.id));
  }
  if (!impacto(e.vigentes, movs).cuadra) throw new HttpError(409, 'Los totales no cuadran después de resolver: no se aplicó (ST-06).');
  await env.DB.batch(st);
  return { ok: true, resueltos: sts.length, movidos: movs.length };
}

// Deshace un evento de la bitácora si el proceso sigue donde ese evento lo dejó.
export async function deshacer(env, camp, b) {
  const ev = await env.DB.prepare('SELECT * FROM reasignacion_bitacora WHERE id=? AND campana_id=?').bind(txt(b.id, 60), camp.id).first();
  if (!ev || !['auto', 'stopper', 'manual'].includes(ev.tipo)) throw new HttpError(404, 'Ese evento no se puede deshacer');
  if (ev.deshecho) throw new HttpError(409, 'Ese evento ya se deshizo');
  const p = await env.DB.prepare('SELECT id, gerencia, seccion, fijado_con FROM procesos WHERE id=? AND campana_id=?').bind(ev.proceso_id, camp.id).first();
  if (!p) throw new HttpError(404, 'El proceso ya no existe');
  if (!igual(p.gerencia, ev.gerencia_destino) || !igual(p.seccion, ev.seccion_destino)) throw new HttpError(409, 'El proceso se movió después de este evento: deshaz primero el más reciente');
  const t = ahora(), hacia = { gerencia: ev.gerencia_origen, seccion: ev.seccion_origen };
  // Si el proceso tiene otro movimiento manual vigente (no deshecho), sigue fijado.
  const otros = (await env.DB.prepare("SELECT COUNT(*) AS n FROM reasignacion_bitacora WHERE campana_id=? AND proceso_id=? AND tipo IN ('manual','stopper') AND deshecho=0 AND id<>?").bind(camp.id, p.id, ev.id).first()).n;
  await env.DB.batch([
    sqlMover(env).bind(hacia.gerencia, hacia.seccion, otros ? 1 : 0, otros ? p.fijado_con : '', p.id, camp.id),
    env.DB.prepare('UPDATE reasignacion_bitacora SET deshecho=1 WHERE id=?').bind(ev.id),
    evento(env, camp, uid(), 'deshacer', p, hacia, [], txt(b.motivo, 300) || 'Deshacer ' + ev.tipo, t),
    ...(ev.tipo === 'stopper' ? [env.DB.prepare("UPDATE stoppers SET estado='abierto', resuelto=NULL, resolucion='', motivo='' WHERE campana_id=? AND proceso_id=? AND estado='resuelto' AND resolucion<>'ya_no_aplica'").bind(camp.id, p.id)] : [])
  ]);
  return { ok: true, proceso_id: p.id, ubicacion: hacia };
}

// Bitácora filtrable (CA-27): gerencia de origen, gerencia actual (destino), criterio (tipo) y fechas AAAA-MM-DD en hora de Lima.
export async function bitacora(env, camp, bloques, f = {}) {
  const e = await cargarEstado(env, camp, bloques), estado = new Map(e.vigentes.map(p => [p.id, p.estado]));
  const r = (await env.DB.prepare('SELECT b.*, p.codigo, p.proceso, p.subproceso FROM reasignacion_bitacora b LEFT JOIN procesos p ON p.id=b.proceso_id WHERE b.campana_id=? ORDER BY b.creado DESC, b.rowid DESC LIMIT 5000').bind(camp.id).all()).results;
  const g = x => txt(x, 150), og = g(f.gerencia_origen), dg = g(f.gerencia_actual), tp = txt(f.criterio, 20), d1 = txt(f.desde, 10), d2 = txt(f.hasta, 10);
  const filas = r.map(x => ({ ...x, estado: estado.get(x.proceso_id) || '', fecha_lima: fechaLima(x.creado) }))
    .filter(x => (!og || igual(x.gerencia_origen, og)) && (!dg || igual(x.gerencia_destino, dg)) && (!tp || x.tipo === tp) && (!d1 || x.fecha_lima.slice(0, 10) >= d1) && (!d2 || x.fecha_lima.slice(0, 10) <= d2));
  return { ok: true, eventos: filas.map((x, i) => ({ n: i + 1, ...x })) };
}

// ---------------------------------------------------------------- renombrar gerencias y secciones (CA-20…CA-24)
const HOJA_MAL = /[\[\]:*?\/\\]/;
const TABLAS_GER = ['procesos', 'encuestados', 'estructura', 'ventanas', 'documentos', 'avance_diario', 'eventos', 'borrados_forzados', 'gerencias_hoja', 'reasignacion_bitacora'];
const TABLAS_SEC = ['procesos', 'encuestados', 'estructura', 'ventanas', 'documentos', 'avance_diario', 'eventos', 'borrados_forzados', 'reasignacion_bitacora'];
const CLAVE_E = (g, s) => normal(g) + '|' + normal(s);

// Un cambio de nombre = un solo lote: se reescribe el texto en todas las tablas y en los JSON de alcances y aprobaciones, o no se cambia nada.
export async function renombrar(env, camp, bloques, b) {
  const tipo = txt(b.tipo, 10) === 'seccion' ? 'seccion' : 'gerencia', e = await cargarEstado(env, camp, bloques);
  const ger = e.catalogo.find(c => igual(c.gerencia, b.gerencia));
  if (!ger) throw new HttpError(404, 'La gerencia no existe');
  const nuevo = txt(b.nuevo, 150);
  const hojaPedida = b.nombre_hoja === undefined ? null : txt(b.nombre_hoja, 80);
  if (hojaPedida !== null && (hojaPedida.length > 31 || HOJA_MAL.test(hojaPedida))) throw new HttpError(400, 'El nombre de la hoja de Excel admite hasta 31 caracteres y no puede llevar [ ] : * ? / \\');
  if (tipo === 'seccion' && hojaPedida !== null) throw new HttpError(400, 'El nombre de hoja es de la gerencia');
  const viejo = tipo === 'gerencia' ? ger.gerencia : (ger.secciones.find(s => igual(s, b.seccion)) || null);
  if (viejo === null) throw new HttpError(404, 'La sección no existe');
  const soloHoja = hojaPedida !== null && !nuevo;
  if (!soloHoja) {
    if (!normal(nuevo)) throw new HttpError(400, 'El nombre no puede estar vacío');
    const choca = tipo === 'gerencia' ? e.catalogo.some(c => igual(c.gerencia, nuevo) && !igual(c.gerencia, viejo)) : ger.secciones.some(s => igual(s, nuevo) && !igual(s, viejo));
    if (choca) throw new HttpError(409, 'Ya existe ' + (tipo === 'gerencia' ? 'otra gerencia' : 'otra sección en esa gerencia') + ' con ese nombre (sin distinguir mayúsculas ni tildes)');
  }
  const t = ahora(), st = [], cuentas = [];
  const destino = soloHoja ? viejo : nuevo;
  const camb = !soloHoja && nuevo !== viejo;
  // Variantes de escritura guardadas (espacios, tildes, mayúsculas) de ese nombre en cada tabla.
  const variantes = async (tabla, col, extra, args) => (await env.DB.prepare(`SELECT DISTINCT ${col} AS v FROM ${tabla} WHERE campana_id=? ${extra || ''}`).bind(camp.id, ...(args || [])).all()).results.map(x => x.v).filter(v => igual(v, viejo));
  if (camb) {
    if (tipo === 'gerencia') {
      for (const tb of TABLAS_GER) {
        const cols = tb === 'procesos' ? ['gerencia', 'gerencia_origen'] : tb === 'reasignacion_bitacora' ? ['gerencia_origen', 'gerencia_destino'] : ['gerencia'];
        for (const c of cols) for (const v of await variantes(tb, c)) { st.push(env.DB.prepare(`UPDATE ${tb} SET ${c}=? WHERE campana_id=? AND ${c}=?`).bind(nuevo, camp.id, v)); cuentas.push(tb); }
      }
      st.push(env.DB.prepare("UPDATE procesos SET matriz=json_set(matriz,'$.gerencia',?) WHERE campana_id=? AND json_valid(matriz) AND json_extract(matriz,'$.gerencia')=?").bind(nuevo, camp.id, viejo));
    } else {
      for (const tb of TABLAS_SEC) {
        const cols = tb === 'procesos' ? ['seccion', 'seccion_origen'] : tb === 'reasignacion_bitacora' ? ['seccion_origen', 'seccion_destino'] : ['seccion'];
        for (const c of cols) {
          const gcol = tb === 'reasignacion_bitacora' ? (c === 'seccion_origen' ? 'gerencia_origen' : 'gerencia_destino') : tb === 'procesos' && c === 'seccion_origen' ? 'gerencia_origen' : 'gerencia';
          const filas = (await env.DB.prepare(`SELECT DISTINCT ${gcol} AS g, ${c} AS v FROM ${tb} WHERE campana_id=?`).bind(camp.id).all()).results.filter(x => igual(x.g, ger.gerencia) && igual(x.v, viejo));
          for (const x of filas) { st.push(env.DB.prepare(`UPDATE ${tb} SET ${c}=? WHERE campana_id=? AND ${gcol}=? AND ${c}=?`).bind(nuevo, camp.id, x.g, x.v)); cuentas.push(tb); }
        }
      }
      st.push(env.DB.prepare("UPDATE procesos SET matriz=json_set(matriz,'$.seccion',?) WHERE campana_id=? AND json_valid(matriz) AND json_extract(matriz,'$.seccion')=? AND gerencia=?").bind(nuevo, camp.id, viejo, ger.gerencia));
    }
    // La clave del esqueleto (gerencia|sección normalizadas) se rehace.
    (await env.DB.prepare('SELECT clave, gerencia, seccion FROM estructura WHERE campana_id=?').bind(camp.id).all()).results.forEach(f => {
      const g = tipo === 'gerencia' && igual(f.gerencia, viejo) ? nuevo : f.gerencia, s = tipo === 'seccion' && igual(f.gerencia, ger.gerencia) && igual(f.seccion, viejo) ? nuevo : f.seccion;
      if (CLAVE_E(g, s) !== f.clave) st.push(env.DB.prepare('UPDATE estructura SET clave=? WHERE campana_id=? AND clave=?').bind(CLAVE_E(g, s), camp.id, f.clave));
    });
    // JSON: alcances de supervisores y gerencias de las aprobaciones.
    for (const s of (await env.DB.prepare('SELECT id, alcance FROM supervisores WHERE campana_id=?').bind(camp.id).all()).results) {
      let al; try { al = JSON.parse(s.alcance || '{}') || {}; } catch (err) { continue; }
      let cambio = false;
      if (tipo === 'gerencia') {
        if (Array.isArray(al.gerencias)) al.gerencias = al.gerencias.map(g => (igual(g, viejo) ? (cambio = true, nuevo) : g));
        if (Array.isArray(al.secciones)) al.secciones = al.secciones.map(x => (x && igual(x.g, viejo) ? (cambio = true, { ...x, g: nuevo }) : x));
      } else if (Array.isArray(al.secciones)) al.secciones = al.secciones.map(x => (x && igual(x.g, ger.gerencia) && igual(x.s, viejo) ? (cambio = true, { ...x, s: nuevo }) : x));
      if (cambio) { st.push(env.DB.prepare('UPDATE supervisores SET alcance=? WHERE id=?').bind(JSON.stringify(al), s.id)); cuentas.push('supervisores'); }
    }
    if (tipo === 'gerencia') for (const a of (await env.DB.prepare('SELECT id, gerencias FROM aprobaciones WHERE campana_id=?').bind(camp.id).all()).results) {
      let l; try { l = JSON.parse(a.gerencias || '[]'); } catch (err) { continue; }
      if (Array.isArray(l) && l.some(g => igual(g, viejo))) { st.push(env.DB.prepare('UPDATE aprobaciones SET gerencias=? WHERE id=?').bind(JSON.stringify(l.map(g => (igual(g, viejo) ? nuevo : g))), a.id)); cuentas.push('aprobaciones'); }
    }
  }
  // Nombre de la hoja del Excel (CA-23): campo propio de la gerencia, único en la campaña.
  if (hojaPedida !== null) {
    const otra = (await env.DB.prepare("SELECT gerencia, nombre_hoja FROM gerencias_hoja WHERE campana_id=? AND nombre_hoja<>''").bind(camp.id).all()).results.find(x => !igual(x.gerencia, ger.gerencia) && igual(x.nombre_hoja, hojaPedida));
    if (otra) throw new HttpError(409, 'Otra gerencia ya usa ese nombre de hoja');
    st.push(env.DB.prepare('INSERT INTO gerencias_hoja (campana_id, gerencia, nombre_hoja) VALUES (?,?,?) ON CONFLICT(campana_id, gerencia) DO UPDATE SET nombre_hoja=excluded.nombre_hoja').bind(camp.id, destino, hojaPedida));
  }
  if (!st.length) return { ok: true, sin_cambios: true };
  st.push(sqlBitacora(env).bind(uid(), camp.id, uid(), 'renombre', '', tipo === 'gerencia' ? viejo : ger.gerencia, tipo === 'seccion' ? viejo : '', tipo === 'gerencia' ? destino : ger.gerencia, tipo === 'seccion' ? destino : '', '', txt(b.motivo, 300) || (hojaPedida !== null && !camb ? 'Nombre de hoja de Excel' : ''), ACTOR, t));
  await env.DB.batch(st);
  const por = {}; cuentas.forEach(c => { por[c] = (por[c] || 0) + 1; });
  return { ok: true, tipo, anterior: viejo, nuevo: destino, nombre_hoja: hojaPedida, tablas_actualizadas: por };
}

// Catálogo para la pantalla: gerencias con sus secciones y nombre de hoja, y la lista de procesos vigentes (para elegir cuáles mover). Sin textos de respuestas.
export async function catalogo(env, camp, bloques) {
  const e = await cargarEstado(env, camp, bloques);
  const hojas = Object.fromEntries((await env.DB.prepare('SELECT gerencia, nombre_hoja FROM gerencias_hoja WHERE campana_id=?').bind(camp.id).all()).results.map(x => [normal(x.gerencia), x.nombre_hoja]));
  const abiertos = (await env.DB.prepare("SELECT COUNT(*) AS n FROM stoppers WHERE campana_id=? AND estado='abierto'").bind(camp.id).first()).n;
  return {
    ok: true, stoppers_abiertos: abiertos,
    gerencias: e.catalogo.map(c => ({ gerencia: c.gerencia, secciones: [...c.secciones].sort((a, b) => a.localeCompare(b, 'es')), nombre_hoja: hojas[normal(c.gerencia)] || '' })).sort((a, b) => a.gerencia.localeCompare(b.gerencia, 'es')),
    procesos: e.vigentes.map(p => ({ id: p.id, codigo: p.codigo, gerencia: p.gerencia, seccion: p.seccion, proceso: p.proceso, subproceso: p.subproceso, estado: p.estado, fijado: p.fijado ? 1 : 0, gerencia_origen: p.gerencia_origen || p.gerencia }))
  };
}
