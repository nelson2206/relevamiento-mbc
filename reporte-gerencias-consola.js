/* Consola de MBC · «Reporte por gerencia (Excel)»: arma el libro de avance por gerencia (v4) con ExcelJS a partir de
 * GET /a/embudo/reporte-gerencias. Se carga desde admin.html; ExcelJS se descarga solo la primera vez que se pulsa el botón.
 * El libro lleva fórmulas vivas (no valores pegados) y sale marcado para recalcular al abrirlo en Excel.
 * Reglas y supuestos: docs/REPORTE-gerencias.md. En Node (pruebas) se usa con require(): armarLibro(ExcelJS, datos).
 */
(function(raiz, fabrica){
  if (typeof module === 'object' && module.exports) module.exports = fabrica(); else raiz.ReporteGerencias = fabrica();
})(this, function(){
  'use strict';

  var EXCELJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
  var TITULO = 'Inventario de procesos TDP 2026';

  // Paleta vigente del reporte (no se agregan colores).
  var AZUL = 'FF0B3D91', AZUL_MEDIO = 'FF2F6EDB', NARANJA = 'FFF28C28', AZUL_CLARO = 'FFE3EEFB', TEXTO = 'FF0B2545', NARANJA_CLARO = 'FFFDEBD3', BORDE = 'FFC9DAF2', GRIS = 'FF6B7A99', BLANCO = 'FFFFFFFF';

  // Las 18 gerencias del reporte, en su orden: nombre de la hoja y nombre como figura en el Resumen (el de la campaña).
  // Tercer dato (opcional): nombres anteriores que se aceptan como alias mientras la base conserve el nombre viejo (el renombre en la base se hace desde la pestaña Reasignación); el libro siempre muestra el nombre actual.
  // Retirar el alias cuando la migración 028 esté aplicada en producción.
  var GERENCIAS = [
    ['Conectividad', 'Gerencia de Conectividad'], ['Cadena de Valor', 'Gerencia de Cadena de Valor'], ['Administración', 'Gerencia de Administración'], ['Marketing', 'Gerencia de Marketing'],
    ['Desarrollo Concesionarios', 'Gerencia de Desarrollo de Concesionarios'], ['Control Interno', 'Gerencia de Control Interno'], ['Tecnología y Transf. Digital', 'Gerencia de Tecnología y Transformación Digital'],
    ['Proyectos', 'Gerencia de Proyectos'], ['Finanzas Contab. y Compras', 'Gerencia de Finanzas, Contabilidad y Compras'], ['Planificación y Producto', 'Gerencia de Planificación y Producto'],
    ['Transversal', 'Transversal'], ['Logística', 'Gerencia Logística'], ['Estrategia Comercial', 'Gerencia de Estrategia Comercial y Operaciones', ['Gerencia de Estrategia Comercial y Operadores']], ['Servicio', 'Gerencia de Servicio'],
    ['Recursos Humanos', 'Gerencia de Recursos Humanos'], ['Planeamiento Corporativo', 'Gerencia de Planeamiento Corporativo y Asuntos Corporativos'], ['Kinto', 'Gerencia de Kinto'], ['Legal', 'Gerencia Legal']
  ];
  var TODAS = 'Todas las secciones';

  function sinTildes(s){ return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
  function esp(a, b){ return String(a).localeCompare(String(b), 'es'); }
  function col(n){ var s = ''; while (n > 0){ var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }
  function q(nombre){ return "'" + String(nombre).replace(/'/g, "''") + "'"; }          // nombre de hoja dentro de una fórmula
  function nombreHoja(s){ return String(s).replace(/[\[\]:*?\/\\]/g, ' ').trim().slice(0, 31); }
  function rango(hoja, c, t){ return (hoja ? q(hoja) + '!' : '') + '$' + c + '$' + t.ini + ':$' + c + '$' + t.fin; }
  function fechaCorte(corte){ var m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?/.exec(corte || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' ' + m[4] : '') + ' (hora de Lima)' : String(corte || ''); }

  // ---------------------------------------------------------------- estilos
  function fuente(o){ return Object.assign({name: 'Calibri', size: 10, color: {argb: TEXTO}}, o || {}); }
  function relleno(argb){ return {type: 'pattern', pattern: 'solid', fgColor: {argb: argb}}; }
  var BORDE_FILA = {bottom: {style: 'thin', color: {argb: BORDE}}};
  function estilo(c, o){
    if (o.font) c.font = fuente(o.font);
    if (o.fill) c.fill = relleno(o.fill);
    if (o.border) c.border = BORDE_FILA;
    if (o.align) c.alignment = o.align;
    if (o.fmt) c.numFmt = o.fmt;
    return c;
  }
  var E = {
    titulo: function(c, tam){ estilo(c, {font: {bold: true, size: tam || 18, color: {argb: AZUL}}}); },
    sub: function(c){ estilo(c, {font: {size: 10, color: {argb: AZUL_MEDIO}}}); },
    cabecera: function(c, fondo, texto){ estilo(c, {font: {bold: true, color: {argb: texto || BLANCO}}, fill: fondo || AZUL, align: {vertical: 'middle', wrapText: true}}); },
    fila: function(c, o){ estilo(c, Object.assign({font: {}, border: true, align: {vertical: 'top', wrapText: true}}, o || {})); }
  };
  function nuevaHoja(wb, nombre, tab, congelar){
    var ws = wb.addWorksheet(nombre, {properties: {tabColor: {argb: tab}}, views: congelar ? [{state: 'frozen', xSplit: congelar[0], ySplit: congelar[1], showGridLines: true}] : [{showGridLines: true}]});
    ws.getColumn(1).width = 2;
    return ws;
  }
  function anchos(ws, lista){ lista.forEach(function(w, i){ ws.getColumn(i + 2).width = w; }); }

  // ---------------------------------------------------------------- reparto de datos por gerencia
  // Cada gerencia de la campaña se ubica por su nombre (sin tildes ni mayúsculas). Una que no está en la lista de 18 y tiene procesos vigentes
  // recibe su propia hoja al final (nunca se pierden datos); las que solo tienen personas se avisan en «Cruce y notas».
  function repartir(datos){
    var entradas = GERENCIAS.map(function(g){ return {hoja: g[0], nombre: g[1], clave: sinTildes(g[1]), procesos: [], extra: false}; });
    var porClave = {}; entradas.forEach(function(e){ porClave[e.clave] = e; });
    GERENCIAS.forEach(function(g, i){ (g[2] || []).forEach(function(a){ porClave[sinTildes(a)] = entradas[i]; }); });   // alias: el nombre anterior cae en la misma hoja
    var sinHoja = {};
    function ubicar(nombre, conProcesos){
      var k = sinTildes(nombre), e = porClave[k];
      if (e) return e;
      if (conProcesos){
        var usadas = {}; entradas.forEach(function(x){ usadas[sinTildes(x.hoja)] = 1; });
        var hoja = nombreHoja(String(nombre).replace(/^gerencia (de )?/i, '')) || 'Sin gerencia', base = hoja, n = 2;
        while (usadas[sinTildes(hoja)]) hoja = base.slice(0, 28) + ' ' + (n++);
        e = {hoja: hoja, nombre: nombre, clave: k, procesos: [], extra: true}; entradas.push(e); porClave[k] = e; return e;
      }
      sinHoja[nombre] = 1; return null;
    }
    // Nombre de hoja propio de la gerencia (campo editable en la herramienta, hasta 31 caracteres): reemplaza al derivado del nombre.
    var propios = {}; Object.keys(datos.hojas || {}).forEach(function(g){ propios[sinTildes(g)] = nombreHoja(datos.hojas[g]); });
    datos.procesos.forEach(function(p){ ubicar(p.gerencia, true).procesos.push(p); });
    var usuarios = datos.usuarios.map(function(u){ var e = ubicar(u.gerencia, false); return Object.assign({}, u, {gerenciaTxt: e ? e.nombre : u.gerencia, _e: e}); });
    // Una gerencia sin procesos ni usuarios no tiene hoja (se oculta, no se borra). Una con usuarios pero sin procesos sí se muestra.
    var conUsuarios = {}; usuarios.forEach(function(u){ if (u._e) conUsuarios[u._e.clave] = 1; });
    entradas = entradas.filter(function(e){ return e.procesos.length || e.extra || conUsuarios[e.clave]; });
    entradas.forEach(function(e){ if (propios[e.clave]) e.hoja = propios[e.clave]; });
    usuarios.forEach(function(u){ u.orden = u._e ? entradas.indexOf(u._e) : 9999; delete u._e; });
    usuarios.sort(function(a, b){ return a.orden - b.orden || esp(a.seccion, b.seccion) || esp(a.usuario, b.usuario); });
    var nombreActual = function(nombre){ var e = porClave[sinTildes(nombre)]; return e ? e.nombre : nombre; };   // nombre vigente de una gerencia (resuelve alias)
    return {entradas: entradas, usuarios: usuarios, sinHoja: Object.keys(sinHoja), nombreActual: nombreActual};
  }

  // ---------------------------------------------------------------- hoja de una gerencia
  function textoUsuarios(p, pendiente){
    if (p.por_mbc) return p.respondieron.length ? 'MBC; ' + p.respondieron.join(', ') : 'MBC';   // completado por MBC (entrevista realizada): MBC figura como realizador
    if (p.respondieron.length) return p.respondieron.join(', ');
    // Un proceso puede quedar completo sin respuestas escritas (puntos «no aplica», campos validados de la matriz o confirmaciones): no se deja la celda en blanco.
    if (!pendiente) return p.estado === 'Completado' ? (p.participan.length ? 'Cerrado sin respuestas escritas · ' + p.participan.join(', ') : 'Cerrado sin respuestas escritas (validación de la matriz)') : '';
    return p.participan.length ? 'Asignado a ' + p.participan.join(', ') : 'Sin responsable registrado';
  }
  function textoPuntos(p){
    if (p.estado !== 'En curso') return '';
    if (p.formato_anterior) return 'Formato anterior: revisar en la matriz';
    return p.puntos_pendientes.length ? p.puntos_pendientes.map(function(x){ return x.codigo; }).join('; ') : 'Sin información';
  }  function ordenar(lista, porEstado){
    return lista.slice().sort(function(a, b){
      return (porEstado ? (a.estado === 'En curso' ? 0 : 1) - (b.estado === 'En curso' ? 0 : 1) : 0) || esp(a.seccion, b.seccion) || esp(a.proceso, b.proceso) || esp(a.subproceso, b.subproceso);
    });
  }
  // Escribe una tabla (título, encabezado y filas). Si no hay filas deja una fila de aviso para que el rango de las fórmulas siga siendo válido.
  // Devuelve el rango de datos y la fila siguiente. La columna Q (oculta) marca con 1 los procesos que los usuarios agregaron o eligieron.
  function tabla(ws, fila, titulo, fondo, cabeceras, filas, ultima, vacio){
    for (var c = 2; c <= ultima; c++) estilo(ws.getCell(fila, c), {font: {bold: true, size: 12, color: {argb: BLANCO}}, fill: fondo, align: {vertical: 'middle'}});
    ws.getCell(fila, 2).value = titulo;
    cabeceras.forEach(function(h, i){
      var celda = ws.getCell(fila + 1, i + 2); celda.value = h;
      if (fondo === NARANJA) E.cabecera(celda, NARANJA_CLARO, TEXTO); else E.cabecera(celda, AZUL_MEDIO);
    });
    var ini = fila + 2;
    if (!filas.length){
      ws.getCell(ini, 3).value = vacio;
      for (var k = 2; k <= ultima; k++) E.fila(ws.getCell(ini, k), {font: {italic: true, color: {argb: GRIS}}});
      return {ini: ini, fin: ini, n: 0, siguiente: ini + 2};
    }
    filas.forEach(function(f, i){
      f.valores.forEach(function(v, j){
        var celda = ws.getCell(ini + i, j + 2); celda.value = v;
        if (j === 3) E.fila(celda, f.estiloEstado);
        else if (j === 6) E.fila(celda, {font: {italic: true, color: {argb: GRIS}}});   // «Puntos por resolver» (solo en pendientes)
        else E.fila(celda);
      });
      ws.getCell(ini + i, 17).value = f.asignado ? 1 : 0;
    });
    return {ini: ini, fin: ini + filas.length - 1, n: filas.length, siguiente: ini + filas.length + 1};
  }
  var ESTILO_ESTADO = {
    'Completado': {font: {bold: true, color: {argb: AZUL}}, fill: AZUL_CLARO},
    'En curso': {font: {bold: true, color: {argb: BLANCO}}, fill: NARANJA},
    'Sin iniciar': {font: {bold: true, color: {argb: TEXTO}}, fill: NARANJA_CLARO}
  };
  function filaProceso(p, pendiente){
    var v = [p.seccion, p.proceso, p.subproceso, p.estado, textoUsuarios(p, pendiente), p.origen];
    if (pendiente) v.push(textoPuntos(p));
    return {valores: v, estiloEstado: ESTILO_ESTADO[p.estado], asignado: p.fuente === 'nuevo' || p.participan.length > 0};
  }

  // Trazabilidad de la reasignación (columnas R a T, a la derecha de las ocultas): de dónde viene el proceso, quién lo completó (coincide con la gerencia destino)
  // y quiénes respondieron desde otras gerencias (solo información). Los procesos que migraron se resaltan.
  function trazabilidad(ws, t, lista, fondo){
    var cab = ['Gerencia de Origen (Inventario Anterior)', 'Completó (usuario o MBC)', 'Respondieron desde otras gerencias (información)'];
    cab.forEach(function(h, i){
      var c = ws.getCell(t.ini - 1, 18 + i); c.value = h; if (fondo === NARANJA) E.cabecera(c, NARANJA_CLARO, TEXTO); else E.cabecera(c, AZUL_MEDIO);
      estilo(ws.getCell(t.ini - 2, 18 + i), {font: {bold: true, size: 12, color: {argb: BLANCO}}, fill: fondo});
    });
    if (!t.n) return;
    lista.forEach(function(p, i){
      var f = t.ini + i, o = ws.getCell(f, 18), c = ws.getCell(f, 19), x = ws.getCell(f, 20);
      o.value = p.stopper_abierto ? 'Stopper abierto (' + p.stopper_abierto + '): pendiente de resolver' : p.migrado ? p.gerencia_origen + ' · ' + p.seccion_origen : p.origen_txt;
      c.value = p.por_mbc ? 'MBC' : (p.completo_por || []).join(', ');
      x.value = (p.otros_respondieron || []).map(function(u){ return u.nombre + ' (' + u.gerencia + ')'; }).join('; ');
      E.fila(o, p.migrado || p.stopper_abierto ? {font: {bold: true, color: {argb: TEXTO}}, fill: NARANJA_CLARO} : undefined); E.fila(c); E.fila(x, {font: {italic: true, color: {argb: GRIS}}});
    });
  }

  function hojaGerencia(wb, e, corte, usuarios){
    var comp = ordenar(e.procesos.filter(function(p){ return p.estado === 'Completado'; }));
    var pend = ordenar(e.procesos.filter(function(p){ return p.estado === 'En curso' || p.estado === 'Sin iniciar'; }), true);
    var nMbc = comp.filter(function(p){ return p.por_mbc; }).length;
    var nRel = e.procesos.filter(function(p){ return p.por_relevar; }).length;
    var ws = nuevaHoja(wb, e.hoja, comp.length ? AZUL : NARANJA, [1, 6]);
    anchos(ws, [34, 40, 46, 21, 44, 26, 52, 3, 13, 13, 13, 13, 13, 13, 13, 13]);
    ws.getColumn(2).width = 34;
    for (var c = 10; c <= 17; c++) ws.getColumn(c).hidden = true;
    ws.getColumn(18).width = 40; ws.getColumn(19).width = 34; ws.getColumn(20).width = 50;

    ws.getCell('B1').value = e.nombre; E.titulo(ws.getCell('B1'));
    ws.getCell('B2').value = TITULO + ' · corte ' + fechaCorte(corte) + '. Procesos completados y pendientes de terminar.'; E.sub(ws.getCell('B2'));
    if (nMbc){ ws.getCell('B3').value = nMbc + ' de los procesos completados figuran como completados por MBC (entrevista realizada): no son validación ni información nueva de un usuario.'; estilo(ws.getCell('B3'), {font: {italic: true, size: 9, color: {argb: NARANJA}}}); }
    if (nRel){ ws.getCell('B7').value = nRel + ' de los procesos de esta hoja vienen de un marcador «Procesos de la sección … (por relevar)» que los usuarios sí llenaron: se cuentan con normalidad y su origen lo indica.'; estilo(ws.getCell('B7'), {font: {italic: true, size: 9, color: {argb: NARANJA}}}); }
    // Tablas (completados → pendientes), desde la fila 8.
    var cab = ['Sección', 'Proceso', 'Subproceso', 'Estado', 'Completado por (usuarios / MBC)', 'Origen del proceso'];
    var tc = tabla(ws, 8, 'PROCESOS COMPLETADOS (' + comp.length + ')', AZUL, cab, comp.map(function(p){ return filaProceso(p, false); }), 7, 'Sin procesos completados todavía');
    var tp = tabla(ws, tc.siguiente, 'PROCESOS PENDIENTES DE TERMINAR (' + pend.length + ')', NARANJA, ['Sección', 'Proceso', 'Subproceso', 'Estado', 'Usuarios que respondieron / asignados', 'Origen del proceso', 'Puntos por resolver'],
      pend.map(function(p){ return filaProceso(p, true); }), 8, 'Sin procesos pendientes');

    trazabilidad(ws, tc, comp, AZUL); trazabilidad(ws, tp, pend, NARANJA);

    // Tarjetas (fila 4 a 6). Solo B5:F5 responden al buscador; J5:N5 guardan los totales sin filtro para el Resumen.
    var tarjetas = [['B', 'PROCESOS VIGENTES', 'en el inventario'], ['C', 'COMPLETADOS', 'por usuarios o por MBC'], ['D', 'PENDIENTES', 'en curso + sin iniciar'], ['E', '% AVANCE', 'completados / vigentes'], ['F', 'USUARIOS CON AVANCE', 'con avance de cargados']];
    tarjetas.forEach(function(t){
      E.cabecera(ws.getCell(t[0] + '4'), AZUL); ws.getCell(t[0] + '4').value = t[1];
      estilo(ws.getCell(t[0] + '5'), {font: {bold: true, size: 20, color: {argb: AZUL}}, align: {horizontal: 'left'}});
      ws.getCell(t[0] + '6').value = t[2]; estilo(ws.getCell(t[0] + '6'), {font: {size: 9, color: {argb: AZUL_MEDIO}}});
    });
    ws.getCell('E5').numFmt = '0.0%';
    ws.getRow(1).height = 26; ws.getRow(5).height = 30; ws.getRow(4).height = 30;

    // Buscador de sección (H4:H5) y su lista (P, oculta).
    var secs = {}; e.procesos.forEach(function(p){ secs[p.seccion] = 1; });
    var lista = [TODAS].concat(Object.keys(secs).sort(esp));
    E.cabecera(ws.getCell('H4'), NARANJA); ws.getCell('H4').value = 'SECCIÓN (FILTRO)';
    estilo(ws.getCell('H5'), {font: {bold: true, color: {argb: AZUL}}, fill: NARANJA_CLARO, align: {horizontal: 'center', vertical: 'middle', wrapText: true}});
    ws.getCell('H5').value = TODAS;
    ws.getCell('H5').dataValidation = {type: 'list', allowBlank: false, formulae: ['$P$5:$P$' + (4 + lista.length)], showErrorMessage: true, errorTitle: 'Sección', error: 'Elige una sección de la lista.'};
    ws.getCell('H6').value = 'Cambia solo estas tarjetas; las tablas y el Resumen no cambian'; estilo(ws.getCell('H6'), {font: {size: 9, color: {argb: AZUL_MEDIO}}, align: {vertical: 'top', wrapText: true}});
    ws.getCell('P4').value = 'Lista de secciones'; lista.forEach(function(s, i){ ws.getCell(5 + i, 16).value = s; });
    ws.getCell('Q4').value = 'Asignado por usuarios (1 = agregado en la encuesta o elegido «participo»)';

    // Fórmulas. crit: con «Todas las secciones» las tarjetas leen los totales sin filtro; con una sección, cuentan solo sus filas.
    var rB = function(t){ return rango('', 'B', t); }, rE = function(t){ return rango('', 'E', t); };
    var gerEsc = e.nombre.replace(/"/g, '""'), uf = Math.max(5, 4 + usuarios.length);
    var uB = 'Usuarios!$B$5:$B$' + uf, uC = 'Usuarios!$C$5:$C$' + uf, uE = 'Usuarios!$E$5:$E$' + uf;
    // COUNTIFS lee * ? ~ del criterio como comodines: el nombre de la sección elegida en H5 se escapa antes de compararlo.
    var h5 = 'SUBSTITUTE(SUBSTITUTE(SUBSTITUTE($H$5,"~","~~"),"*","~*"),"?","~?")';
    var cuenta = function(t, est){ return 'COUNTIFS(' + rB(t) + ',' + h5 + ',' + rE(t) + ',"' + est + '")'; };
    ws.getCell('K5').value = {formula: 'COUNTIF(' + rE(tc) + ',"Completado")'};
    ws.getCell('L5').value = {formula: 'COUNTIF(' + rE(tp) + ',"En curso")+COUNTIF(' + rE(tp) + ',"Sin iniciar")'};
    ws.getCell('M5').value = {formula: 'COUNTIF(' + rango('', 'F', tc) + ',"MBC")+COUNTIF(' + rango('', 'F', tc) + ',"MBC;*")'};   // de los completados, los que completó MBC (ya están dentro de K5)
    ws.getCell('J5').value = {formula: 'K5+L5'};
    ws.getCell('N5').value = {formula: 'COUNTIFS(' + uB + ',"' + gerEsc + '",' + uE + ',"Con avance")&" de "&COUNTIF(' + uB + ',"' + gerEsc + '")'};
    ws.getCell('C5').value = {formula: 'IF($H$5="' + TODAS + '",K5,' + cuenta(tc, 'Completado') + ')'};
    ws.getCell('D5').value = {formula: 'IF($H$5="' + TODAS + '",L5,' + cuenta(tp, 'En curso') + '+' + cuenta(tp, 'Sin iniciar') + ')'};
    ws.getCell('B5').value = {formula: 'C5+D5'};
    ws.getCell('E5').value = {formula: 'IF(B5=0,"",C5/B5)'};
    ws.getCell('F5').value = {formula: 'IF($H$5="' + TODAS + '",N5,COUNTIFS(' + uB + ',"' + gerEsc + '",' + uC + ',' + h5 + ',' + uE + ',"Con avance")&" de "&COUNTIFS(' + uB + ',"' + gerEsc + '",' + uC + ',' + h5 + '))'};
    ['J4', 'K4', 'L4', 'M4', 'N4'].forEach(function(a, i){ ws.getCell(a).value = ['Vigentes', 'Completados', 'Pendientes', 'Completados por MBC (incluidos)', 'Usuarios con avance'][i] + ' (sin filtro)'; });
    return {hoja: e.hoja, nombre: e.nombre, comp: tc, entr: null, pend: tp, nComp: comp.length, nMbc: nMbc, nPend: pend.length};
  }

  // ---------------------------------------------------------------- Usuarios
  function hojaUsuarios(wb, usuarios, corte){
    var ws = nuevaHoja(wb, 'Usuarios', NARANJA, [1, 4]);
    anchos(ws, [44, 44, 32, 20, 11, 14, 16, 14, 14, 14, 16]);
    ws.getCell('B1').value = 'Usuarios · situación de llenado'; E.titulo(ws.getCell('B1'));
    ws.getCell('B2').value = usuarios.length + ' usuarios cargados (corte ' + fechaCorte(corte) + '). Con avance = al menos 1 proceso terminado por el usuario. % avance del usuario = completados ÷ (completados + pendientes); vacío si no tiene procesos.';
    E.sub(ws.getCell('B2'));
    ['Gerencia', 'Sección', 'Usuario', 'Situación', 'Procesos iniciados', 'Procesos completados por el usuario', 'Procesos pendientes del usuario (total − completados)', 'Última actividad', 'Encuesta terminada', 'Listo para reunión de validación', '% avance del usuario']
      .forEach(function(h, i){ ws.getCell(4, i + 2).value = h; E.cabecera(ws.getCell(4, i + 2)); });
    ws.getRow(4).height = 45;
    usuarios.forEach(function(u, i){
      var r = 5 + i, v = [u.gerenciaTxt, u.seccion, u.usuario, {formula: 'IF(G' + r + '>0,"Con avance",IF(F' + r + '>0,"En proceso (parcial)","Sin avance"))'}, u.iniciados, u.completados, u.pendientes, u.ultima_actividad, u.encuesta_terminada,
        {formula: 'IF(E' + r + '="Con avance","SÍ","NO")'}, {formula: 'IF(G' + r + '+H' + r + '=0,"",G' + r + '/(G' + r + '+H' + r + '))'}];
      v.forEach(function(x, j){ var c = ws.getCell(r, j + 2); c.value = x; E.fila(c, {fill: AZUL_CLARO, align: j === 10 ? {horizontal: 'center', vertical: 'center'} : {vertical: 'top'}, fmt: j === 10 ? '0.0%' : undefined}); });
    });
    if (usuarios.length) ws.autoFilter = 'B4:L' + (4 + usuarios.length);
    return {ultima: Math.max(5, 4 + usuarios.length)};
  }

  // ---------------------------------------------------------------- Procesos observados
  function hojaObservados(wb, observados, corte){
    var ws = nuevaHoja(wb, 'Procesos observados', AZUL, [1, 4]);
    anchos(ws, [36, 36, 40, 40, 26, 40, 24]);
    ws.getCell('B1').value = 'Procesos observados'; E.titulo(ws.getCell('B1'));
    ws.getCell('B2').value = 'Procesos que los usuarios marcaron como «Ya no se hace» o «Existe, pero no participo» (corte ' + fechaCorte(corte) + '). Una fila por proceso y tipo; si varios usuarios lo definieron así, sus nombres van en la misma celda.';
    E.sub(ws.getCell('B2'));
    ['Gerencia', 'Sección', 'Proceso', 'Subproceso', 'Tipo de observación', 'Usuario(s) que lo definieron', 'Origen del proceso'].forEach(function(h, i){ ws.getCell(4, i + 2).value = h; E.cabecera(ws.getCell(4, i + 2)); });
    if (!observados.length){
      ws.getCell('C5').value = 'Ningún usuario marcó procesos como «Ya no se hace» o «Existe, pero no participo» a la fecha de corte.';
      for (var k = 2; k <= 8; k++) E.fila(ws.getCell(5, k), {font: {italic: true, color: {argb: GRIS}}});
    }
    observados.forEach(function(o, i){
      [o.gerencia, o.seccion, o.proceso, o.subproceso, o.tipo, o.usuarios.join(', '), o.origen].forEach(function(x, j){ var c = ws.getCell(5 + i, j + 2); c.value = x; E.fila(c, {fill: AZUL_CLARO}); });
    });
  }

  // ---------------------------------------------------------------- Resumen
  function hojaResumen(wb, hojas, uf, corte, datos){
    var incl = (datos.excluidos && datos.excluidos.incluidos_por_relevar) || 0;
    var ws = nuevaHoja(wb, 'Resumen', NARANJA);
    anchos(ws, [50, 14, 16, 14, 14, 14, 14, 14, 32, 14, 14, 14, 14, 14, 14, 18]);
    ws.getCell('B1').value = 'Avance por gerencia · ' + TITULO; E.titulo(ws.getCell('B1'), 20);
    ws.getCell('B2').value = 'Cruce de Trazabilidad del llenado (usuarios) con Inventario de procesos (respuestas). Cada gerencia tiene su hoja con procesos completados y pendientes.'; E.sub(ws.getCell('B2'));
    ws.getCell('B3').value = 'Si ves celdas vacías o en 0, pulsa «Habilitar edición»: el libro calcula sus cifras al abrirse en Excel.'; estilo(ws.getCell('B3'), {font: {italic: true, size: 9, color: {argb: NARANJA}}});
    estilo(ws.getCell('B4'), {font: {bold: true}}); ws.getCell('B4').value = 'Fecha de corte';
    estilo(ws.getCell('C4'), {font: {}}); ws.getCell('C4').value = fechaCorte(corte);
    var stoppers = datos.stoppers_abiertos;
    if (stoppers !== undefined){ estilo(ws.getCell('E4'), {font: {bold: true}}); ws.getCell('E4').value = 'Stoppers abiertos'; estilo(ws.getCell('F4'), {font: {bold: true, color: {argb: stoppers ? NARANJA : AZUL}}, align: {horizontal: 'center'}}); ws.getCell('F4').value = stoppers; }

    var ini = 14, fin = ini + hojas.length - 1, total = fin + 1, rd = function(c){ return '$' + c + '$' + ini + ':$' + c + '$' + fin; };
    // Tarjetas (B6:J8): cada una ocupa dos columnas.
    [['B', 'GERENCIAS CON AVANCE', 'COUNTIF(' + rd('D') + ',">0")', {formula: '"de "&COUNTIF(' + rd('C') + ',">0")&" con procesos vigentes"'}], ['D', 'PROCESOS COMPLETADOS', 'SUM(' + rd('D') + ')', 'por usuarios o por MBC'],
     ['F', 'COMPLETADOS POR MBC', 'SUM(' + rd('E') + ')', 'incluidos en completados'], ['H', 'USUARIOS CON AVANCE', 'SUM(' + rd('I') + ')', 'listos para reunión'],
     ['J', 'USUARIOS SIN AVANCE', 'SUM(' + rd('H') + ')-SUM(' + rd('I') + ')', 'por activar']].forEach(function(t, i){
      var c0 = t[0], c1 = col(c0.charCodeAt(0) - 64 + 1);
      E.cabecera(ws.getCell(c0 + '6'), AZUL); E.cabecera(ws.getCell(c1 + '6'), AZUL); ws.getCell(c0 + '6').value = t[1];
      estilo(ws.getCell(c0 + '7'), {font: {bold: true, size: 22, color: {argb: AZUL}}, align: {horizontal: 'left'}}); ws.getCell(c0 + '7').value = {formula: t[2]};
      estilo(ws.getCell(c0 + '8'), {font: {size: 9, color: {argb: AZUL_MEDIO}}}); ws.getCell(c0 + '8').value = t[3];
    });
    ws.getRow(6).height = 30; ws.getRow(7).height = 32;
    // Parámetros editables.
    [['9', '% de avance mínimo para agendar validación', 0.5, '0%'], ['10', 'Pendientes máximos para agendar (menos de)', 10, '0']].forEach(function(p){
      estilo(ws.getCell('B' + p[0]), {font: {bold: true}}); ws.getCell('B' + p[0]).value = p[1];
      estilo(ws.getCell('C' + p[0]), {font: {bold: true, color: {argb: AZUL}}, fill: NARANJA_CLARO, align: {horizontal: 'center'}, fmt: p[3]}); ws.getCell('C' + p[0]).value = p[2];
    });
    ws.getCell('D9').value = 'Se agenda si cumple cualquiera de los dos criterios (Transversal solo aplica el de %). Celdas editables.'; estilo(ws.getCell('D9'), {font: {size: 9, color: {argb: AZUL_MEDIO}}});

    // Tabla de gerencias.
    [['K12', 'M12', 'Inventario anterior'], ['N12', 'P12', 'Asignados por los usuarios en la encuesta']].forEach(function(g){ ws.mergeCells(g[0] + ':' + g[1]); E.cabecera(ws.getCell(g[0]), AZUL); ws.getCell(g[0]).alignment = {horizontal: 'center', vertical: 'middle', wrapText: true}; ws.getCell(g[0]).value = g[2]; });
    E.cabecera(ws.getCell('Q12'), AZUL); ws.getCell('Q12').value = 'Consultor';
    ['Gerencia (clic para abrir su hoja)', 'Procesos vigentes', 'Procesos completados', 'De ellos, por MBC', 'Procesos pendientes', '% avance (completados)', 'Usuarios cargados', 'Usuarios con avance', 'Estado',
     'Vigentes', 'Completados', '% avance', 'Vigentes*', 'Completados*', '% avance*', 'Agregados por el consultor (vigentes)'].forEach(function(h, i){ ws.getCell(13, i + 2).value = h; E.cabecera(ws.getCell(13, i + 2)); });
    ws.getRow(13).height = 45;
    var uB = 'Usuarios!$B$5:$B$' + uf, uE = 'Usuarios!$E$5:$E$' + uf;
    hojas.forEach(function(h, i){
      var r = ini + i, hs = q(h.hoja), tablas = [h.comp, h.pend];
      var suma = function(texto){ return tablas.map(function(t){ return 'COUNTIF(' + rango(h.hoja, 'G', t) + ',"' + texto + '")'; }).join('+'); };
      var asign = function(ts){ return ts.map(function(t){ return 'COUNTIF(' + rango(h.hoja, 'Q', t) + ',1)'; }).join('+'); };
      var f = [
        {formula: hs + '!J5'}, {formula: hs + '!K5'}, {formula: hs + '!M5'}, {formula: hs + '!L5'}, {formula: 'IF(C' + r + '=0,"",D' + r + '/C' + r + ')'},
        {formula: 'COUNTIF(' + uB + ',B' + r + ')'}, {formula: 'COUNTIFS(' + uB + ',B' + r + ',' + uE + ',"Con avance")'},
        {formula: 'IF(D' + r + '=0,IF(H' + r + '=0,"● Sin usuarios cargados","● Sin avance"),IF(OR(D' + r + '/C' + r + '>=$C$9,AND(B' + r + '<>"Transversal",F' + r + '<$C$10)),"▲ Listo para agendar validación","● Pendiente de llenado"))'},
        {formula: suma('Inventario anterior')}, {formula: 'COUNTIF(' + rango(h.hoja, 'G', h.comp) + ',"Inventario anterior")'}, {formula: 'IF(K' + r + '=0,"",L' + r + '/K' + r + ')'},
        {formula: asign(tablas)}, {formula: asign([h.comp])}, {formula: 'IF(N' + r + '=0,"",O' + r + '/N' + r + ')'}, {formula: suma('Agregado por el consultor*')}
      ];
      var c = ws.getCell(r, 2); c.value = {text: h.nombre, hyperlink: '#' + hs + '!B1'};
      estilo(c, {font: {bold: true, underline: true, color: {argb: AZUL_MEDIO}}, fill: AZUL_CLARO, border: true, align: {vertical: 'top'}});
      f.forEach(function(x, j){ var k = ws.getCell(r, j + 3); k.value = x; estilo(k, {font: {}, fill: AZUL_CLARO, border: true, align: {vertical: 'top'}, fmt: (j === 4 || j === 10 || j === 13) ? '0.0%' : undefined}); });
    });
    // Total: suma de las gerencias; los % son suma de completados ÷ suma de vigentes, no el promedio de porcentajes.
    var t = ws.getCell(total, 2); t.value = 'Total';
    ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'].forEach(function(c){
      var v = {C: 'SUM', D: 'SUM', E: 'SUM', F: 'SUM', H: 'SUM', I: 'SUM', K: 'SUM', L: 'SUM', N: 'SUM', O: 'SUM', Q: 'SUM'}[c];
      ws.getCell(c + total).value = v ? {formula: 'SUM(' + c + ini + ':' + c + fin + ')'} : c === 'G' ? {formula: 'IF(C' + total + '=0,"",D' + total + '/C' + total + ')'} : c === 'M' ? {formula: 'IF(K' + total + '=0,"",L' + total + '/K' + total + ')'} : c === 'P' ? {formula: 'IF(N' + total + '=0,"",O' + total + '/N' + total + ')'} : null;
    });
    for (var c = 2; c <= 17; c++) estilo(ws.getCell(total, c), {font: {bold: true, color: {argb: BLANCO}}, fill: AZUL, fmt: (c === 7 || c === 13 || c === 16) ? '0.0%' : undefined});
    var n = total + 2;
    ws.getCell('B' + n).value = 'Notas: Completados = procesos respondidos por usuarios en la herramienta (igual a la Trazabilidad) más los que MBC marcó como completados por entrevista (columna «De ellos, por MBC»; no son validación ni información nueva). Pendientes = en curso + sin iniciar. Los marcadores «Procesos de la sección … (por relevar)» sin llenar no se cuentan; los que los usuarios sí llenaron (' + incl + ') se cuentan como un proceso más (ver «Cruce y notas»).';
    ws.getCell('B' + (n + 1)).value = '* «Asignados por los usuarios» = procesos que un usuario agregó en la encuesta o eligió como «participo». Un proceso del inventario anterior que un usuario eligió cuenta en ambos grupos; por eso Inventario anterior + Asignados no suma los vigentes. El cuadre es: Inventario anterior + Agregados en la encuesta + Agregados por el consultor = Vigentes.';
    [n, n + 1].forEach(function(x){ estilo(ws.getCell('B' + x), {font: {size: 9, color: {argb: AZUL_MEDIO}}}); });
    var l = ws.getCell('B' + (n + 2)); l.value = {text: 'Ver procesos observados →', hyperlink: "#'Procesos observados'!B1"};
    estilo(l, {font: {bold: true, underline: true, color: {argb: AZUL_MEDIO}}, border: true, align: {vertical: 'top'}});
    ws.views = [{state: 'normal', showGridLines: true}];
    return ws;
  }

  // ---------------------------------------------------------------- Cruce y notas
  // Hoja «Bitácora de migraciones» (CA-26): lo que se revisa antes de enviar el reporte al cliente.
  function hojaBitacora(wb, eventos, corte){
    var ws = nuevaHoja(wb, 'Bitácora de migraciones', NARANJA, [1, 4]);
    anchos(ws, [7, 38, 30, 13, 28, 24, 28, 24, 30, 18, 36, 20, 17]);
    ws.getCell('B1').value = 'Bitácora de migraciones'; E.titulo(ws.getCell('B1'));
    ws.getCell('B2').value = 'Toda reubicación (automática, stopper resuelto o manual) y cambio de nombre, con quién la hizo. Hora de Lima. Corte ' + fechaCorte(corte) + '.'; E.sub(ws.getCell('B2'));
    ['N.º', 'Proceso', 'Subproceso', 'Estado', 'Gerencia de origen', 'Sección de origen', 'Gerencia actual', 'Sección actual', 'Quién respondió', 'Criterio', 'Motivo', 'Usuario', 'Fecha y hora (Lima)']
      .forEach(function(h, i){ var c = ws.getCell(4, i + 2); c.value = h; E.cabecera(c, AZUL_MEDIO); });
    if (!eventos.length){ ws.getCell(5, 3).value = 'Sin migraciones registradas'; E.fila(ws.getCell(5, 3), {font: {italic: true, color: {argb: GRIS}}}); return ws; }
    eventos.forEach(function(x, i){
      var v = [x.n, x.proceso, x.subproceso, x.estado, x.gerencia_origen, x.seccion_origen, x.gerencia_actual, x.seccion_actual, x.respondio, x.criterio + (x.deshecho ? ' (deshecho)' : ''), x.motivo, x.usuario, x.fecha];
      v.forEach(function(val, j){ E.fila(ws.getCell(5 + i, j + 2), undefined); ws.getCell(5 + i, j + 2).value = val; });
    });
    return ws;
  }

  function hojaCruce(wb, datos, rep, hojas, corte){
    var ws = nuevaHoja(wb, 'Cruce y notas', NARANJA);
    anchos(ws, [34, 130]);
    ws.getCell('B1').value = 'Cruce y notas metodológicas'; E.titulo(ws.getCell('B1'));
    E.cabecera(ws.getCell('B4')); E.cabecera(ws.getCell('C4')); ws.getCell('B4').value = 'Tema'; ws.getCell('C4').value = 'Detalle';
    var n = function(estado){ return datos.procesos.filter(function(p){ return p.estado === estado; }).length; };
    var vig = datos.procesos.length, comp = n('Completado'), mbc = datos.procesos.filter(function(p){ return p.por_mbc; }).length, pend = n('En curso') + n('Sin iniciar');
    var pct = vig ? (Math.round(comp / vig * 1000) / 10).toString().replace('.', ',') + ' %' : 's/d';
    var sinHoja = rep.sinHoja.length ? 'Gerencias con personas cargadas pero sin procesos vigentes, por lo que no tienen hoja: ' + rep.sinHoja.join('; ') + '.' : 'Todas las gerencias con personas cargadas tienen hoja.';
    var extras = rep.entradas.filter(function(e){ return e.extra; }).map(function(e){ return e.nombre; });
    var filas = [
      ['Fuentes', 'Estado de cobertura de cada proceso, respuestas, revisiones y selección de procesos de la herramienta, con corte ' + fechaCorte(corte) + '. Todo se calcula al momento de generar el reporte.'],
      ['Procesos completados', comp + ' de ' + vig + ' vigentes (' + pct + '): procesos que los usuarios respondieron en la herramienta (cobertura «Respondido») más los que MBC marcó como completados por entrevista. Se muestran todas las personas que respondieron, incluso quien cubrió solo algunas preguntas.'],
      ['Completados por MBC', mbc + ' de los completados figuran con «MBC» como realizador: el equipo los marcó como completados por entrevista (pestaña Entrevistas → «Completar procesos»). No significa que estén validados ni que se haya cargado información nueva; no cambian la Trazabilidad, el panel del cliente ni las cifras por usuario. Si además respondieron usuarios, aparecen «MBC» y sus nombres. [A VALIDAR] la lista contra la que maneja el equipo.'],
      ['Pendientes de terminar', 'Vigentes − completados = ' + pend + ' (' + n('En curso') + ' «En curso» y ' + n('Sin iniciar') + ' «Sin iniciar»). En cada hoja, vigentes = completados + pendientes.'],
      ['Criterio «Listo para agendar»', 'Gerencia con al menos 1 proceso completado que cumpla cualquiera: % de avance ≥ el mínimo o menos pendientes que el máximo (Transversal solo aplica el de %). Los umbrales son editables en C9 y C10 del Resumen. Los completados por MBC cuentan como completados.'],
      ['Usuarios del proceso', 'En completados: «MBC» si lo marcó el equipo, seguido de todas las personas que respondieron; si el proceso se cerró sin respuestas escritas (puntos «no aplica», campos validados de la matriz o confirmaciones) dice «Cerrado sin respuestas escritas». En pendientes: quienes ya respondieron; si nadie respondió, «Asignado a» seguido de quienes eligieron el proceso como «participo»; si no hay ninguno, «Sin responsable registrado».'],
      ['Usuarios con avance', 'Usuarios con al menos 1 proceso terminado por sí mismos. La hoja Usuarios muestra a todas las personas cargadas (' + datos.usuarios.length + '); el Resumen solo cuenta las de las gerencias con hoja.'],
      ['Gerencias fuera de la lista', sinHoja + (extras.length ? ' Gerencias con procesos que no estaban en la lista de 18 y recibieron hoja propia al final: ' + extras.join('; ') + '.' : '')],
      ['Procesos «por relevar»', 'Marcadores «Procesos de la sección … (por relevar)» creados por el consultor: ' + (datos.excluidos.por_relevar + datos.excluidos.incluidos_por_relevar) + ' en total. Se excluyeron ' + datos.excluidos.por_relevar + ' sin llenar (nadie respondió nada: no cuentan en vigentes, completados, pendientes, observados ni en los conteos por usuario). Se incluyeron ' + datos.excluidos.incluidos_por_relevar + ' llenados por usuarios (' + datos.excluidos.incluidos_por_relevar_completados + ' completados y ' + (datos.excluidos.incluidos_por_relevar - datos.excluidos.incluidos_por_relevar_completados) + ' en curso): cuentan como un proceso más y su origen dice «Agregado por el consultor · marcador «por relevar»». «Llenado» = la regla de cobertura (alguien respondió al menos una pregunta). La Trazabilidad oficial incluye todos los marcadores, por eso sus vigentes son más. [A VALIDAR] la definición de «llenado» con el equipo.'],
      ['Buscador de sección', 'En cada hoja de gerencia, la celda H5 filtra solo las tarjetas de avance; las tablas no se ocultan y el Resumen siempre muestra los totales sin filtro. La lista de secciones está en las columnas ocultas de la hoja (P en adelante). Las secciones de los procesos no siempre tienen usuarios cargados: ahí «Usuarios con avance» muestra «0 de 0».'],
      ['Inventario anterior vs asignados', 'Resumen K:Q. «Asignados» = procesos agregados en la encuesta + procesos que al menos un usuario eligió como «participo» (columna oculta Q de cada hoja). Un proceso del inventario anterior elegido por un usuario cuenta en ambos grupos. Cuadre: Inventario anterior + Agregados en la encuesta + Agregados por el consultor = Vigentes. El % de asignados cuenta como completado el proceso respondido por cualquier persona o completado por MBC. [A VALIDAR]'],
      ['Puntos por resolver', 'Columna H de los pendientes. Solo se llena en procesos «En curso»; en «Sin iniciar» queda vacía. Muestra los códigos P<pregunta>.<punto> de lo que ninguna persona ha cubierto todavía (un punto «no aplica» cuenta como resuelto). Leyenda: ' +
        datos.leyenda_puntos.map(function(x){ return x.codigo + ' = ' + x.etiqueta; }).join(' · ')],
      ['Procesos observados', 'Hoja con los procesos marcados «Ya no se hace» o «Existe, pero no participo» (' + datos.observados.length + ' filas). Es informativa: no modifica ninguna cifra. Los «Existe, pero no participo» siguen vigentes; un «Ya no se hace» sale de vigentes solo si nadie más dice que lo hace.'],
      ['Reasignación y trazabilidad', 'Cada proceso está bajo la gerencia y sección de quien lo completó (formulario completo); solo migra un proceso completado por un usuario de otra gerencia. En curso, sin iniciar, completado por MBC y misma gerencia no se mueven. Las columnas R a T de cada hoja muestran de dónde viene, quién lo completó y quiénes respondieron desde otras gerencias (solo información). Detalle de cada movimiento en la hoja «Bitácora de migraciones». Stoppers abiertos al corte: ' + (datos.stoppers_abiertos || 0) + '.'],
      ['Cómo se calcula', 'El libro usa fórmulas de Excel y se recalcula al abrirlo. Algunas vistas previas (correo, móvil, SharePoint) pueden mostrar celdas vacías hasta abrirlo en Excel.']
    ];
    filas.forEach(function(f, i){
      var a = ws.getCell(5 + i, 2), b = ws.getCell(5 + i, 3); a.value = f[0]; b.value = f[1];
      estilo(a, {font: {bold: true, color: {argb: AZUL}}, border: true, align: {vertical: 'top', wrapText: true}}); estilo(b, {font: {}, border: true, align: {vertical: 'top', wrapText: true}});
    });
  }

  // ---------------------------------------------------------------- libro completo
  function armarLibro(ExcelJS, datos){
    var wb = new ExcelJS.Workbook();
    wb.creator = 'MBC · Relevamiento de procesos'; wb.created = new Date();
    wb.calcProperties = {fullCalcOnLoad: true};
    var rep = repartir(datos), corte = datos.corte;
    // El Resumen va primero, pero necesita saber de las demás hojas: se arma al final y se reordena.
    var hojas = rep.entradas.map(function(e){ return hojaGerencia(wb, e, corte, rep.usuarios); });
    var uf = hojaUsuarios(wb, rep.usuarios, corte).ultima;
    hojaObservados(wb, datos.observados.map(function(o){ return Object.assign({}, o, {gerencia: rep.nombreActual(o.gerencia)}); }), corte);
    hojaCruce(wb, datos, rep, hojas, corte);
    hojaBitacora(wb, datos.bitacora || [], corte);
    var res = hojaResumen(wb, hojas, uf, corte, datos);
    wb.worksheets.forEach(function(w, i){ w.orderNo = i + 1; }); res.orderNo = 0;   // Resumen primero
    return wb;
  }

  // ---------------------------------------------------------------- botón de la consola
  function cargarExcelJS(){
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    return new Promise(function(ok, mal){
      var s = document.createElement('script'); s.src = EXCELJS_URL; s.async = true;
      s.onload = function(){ window.ExcelJS ? ok(window.ExcelJS) : mal(new Error('ExcelJS no se cargó')); };
      s.onerror = function(){ mal(new Error('No se pudo descargar ExcelJS (revisa la conexión)')); };
      document.head.appendChild(s);
    });
  }
  // opciones: {api, campana, boton}. Al terminar devuelve el botón a su texto.
  function exportar(o){
    var boton = o.boton, texto = boton.textContent; boton.disabled = true; boton.textContent = 'Preparando…';
    Promise.all([cargarExcelJS(), o.api('/a/embudo/reporte-gerencias?campana_id=' + encodeURIComponent(o.campana.id), null, {cache: 'no-store'})]).then(function(r){
      if (r[1].stoppers_abiertos > 0 && !window.confirm('Hay ' + r[1].stoppers_abiertos + ' stoppers abiertos (procesos que no se pudieron reubicar solos). El reporte los mostrará en su gerencia actual. ¿Emitir el reporte de todos modos?')) return;
      var wb = armarLibro(r[0], r[1]);
      return wb.xlsx.writeBuffer().then(function(buf){
        var dia = /^\d{4}-\d{2}-\d{2}/.test(r[1].corte || '') ? r[1].corte.slice(0, 10) : new Date().toISOString().slice(0, 10);
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([buf], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
        a.download = 'Reporte_Avance_Inventario_Procesos_TDP_' + dia + '_v4.xlsx';
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
      });
    }).catch(function(err){ alert('No se pudo generar el reporte por gerencia: ' + err.message); })
      .then(function(){ boton.disabled = false; boton.textContent = texto; });
  }

  return {armarLibro: armarLibro, exportar: exportar, GERENCIAS: GERENCIAS, repartir: repartir};
});
