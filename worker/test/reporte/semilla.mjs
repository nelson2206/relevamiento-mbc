// Campaña FICTICIA para probar el reporte por gerencia: reproduce las cifras de control de la HU (corte del v3) con datos inventados.
//   374 vigentes · 147 completados + 23 entrevistas = 170 · 204 pendientes (14 en curso + 190 sin iniciar) · 11 marcadores «por relevar»: 4 llenados (cuentan) y 7 sin llenar (fuera)
//   origen: inventario 285 (80 completados) · encuesta 65 (61) · consultor 24 (6) · 18 gerencias · 55 personas (una en «BD DMS Proyect», sin hoja)
// Es determinista: el mismo resultado en cada corrida. Devuelve las sentencias SQL y lo que se espera del reporte (calculado aquí, no leído del reporte).
export const CAMPANA = 'demo-reporte-gerencias', CLAVE_CLIENTE = 'DemoReporte2026';
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const hace = (d, h = 0) => new Date(Date.now() - d * 86400000 - h * 3600000).toISOString();
function azar(semilla) { let a = semilla; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = azar(2026);
const barajar = l => { const a = l.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const PUNTOS = { b1: ['objetivo', 'riesgos', 'inicio_fin', 'actividades', 'manual_sistema', 'aprobaciones', 'carga'], b2: ['sistemas', 'terceros'], bconf: ['confidencial'],
  b3: ['datos_personales', 'finalidad_dp', 'documentacion', 'estandar_tdp', 'estandar_global', 'normativa', 'kpis'] };
const ck = ids => JSON.stringify(Object.fromEntries(ids.map(i => [i, { estado: 'cubierto', fuente: 'persona' }])));

// [gerencia como figura en la campaña, vigentes, completados, entrevistas, en curso]
const GERENCIAS = [
  ['Gerencia de Conectividad', 25, 5, 0, 1], ['Gerencia de Cadena de Valor', 1, 1, 0, 0], ['Gerencia de Administración', 30, 16, 0, 2], ['Gerencia de Marketing', 8, 8, 0, 0],
  ['Gerencia de Desarrollo de Concesionarios', 22, 11, 0, 0], ['Gerencia de Control Interno', 21, 12, 0, 1], ['Gerencia de Tecnología y Transformación Digital', 25, 8, 0, 2],
  ['Gerencia de Proyectos', 18, 6, 0, 1], ['Gerencia de Finanzas, Contabilidad y Compras', 24, 10, 0, 1], ['Gerencia de Planificación y Producto', 20, 9, 0, 1], ['Transversal', 5, 1, 0, 0],
  ['Gerencia Logística', 40, 6, 23, 0], ['Gerencia de Estrategia Comercial y Operaciones', 35, 35, 0, 0], ['Gerencia de Servicio', 39, 5, 0, 5], ['Gerencia de Recursos Humanos', 18, 10, 0, 0],
  ['Gerencia de Planeamiento Corporativo y Asuntos Corporativos', 15, 0, 0, 0], ['Gerencia de Kinto', 12, 0, 0, 0], ['Gerencia Legal', 12, 0, 0, 0]
];
const NOMBRES = ['Ana', 'Luis', 'Rosa', 'Pedro', 'Marta', 'Jorge', 'Elena', 'Hugo', 'Carla', 'Diego', 'Lucía', 'Marco', 'Sofía', 'Raúl', 'Irene', 'Tomás', 'Nora', 'Iván'];
const APELLIDOS = ['Prado', 'Vega', 'Soto', 'Rojas', 'León', 'Paz', 'Ríos', 'Mora', 'Lara', 'Cruz', 'Gil', 'Peña', 'Salas', 'Ortiz', 'Luna', 'Cano', 'Arce', 'Bravo'];

export function construirSemilla() {
  const sql = [], C = CAMPANA;
  sql.push(`DELETE FROM respuestas WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=${q(C)})`,
    `DELETE FROM revisiones WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=${q(C)})`,
    `DELETE FROM asignaciones WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=${q(C)})`);
  ['eventos', 'supervisores', 'encuestados', 'procesos', 'campanas'].forEach(t => sql.push(`DELETE FROM ${t} WHERE ${t === 'campanas' ? 'id' : 'campana_id'}=${q(C)}`));
  sql.push(`INSERT INTO campanas (id, nombre, cliente, creada, codigo_publico, abierta, codigo_cliente, cliente_activo) VALUES (${q(C)}, 'Demo reporte por gerencia', 'Empresa Demo', ${q(hace(20))}, 'DEMOREPORTE', 1, ${q(CLAVE_CLIENTE)}, 1)`);

  // Personas: 3 por gerencia (en 2 secciones) más una en «BD DMS Proyect», que no tiene procesos ni hoja.
  const personas = []; let nu = 0;
  GERENCIAS.forEach(([g], gi) => {
    const corto = g.replace(/^Gerencia (de |)/, '').split(' ')[0], secs = [`Sección ${corto} A`, `Sección ${corto} B`];
    for (let k = 0; k < 3; k++) { const i = nu++; personas.push({ id: `${C}-e${i + 1}`, nombre: `${NOMBRES[(i * 7) % 18]} ${APELLIDOS[(i * 5 + gi) % 18]} ${gi + 1}.${k + 1}`, gerencia: g, seccion: secs[k % 2], completados: 0, totales: new Set() }); }
  });
  personas.push({ id: `${C}-e${nu + 1}`, nombre: 'Beto Prueba BD', gerencia: 'BD DMS Proyect', seccion: 'BD DMS Proyect', completados: 0, totales: new Set() });
  const deGer = g => personas.filter(p => p.gerencia === g);

  // Procesos: por gerencia, primero los completados, luego las entrevistas y luego los pendientes (en curso primero).
  const origenCompl = barajar([...Array(61).fill('nuevo'), ...Array(2).fill('consultor'), ...Array(80).fill('inventario')]);
  const origenPend = barajar([...Array(4).fill('nuevo'), ...Array(18).fill('consultor'), ...Array(182).fill('inventario')]);
  const procesos = []; let np = 0;
  GERENCIAS.forEach(([g, vig, comp, ent, curso]) => {
    const us = deGer(g);
    for (let k = 0; k < vig; k++) {
      const estado = k < comp ? 'C' : k < comp + ent ? 'E' : k < comp + ent + curso ? 'A' : 'S';
      const fuente = estado === 'C' ? origenCompl.pop() : estado === 'E' ? 'inventario' : origenPend.pop();
      const dueno = us[k % us.length];
      procesos.push({ id: `${C}-p${String(++np).padStart(3, '0')}`, gerencia: g, seccion: dueno.seccion, nombre: `Proceso ${np}`, sub: k % 3 ? `Subproceso ${np}` : '', fuente, estado, dueno, orden: k });
    }
  });
  const esp = { vigentes: 0, completados: 0, mbc: 0, entrevistas: 0, enCurso: 0, sinIniciar: 0, origen: { inventario: { vig: 0, comp: 0 }, nuevo: { vig: 0, comp: 0 }, consultor: { vig: 0, comp: 0 } }, porGerencia: {}, marcadoresLlenados: [] };
  // «Completado por MBC» = entrevista realizada: los 23 de Logística (estado E) y el completado por usuarios que además tiene la marca (índice 3). Todos cuentan como Completado.
  procesos.forEach((p, i) => {
    esp.vigentes++; esp.origen[p.fuente].vig++;
    const pg = esp.porGerencia[p.gerencia] = esp.porGerencia[p.gerencia] || { vigentes: 0, completados: 0, entrevistas: 0, mbc: 0, pendientes: 0 };
    pg.vigentes++;
    const mbc = p.estado === 'E' || (p.estado === 'C' && i === 3);
    if (mbc) { esp.mbc++; pg.mbc++; }
    if (p.estado === 'C') { esp.completados++; esp.origen[p.fuente].comp++; pg.completados++; } else if (p.estado === 'E') { esp.entrevistas++; esp.completados++; esp.origen[p.fuente].comp++; pg.entrevistas++; pg.completados++; } else { pg.pendientes++; if (p.estado === 'A') esp.enCurso++; else esp.sinIniciar++; }
  });

  const resp = (eid, pid, bloque, ids, dias) => sql.push(`INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, checklist, actualizado) VALUES (${q(eid)}, ${q(pid)}, ${q(bloque)}, 'texto de ejemplo', ${q(ck(ids))}, ${q(hace(dias))})`);
  const rev = (eid, pid, estado, dias = 8) => sql.push(`INSERT INTO revisiones (encuestado_id, proceso_id, estado, actualizado) VALUES (${q(eid)}, ${q(pid)}, ${q(estado)}, ${q(hace(dias))})`);
  const proc = (p, extra = {}) => sql.push(`INSERT INTO procesos (id, campana_id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, fuente, creado_por, orden, entrevista, fuera_alcance) VALUES (${q(p.id)}, ${q(C)}, ${q('DEM-' + p.id.slice(-3))}, ${q(p.gerencia)}, ${q(p.seccion)}, ${q(p.seccion)}, ${q(p.nombre)}, ${q(p.sub || '')}, ${q(p.fuente)}, ${p.fuente === 'nuevo' ? q(p.dueno.id) : 'NULL'}, ${p.orden || 0}, ${q(extra.entrevista || (p.estado === 'E' ? 'realizada' : ''))}, ${extra.fuera ? 1 : 0})`);

  const participaInv = [];   // inventario sin iniciar que alguien eligió «participo»
  procesos.forEach((p, i) => {
    proc(p, { entrevista: p.estado === 'C' && i === 3 ? 'realizada' : p.estado === 'S' && i === 150 ? 'agendada' : undefined });
    if (p.estado === 'C') {   // completo: todos los bloques, por la persona responsable (y en algunos una segunda persona con una sola pregunta)
      Object.entries(PUNTOS).forEach(([b, ids]) => resp(p.dueno.id, p.id, b, ids, 3 + (i % 9)));
      rev(p.dueno.id, p.id, 'vigente'); p.participo = true; p.dueno.completados++; p.dueno.totales.add(p.id);
      if (i % 29 === 0) { const otro = deGer(p.gerencia).find(u => u.id !== p.dueno.id); if (otro) { resp(otro.id, p.id, 'b1', ['objetivo'], 2); rev(otro.id, p.id, 'vigente'); otro.totales.add(p.id); if (otro.seccion !== p.seccion) sql.push(`INSERT INTO asignaciones (encuestado_id, proceso_id, creado, origen) VALUES (${q(otro.id)}, ${q(p.id)}, ${q(hace(3))}, 'encuestado')`); } }
    } else if (p.estado === 'A') {   // en curso: una pregunta con dos puntos cubiertos
      resp(p.dueno.id, p.id, 'b1', ['objetivo', 'actividades'], 2); rev(p.dueno.id, p.id, 'vigente'); p.participo = true; p.dueno.totales.add(p.id);
    } else if (p.estado === 'S' && p.fuente === 'inventario' && i % 4 === 0 && participaInv.length < 40) {   // sin iniciar, pero alguien lo eligió «participo»
      rev(p.dueno.id, p.id, 'vigente'); p.participo = true; p.dueno.totales.add(p.id); participaInv.push(p);
    }
    if (p.fuente === 'nuevo') p.dueno.totales.add(p.id);   // un proceso que la persona agregó es suyo aunque no tenga revisión
    if (false) {
    }
  });
  // Observados: «existe, pero no participo» (5) y «ya no se hace» sobre procesos que otra persona sí toma (2, siguen vigentes) y sobre procesos que nadie toma (3, salen de vigentes).
  const sinIniciar = procesos.filter(p => p.estado === 'S' && p.fuente === 'inventario' && !participaInv.includes(p));
  sinIniciar.slice(0, 5).forEach(p => rev(deGer(p.gerencia).find(u => u.id !== p.dueno.id).id, p.id, 'no_participo'));
  const dobles = participaInv.slice(0, 2);
  dobles.forEach(p => rev(deGer(p.gerencia).find(u => u.id !== p.dueno.id).id, p.id, 'no_existe'));
  const extras = [];
  for (let k = 0; k < 3; k++) {   // fuera de las 370: solo tienen marcas «ya no se hace»
    const g = GERENCIAS[2 + k * 3][0], p = { id: `${C}-x${k + 1}`, gerencia: g, seccion: deGer(g)[0].seccion, nombre: `Proceso que ya no existe ${k + 1}`, sub: '', fuente: 'inventario', estado: 'S', dueno: deGer(g)[0], orden: 800 + k };
    proc(p); rev(deGer(g)[1].id, p.id, 'no_existe'); extras.push(p);
  }
  for (let k = 0; k < 4; k++) { const g = GERENCIAS[k][0], d = deGer(g)[0]; proc({ id: `${C}-f${k + 1}`, gerencia: g, seccion: d.seccion, nombre: `Proceso fuera de alcance ${k + 1}`, sub: '', fuente: 'inventario', dueno: d, orden: 850 + k }, { fuera: true }); }
  // Marcadores «(por relevar)»: 11 del consultor. Los 4 que los usuarios completaron SÍ cuentan (vigentes, completados, origen consultor y avance de su responsable);
  // los 7 sin llenar (solo confirmados por una persona; uno con una marca «ya no se hace») quedan fuera de todas las cifras.
  for (let k = 0; k < 11; k++) {
    const g = GERENCIAS[k][0], d = deGer(g)[0], p = { id: `${C}-r${k + 1}`, gerencia: g, seccion: d.seccion, nombre: `Procesos de la sección ${d.seccion.replace('Sección ', '')} (por relevar)`, sub: '', fuente: 'consultor', dueno: d, orden: 700 + k };
    proc(p);
    if (k < 4) {
      Object.entries(PUNTOS).forEach(([b, ids]) => resp(d.id, p.id, b, ids, 4));
      d.completados++; d.totales.add(p.id);
      esp.vigentes++; esp.completados++; esp.origen.consultor.vig++; esp.origen.consultor.comp++; esp.marcadoresLlenados.push(p);
      const pg = esp.porGerencia[g]; pg.vigentes++; pg.completados++;
    }
    rev(d.id, p.id, 'vigente');   // la persona lo eligió: no debe contar como pendiente suyo
    if (k === 6) rev(deGer(g)[1].id, p.id, 'no_existe');
  }

  personas.forEach((p, i) => {
    const enviado = p.completados > 0 && i % 3 === 0;
    sql.push(`INSERT INTO encuestados (id, campana_id, token, nombre, correo, gerencia, seccion, estado, actualizado, origen, creado, pin_hash, pin_sal, ultimo_acceso) VALUES (${q(p.id)}, ${q(C)}, ${q('demoreporte-token-' + String(i + 1).padStart(3, '0') + '-0123456789')}, ${q(p.nombre)}, '', ${q(p.gerencia)}, ${q(p.seccion)}, ${q(enviado ? 'enviado' : p.totales.size ? 'en_curso' : 'pendiente')}, ${q(hace(1 + (i % 12)))}, 'carga', ${q(hace(20))}, 'demo', 'demo', ${q(hace(1 + (i % 12)))})`);
  });
  esp.usuarios = personas.length;
  esp.usuariosEnGerencias = personas.filter(p => p.gerencia !== 'BD DMS Proyect').length;
  esp.usuariosConAvance = personas.filter(p => p.completados > 0).length;
  esp.porRelevar = { total: 11, incluidos: 4, excluidos: 7 };
  esp.observados = { 'Ya no se hace': dobles.length + extras.length, 'Existe, pero no participo': 5 };
  // «Asignados por los usuarios» = agregados en la encuesta + todo proceso con una revisión «vigente» de alguien (completados, en curso y los sin iniciar que alguien eligió).
  // Los 4 marcadores llenados también los eligió su responsable («vigente»): cuentan como asignados y completados.
  const asignados = procesos.filter(p => p.fuente === 'nuevo' || p.participo);
  esp.asignados = { vigentes: asignados.length + esp.marcadoresLlenados.length, completados: asignados.filter(p => p.estado === 'C').length + esp.marcadoresLlenados.length };
  esp.pendientesPorUsuario = Object.fromEntries(personas.map(p => [p.nombre, { completados: p.completados, total: p.totales.size }]));
  return { sql, esperado: esp, personas, procesos };
}
