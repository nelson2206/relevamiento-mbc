// Campaña FICTICIA «Demo reasignación» para revisar la reasignación de procesos: una fila por cada regla de la HU, con lo que se espera de cada una.
// Determinista y sin datos de ningún cliente. Devuelve las sentencias SQL y el resultado esperado (calculado aquí, no leído de la herramienta).
export const CAMPANA = 'demo-reasignacion', CLAVE_CLIENTE = 'DemoReasig2026';
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const normal = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const hace = d => new Date(Date.now() - d * 86400000).toISOString();
const PUNTOS = { b1: ['objetivo', 'riesgos', 'inicio_fin', 'actividades', 'manual_sistema', 'aprobaciones', 'carga'], b2: ['sistemas', 'terceros'], bconf: ['confidencial'],
  b3: ['datos_personales', 'finalidad_dp', 'documentacion', 'estandar_tdp', 'estandar_global', 'normativa', 'kpis'] };
const ck = ids => JSON.stringify(Object.fromEntries(ids.map(i => [i, { estado: 'cubierto', fuente: 'persona' }])));

export const GCOM = 'Gerencia de Compras', GFIN = 'Gerencia de Finanzas', GVEN = 'Gerencia de Ventas', GMKT = 'Gerencia de Marketing', GLEG = 'Gerencia Legal', GINN = 'Gerencia de Innovación';
// Esqueleto vigente de la campaña (Innovación NO está: sirve para el caso ST-03).
export const ESTRUCTURA = [[GCOM, 'Abastecimiento'], [GCOM, 'Contratos'], [GFIN, 'Tesorería'], [GFIN, 'Contabilidad'], [GVEN, 'Canales'], [GVEN, 'Posventa'], [GMKT, 'Comunicación'], [GMKT, 'Marca'], [GLEG, 'Cumplimiento']];
// id, nombre, gerencia, sección
export const PERSONAS = [['ana', 'Ana Prado', GCOM, 'Abastecimiento'], ['hugo', 'Hugo Vega', GCOM, 'Abastecimiento'], ['elena', 'Elena Rojas', GCOM, 'Contratos'],
  ['luis', 'Luis Soto', GFIN, 'Tesorería'], ['rosa', 'Rosa Paz', GFIN, 'Tesorería'], ['marcos', 'Marcos Ríos', GFIN, 'Contabilidad'], ['pedro', 'Pedro Mora', GVEN, 'Canales'], ['carla', 'Carla Lara', GVEN, 'Posventa'],
  ['nora', 'Nora Cruz', GMKT, 'Comunicación'], ['ivan', 'Iván Gil', GMKT, 'Marca'], ['irene', 'Irene Peña', GINN, 'Laboratorio'], ['tomas', 'Tomás Salas', GLEG, 'Cumplimiento']];

// Casos. `comp`: [persona, días atrás] que completaron (los más antiguos respondieron primero) · `parcial`: personas con una respuesta incompleta · `curso`: en curso.
// esperado: 'migra:<gerencia destino>' | 'sin cambio' | 'stopper:<tipo>' (los rótulos son los de la HU)
export const CASOS = [
  { cod: 'RE-01', nombre: 'Evaluación de proveedores', g: GVEN, s: 'Canales', comp: [['ana', 6]], esperado: 'migra:' + GCOM, regla: 'Completado por usuario de otra gerencia → migra a su gerencia y sección (Compras › Abastecimiento).' },
  { cod: 'RE-02', nombre: 'Aprobación de pagos a distribuidores', g: GVEN, s: 'Posventa', comp: [['luis', 5]], parcial: ['carla', 'nora'], esperado: 'migra:' + GFIN, regla: 'Migra a Finanzas › Tesorería; quienes respondieron sin completar (Ventas, Marketing) solo se muestran como información extra.' },
  { cod: 'RE-03', nombre: 'Campañas de lanzamiento', g: GMKT, s: 'Marca', curso: ['luis'], esperado: 'sin cambio', regla: '«En curso» con respuestas de otra gerencia: NO migra (el formulario está incompleto).' },
  { cod: 'RE-04', nombre: 'Gestión de pedidos de canal', g: GVEN, s: 'Canales', comp: [['carla', 4]], esperado: 'sin cambio', regla: 'Completado por alguien de su misma gerencia (otra sección): se mantiene en su sección.' },
  { cod: 'RE-05', nombre: 'Revisión de contratos marco', g: GLEG, s: 'Cumplimiento', comp: [['ana', 4]], mbc: true, esperado: 'sin cambio', regla: 'Completado por MBC (entrevista realizada): se queda, aunque lo haya completado alguien de otra gerencia.' },
  { cod: 'RE-06', nombre: 'Registro de marcas', g: GLEG, s: 'Cumplimiento', esperado: 'sin cambio', regla: 'Sin respuesta de ningún usuario: se queda en su gerencia («Sin cambio / Pendiente»).' },
  { cod: 'RE-07', nombre: 'Compra de medios publicitarios', g: GMKT, s: 'Marca', comp: [['ana', 7], ['hugo', 3]], esperado: 'migra:' + GCOM, regla: 'Lo completaron dos personas de la MISMA gerencia y sección → migra sin stopper.' },
  { cod: 'ST-01a', nombre: 'Gestión de compras de bienes y servicios', g: GVEN, s: 'Canales', comp: [['ana', 9], ['luis', 5]], esperado: 'stopper:ST-01', sugerido: GCOM, regla: 'Completaron personas de gerencias distintas: stopper. Empate → sugiere la gerencia de quien respondió primero (Compras).' },
  { cod: 'ST-01b', nombre: 'Comunicación interna', g: GMKT, s: 'Comunicación', comp: [['ana', 9], ['luis', 6], ['rosa', 3]], esperado: 'stopper:ST-01', sugerido: GFIN, regla: 'Stopper con mayoría: dos de Finanzas y una de Compras → sugiere Finanzas › Tesorería.' },
  { cod: 'ST-02', nombre: 'Marketing de posventa', g: GVEN, s: 'Posventa', comp: [['nora', 8], ['ivan', 4]], esperado: 'stopper:ST-02', regla: 'Misma gerencia destino pero secciones distintas (Comunicación y Marca): hay que elegir a mano.' },
  { cod: 'ST-03', nombre: 'Experimentos de canal', g: GVEN, s: 'Canales', comp: [['irene', 4]], esperado: 'stopper:ST-03', regla: 'La gerencia de quien lo completó (Innovación) no está en el catálogo vigente.' },
  { cod: 'ST-04', nombre: 'Conciliación bancaria', g: GVEN, s: 'Canales', comp: [['luis', 4]], esperado: 'stopper:ST-04', regla: 'En Finanzas ya existe el mismo proceso: mover crearía un duplicado (la herramienta nunca duplica ni consolida sola).' },
  { cod: 'ST-05', nombre: 'Política de datos personales', g: GLEG, s: 'Cumplimiento', comp: [['ana', 4]], fijado: true, esperado: 'stopper:ST-05', regla: 'Proceso fijado a mano al que llega una respuesta completa de otra gerencia.' },
  { cod: 'ST-07', nombre: 'Auditoría de cumplimiento', g: GLEG, s: 'Cumplimiento', suma: [['ana', 'b1', 6], ['luis', null, 4]], esperado: 'stopper:ST-07', regla: 'Completado entre dos personas sin que ninguna lo completara sola (extensión de la HU).' }
];
// Relleno para que los % de avance tengan sentido: por gerencia, 3 completados por su propia gente, 1 en curso y 2 sin iniciar. «Conciliación bancaria» ya existe en Finanzas (ST-04).
const RELLENO = { [GCOM]: ['abastecimiento', 'contratos'], [GFIN]: ['tesoreria', 'contabilidad'], [GVEN]: ['canales', 'posventa'], [GMKT]: ['comunicacion', 'marca'], [GLEG]: ['cumplimiento'] };

export function construirSemilla() {
  const sql = [], C = CAMPANA;
  sql.push(`DELETE FROM respuestas WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=${q(C)})`, `DELETE FROM revisiones WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=${q(C)})`);
  ['reasignacion_bitacora', 'stoppers', 'gerencias_hoja', 'estructura', 'eventos', 'supervisores', 'encuestados', 'procesos'].forEach(t => sql.push(`DELETE FROM ${t} WHERE campana_id=${q(C)}`));
  sql.push(`DELETE FROM campanas WHERE id=${q(C)}`,
    `INSERT INTO campanas (id, nombre, cliente, creada, codigo_publico, abierta, codigo_cliente, cliente_activo) VALUES (${q(C)}, 'Demo reasignación', 'Empresa Demo', ${q(hace(20))}, 'DEMOREASIG', 1, ${q(CLAVE_CLIENTE)}, 1)`);
  ESTRUCTURA.forEach(([g, s], i) => sql.push(`INSERT INTO estructura (campana_id, clave, area, gerencia, seccion, orden) VALUES (${q(C)}, ${q(normal(g) + '|' + normal(s))}, '', ${q(g)}, ${q(s)}, ${i})`));
  const P = Object.fromEntries(PERSONAS.map(([id, ...r]) => [id, { id: `${C}-${id}`, nombre: r[0], gerencia: r[1], seccion: r[2] }]));
  PERSONAS.forEach(([id, n, g, s], i) => sql.push(`INSERT INTO encuestados (id, campana_id, token, nombre, correo, gerencia, seccion, estado, creado) VALUES (${q(C + '-' + id)}, ${q(C)}, ${q('demoreasig-token-' + String(i + 1).padStart(2, '0') + '-0123456789')}, ${q(n)}, '', ${q(g)}, ${q(s)}, 'en_curso', ${q(hace(15))})`));
  // Un gerente cuyo alcance incluye dos gerencias: sirve para ver que renombrar también actualiza los alcances.
  sql.push(`INSERT INTO supervisores (id, campana_id, nombre, clave_hash, alcance, creado, perfil) VALUES (${q(C + '-gerente')}, ${q(C)}, 'Gerente Demo', 'sin-clave', ${q(JSON.stringify({ todo: false, gerencias: [GVEN, GFIN], secciones: [{ g: GCOM, s: 'Contratos' }] }))}, ${q(hace(15))}, 'gerente')`);

  let n = 0;
  const resp = (pid, persona, bloques, dias) => bloques.forEach(b => sql.push(`INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, checklist, actualizado) VALUES (${q(P[persona].id)}, ${q(pid)}, ${q(b)}, 'texto de ejemplo', ${q(ck(PUNTOS[b]))}, ${q(hace(dias))})`));
  const proceso = (cod, nombre, g, s, extra = {}) => { const pid = `${C}-p${String(++n).padStart(2, '0')}`;
    sql.push(`INSERT INTO procesos (id, campana_id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, fuente, orden, entrevista, fijado, fijado_con) VALUES (${q(pid)}, ${q(C)}, ${q(cod)}, ${q(g)}, ${q(s)}, '', ${q(nombre)}, '', 'inventario', ${n}, ${q(extra.mbc ? 'realizada' : '')}, ${extra.fijado ? 1 : 0}, '')`); return pid; };
  const esperado = { migraciones: [], stoppers: [], sinCambio: [] };
  CASOS.forEach(c => {
    const pid = proceso(c.cod, c.nombre, c.g, c.s, c);
    (c.comp || []).forEach(([p, d]) => resp(pid, p, Object.keys(PUNTOS), d));
    (c.parcial || []).forEach(p => resp(pid, p, ['b1'], 2));
    (c.curso || []).forEach(p => sql.push(`INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, checklist, actualizado) VALUES (${q(P[p].id)}, ${q(pid)}, 'b1', 'texto de ejemplo', ${q(ck(['objetivo', 'actividades']))}, ${q(hace(2))})`));
    (c.suma || []).forEach(([p, b, d]) => resp(pid, p, b ? [b] : ['b2', 'bconf', 'b3'], d));
    c.id = pid;
    const [tipo, valor] = c.esperado.split(':');
    (tipo === 'migra' ? esperado.migraciones : tipo === 'stopper' ? esperado.stoppers : esperado.sinCambio).push({ id: pid, cod: c.cod, valor });
  });
  // «Conciliación bancaria» ya existe en Finanzas (colisión del caso ST-04) y el relleno de cada gerencia.
  const dup = proceso('FI-DUP', 'Conciliación bancaria', GFIN, 'Tesorería'); resp(dup, 'rosa', Object.keys(PUNTOS), 12);
  Object.entries(RELLENO).forEach(([g, secs]) => {
    const gente = PERSONAS.filter(p => p[2] === g);
    for (let k = 0; k < 6; k++) {
      const dueno = gente[k % gente.length], pid = proceso(`${g.split(' ').pop().slice(0, 3).toUpperCase()}-${k + 1}`, `Proceso base ${k + 1} de ${g.replace('Gerencia ', '').replace(/^de /, '')}`, g, dueno[3]);
      if (k < 3) resp(pid, dueno[0], Object.keys(PUNTOS), 10 + k); else if (k === 3) sql.push(`INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, checklist, actualizado) VALUES (${q(P[dueno[0]].id)}, ${q(pid)}, 'b1', 'texto de ejemplo', ${q(ck(['objetivo']))}, ${q(hace(3))})`);
    }
  });
  esperado.totalProcesos = n;
  return { sql, esperado, CASOS };
}
