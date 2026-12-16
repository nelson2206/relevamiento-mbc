/* Pestaña «Reasignación» de la consola (solo administración MBC): vista previa y aplicación de la reasignación automática, bandeja de stoppers, mover procesos,
 * renombrar gerencias y secciones, y bitácora. Habla con /a/reasignacion/*. Reglas en docs/REASIGNACION.md. Se carga desde admin.html. */
(function(raiz){
  'use strict';
  var A = null, cont = null, ES = {};   // A: {api, campana, alIniciar}
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); }
  function sinTildes(s){ return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
  function q(sel, r){ return (r || cont).querySelector(sel); }
  function id(){ return encodeURIComponent(A.campana.id); }
  function get(ruta, params){ return A.api('/a/reasignacion/' + ruta + '?campana_id=' + id() + (params || '')); }
  function post(ruta, cuerpo){ return A.api('/a/reasignacion/' + ruta, Object.assign({campana_id: A.campana.id}, cuerpo)); }
  function aviso(txt, malo){ var m = q('#raMsg'); if (m){ m.textContent = txt; m.style.color = malo ? '#b42318' : ''; } }
  function falla(e){ aviso(e && e.message ? e.message : String(e), true); }

  // Ventana propia (sin depender de las de admin.html): html con data-r="si|no"; devuelve una promesa con el nodo si confirmó.
  function ventana(html, listo){
    return new Promise(function(res){
      var d = document.createElement('dialog');
      d.style.cssText = 'max-width:780px;width:calc(100% - 32px);border:1px solid var(--line);border-radius:14px;padding:0;background:var(--card);color:var(--ink)';
      d.innerHTML = '<div style="padding:18px 20px">' + html + '</div>'; document.body.appendChild(d);
      var fin = function(v){ if (d.open) d.close(); d.remove(); res(v ? d : null); };
      d.addEventListener('cancel', function(e){ e.preventDefault(); fin(false); });
      d.addEventListener('click', function(e){ var b = e.target.closest && e.target.closest('[data-r]'); if (!b) return; if (b.dataset.r === 'no') fin(false); else { var m = d.querySelector('[data-obligatorio]'); if (m && !m.value.trim()){ m.focus(); var er = d.querySelector('.raErr'); if (er) er.textContent = 'Completa el campo obligatorio.'; return; } d._valores = lee(d); fin(true); } });
      d.showModal(); if (listo) listo(d);
    }).then(function(d){ return d ? d._valores : null; });
  }
  function lee(d){ var o = {}; Array.prototype.forEach.call(d.querySelectorAll('[name]'), function(x){ o[x.name] = x.type === 'checkbox' ? x.checked : x.value; }); return o; }
  var BOTONES = '<p class="muted raErr" role="alert" style="margin:6px 0 0"></p><div class="row" style="justify-content:flex-end;margin-top:14px"><button type="button" class="btn btn-ghost" data-r="no">Cancelar</button><button type="button" class="btn btn-navy" data-r="si">Confirmar</button></div>';
  var MOTIVO = '<label style="margin-top:10px">Motivo (obligatorio)</label><input type="text" name="motivo" data-obligatorio maxlength="300" autocomplete="off">';

  function tabla(cab, filas, vacio){
    if (!filas.length) return '<p class="muted">' + esc(vacio) + '</p>';
    return '<div style="overflow:auto;max-height:46vh"><table class="tbl"><thead><tr>' + cab.map(function(c){ return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      filas.map(function(f){ return '<tr>' + f.map(function(c){ return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  var nom = function(p){ return esc((p.codigo ? p.codigo + ' · ' : '') + [p.proceso, p.subproceso].filter(Boolean).join(' › ')); };
  var ubi = function(g, s){ return esc(g + ' › ' + s); };
  var quien = function(l){ return (l || []).map(function(u){ return esc(u.nombre + ' (' + u.gerencia + ' › ' + u.seccion + ')' + (u.rol === 'respondió' ? ' · sin completar' : '')); }).join('<br>') || '—'; };

  // ---------------------------------------------------------------- pantalla
  function pintar(c, opciones){
    cont = c; A = opciones;
    cont.innerHTML = '<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><h2 style="margin:0">Reasignación de procesos</h2><span id="raBadge" class="muted"></span></div>' +
      '<p class="muted" style="margin:6px 0 10px">Cada proceso pasa a la gerencia y sección de quien lo <b>completó</b>. Solo migra lo completado por un usuario de otra gerencia; lo «En curso», lo completado por MBC y lo de la misma gerencia no se mueve. Si lo completaron personas de gerencias o secciones distintas, queda como <b>stopper</b> para que lo resuelvas aquí.</p>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn btn-navy" id="raPrevia" type="button">Ver vista previa</button><button class="btn btn-ghost" id="raBandeja" type="button">Bandeja de stoppers</button><button class="btn btn-ghost" id="raMover" type="button">Mover procesos…</button><button class="btn btn-ghost" id="raGer" type="button">Gerencias y secciones</button><button class="btn btn-ghost" id="raBit" type="button">Bitácora</button></div>' +
      '<p class="muted" id="raMsg" role="status" style="margin:10px 0"></p><div id="raCuerpo"></div>';
    cont.onclick = function(e){ var b = e.target.closest && e.target.closest('button'); if (!b) return; var f = ACCIONES[b.id] || (b.dataset.a && ACCIONES[b.dataset.a]); if (f) f(b); };
    contador(); vistaPrevia();
  }
  function contador(){
    return get('catalogo').then(function(j){ ES.cat = j; var b = q('#raBadge'); if (b) b.textContent = j.stoppers_abiertos ? '⚠ ' + j.stoppers_abiertos + ' stopper(s) abierto(s)' : 'Sin stoppers abiertos'; if (A.alCambiar) A.alCambiar(j.stoppers_abiertos); }).catch(falla);
  }
  function cuerpo(html){ q('#raCuerpo').innerHTML = html; }

  // ---------------------------------------------------------------- vista previa y aplicar (CA-08)
  function impactoHtml(i){
    return '<h3>Impacto por gerencia</h3>' + tabla(['Gerencia', 'Completados antes → después', 'Pendientes antes → después', '% avance antes → después'], i.filas.filter(function(f){ return f.antes.vigentes || f.despues.vigentes; }).map(function(f){
      var cambia = f.antes.completados !== f.despues.completados || f.antes.vigentes !== f.despues.vigentes, b = function(t){ return cambia ? '<b>' + t + '</b>' : t; };
      return [esc(f.gerencia), b(f.antes.completados + ' → ' + f.despues.completados), b(f.antes.pendientes + ' → ' + f.despues.pendientes), b(f.antes.pct + ' % → ' + f.despues.pct + ' %')]; }), 'Sin datos') +
      '<p class="muted">Total: ' + i.total_antes.vigentes + ' vigentes, ' + i.total_antes.completados + ' completados, ' + i.total_antes.pendientes + ' pendientes · después: ' + i.total_despues.vigentes + ' / ' + i.total_despues.completados + ' / ' + i.total_despues.pendientes + (i.cuadra ? ' · los totales cuadran ✔' : ' · ¡NO cuadran: no se aplicará!') + '</p>';
  }
  function vistaPrevia(){
    aviso('Calculando…');
    return get('vista-previa').then(function(j){
      ES.previa = j; aviso('');
      cuerpo('<h3>Migraciones propuestas (' + j.migraciones.length + ')</h3>' +
        tabla(['Proceso', 'De → a', 'Completó', 'Respondieron desde otras gerencias (info)'], j.migraciones.map(function(m){ return [nom(m), ubi(m.desde.gerencia, m.desde.seccion) + '<br>→ <b>' + ubi(m.hacia.gerencia, m.hacia.seccion) + '</b>', esc(m.completo_por.join(', ')), (m.otros_respondieron || []).map(function(u){ return esc(u.nombre + ' (' + u.gerencia + ')'); }).join('<br>') || '—']; }), 'No hay procesos por reasignar.') +
        '<h3>Stoppers detectados (' + j.stoppers.length + ')</h3>' + tabla(['Proceso', 'Tipo', 'Quién completó / respondió', 'Destino sugerido'], j.stoppers.map(function(s){ return [nom(s), esc(s.tipo + ' · ' + s.tipo_txt), quien(s.respondedores.map(function(r){ return Object.assign({}, r, {rol: 'completó'}); })), s.destino_sugerido ? ubi(s.destino_sugerido.gerencia, s.destino_sugerido.seccion) : '—']; }), 'Ninguno.') +
        impactoHtml(j.impacto) +
        '<div class="row" style="margin-top:10px"><button class="btn btn-navy" id="raAplicar" type="button"' + (j.cuadra ? '' : ' disabled') + '>Aplicar reasignación</button></div>');
    }).catch(falla);
  }
  function aplicar(){
    var j = ES.previa; if (!j) return;
    ventana('<h2 style="font-size:17px">Aplicar reasignación</h2><p>Se reubicarán <b>' + j.migraciones.length + '</b> procesos y se abrirán o mantendrán <b>' + j.stoppers.length + '</b> stoppers. Cada movimiento queda en la bitácora y se puede deshacer. Los totales no cambian.</p>' + BOTONES).then(function(v){
      if (!v) return; aviso('Aplicando…');
      post('aplicar', {}).then(function(r){
        if (!r.aplicado){ aviso(r.motivo, true); return; }
        aviso(r.aviso); contador(); vistaPrevia().then(function(){ aviso(r.aviso + ' Revisa la bandeja de stoppers.'); }); if (A.alRecargar) A.alRecargar();
      }).catch(falla);
    });
  }

  // ---------------------------------------------------------------- bandeja de stoppers (CA-10…CA-12, CA-31)
  function bandeja(){
    aviso('');
    return get('stoppers', '&estado=abierto').then(function(j){
      ES.st = j.stoppers;
      cuerpo('<h3>Bandeja de stoppers abiertos (' + j.stoppers.length + ')</h3>' +
        '<div class="row" style="gap:8px;flex-wrap:wrap;margin:6px 0"><button class="btn btn-navy" data-a="stSug" type="button">Aceptar destino sugerido</button><button class="btn btn-ghost" data-a="stOtro" type="button">Elegir otra gerencia y sección…</button><button class="btn btn-ghost" data-a="stMant" type="button">Mantener en su gerencia actual</button><span class="muted">Sin marcar nada = se queda abierto para después. Funciona sobre los casos marcados.</span></div>' +
        tabla(['', 'Proceso', 'Ubicación actual', 'Completó / respondió', 'Tipo', 'Detectado (Lima)', 'Destino sugerido'], j.stoppers.map(function(s){
          return ['<input type="checkbox" class="raSt" value="' + esc(s.id) + '" aria-label="Elegir">', nom(s), ubi(s.gerencia || '', s.seccion || ''), quien(s.respondedores), esc(s.tipo + ' · ' + s.tipo_txt), esc(s.detectado_lima), s.destino_sugerido && s.destino_sugerido.gerencia ? ubi(s.destino_sugerido.gerencia, s.destino_sugerido.seccion) : '—']; }), 'No hay stoppers abiertos.'));
    }).catch(falla);
  }
  function elegidos(){ return Array.prototype.map.call(cont.querySelectorAll('.raSt:checked'), function(x){ return x.value; }); }
  function resolver(accion){
    var ids = elegidos(); if (!ids.length){ aviso('Marca al menos un stopper (sin marcar queda abierto).', true); return; }
    var conDestino = accion === 'otro';
    ventana('<h2 style="font-size:17px">Resolver ' + ids.length + ' stopper(s)</h2><p>' + ({sugerido: 'Cada proceso pasa a su destino sugerido.', otro: 'Todos los procesos marcados pasan al destino que elijas.', mantener: 'Los procesos se quedan en su gerencia actual y quedan fijados.'}[accion]) + '</p>' + (conDestino ? selectorDestino() : '') + MOTIVO + BOTONES, function(d){ if (conDestino) enlazarDestino(d); }).then(function(v){
      if (!v) return;
      post('stoppers/resolver', {ids: ids, accion: accion, motivo: v.motivo, gerencia: v.gerencia, seccion: v.crear ? v.seccion_nueva : v.seccion, crear_seccion: !!v.crear}).then(function(r){ aviso('Resueltos ' + r.resueltos + ' stopper(s); ' + r.movidos + ' proceso(s) movido(s).'); contador(); bandeja(); if (A.alRecargar) A.alRecargar(); }).catch(falla);
    });
  }

  // ---------------------------------------------------------------- selector gerencia → sección
  function selectorDestino(){
    var g = ES.cat.gerencias;
    return '<label>Gerencia</label><select name="gerencia" id="raG">' + g.map(function(x){ return '<option>' + esc(x.gerencia) + '</option>'; }).join('') + '</select>' +
      '<label style="margin-top:8px">Sección</label><select name="seccion" id="raS"></select>' +
      '<label class="chk" style="display:flex;gap:6px;margin-top:8px"><input type="checkbox" name="crear" id="raCrear"> Crear una sección nueva en esa gerencia</label><input type="text" name="seccion_nueva" id="raSN" maxlength="150" placeholder="Nombre de la sección nueva" class="hidden">';
  }
  function enlazarDestino(d){
    var g = d.querySelector('#raG'), s = d.querySelector('#raS'), c = d.querySelector('#raCrear'), n = d.querySelector('#raSN');
    var llena = function(){ var x = ES.cat.gerencias.filter(function(y){ return y.gerencia === g.value; })[0]; s.innerHTML = (x ? x.secciones : []).map(function(t){ return '<option>' + esc(t) + '</option>'; }).join(''); };
    g.onchange = llena; c.onchange = function(){ n.classList.toggle('hidden', !c.checked); s.disabled = c.checked; }; llena();
  }

  // ---------------------------------------------------------------- mover procesos (CA-14…CA-19)
  function mover(){
    aviso(''); var lista = ES.cat.procesos, sel = {};
    cuerpo('<h3>Mover procesos a otra sección o gerencia</h3><p class="muted">Busca, marca uno o varios y elige «Mover a…». Un proceso movido a mano queda <b>fijado</b>: la reasignación automática no lo toca hasta que lo liberes.</p>' +
      '<input type="search" id="raBuscar" placeholder="Código, gerencia, sección, proceso o subproceso…" autocomplete="off"><div id="raLista" style="margin-top:8px"></div>' +
      '<div class="row" style="gap:8px;margin-top:8px"><button class="btn btn-navy" data-a="moverA" type="button">Mover a…</button><button class="btn btn-ghost" data-a="liberarA" type="button">Liberar movimiento</button><span class="muted" id="raSel"></span></div>');
    var pinta = function(){
      var t = sinTildes(q('#raBuscar').value), h = lista.filter(function(p){ return !t || sinTildes([p.codigo, p.gerencia, p.seccion, p.proceso, p.subproceso].join(' ')).indexOf(t) >= 0; }).slice(0, 80);
      q('#raLista').innerHTML = tabla(['', 'Proceso', 'Ubicación actual', 'Origen (inventario anterior)', 'Estado'], h.map(function(p){ return ['<input type="checkbox" class="raPr" value="' + esc(p.id) + '"' + (sel[p.id] ? ' checked' : '') + '>', nom(p) + (p.fijado ? ' 📌' : ''), ubi(p.gerencia, p.seccion), esc(p.gerencia_origen), esc(p.estado)]; }), 'Sin coincidencias.');
      q('#raSel').textContent = Object.keys(sel).length + ' marcados';
    };
    ES.alMarcar = function(e){ if (e.target.classList && e.target.classList.contains('raPr')){ if (e.target.checked) sel[e.target.value] = 1; else delete sel[e.target.value]; q('#raSel').textContent = Object.keys(sel).length + ' marcados'; } };
    cont.onchange = ES.alMarcar; cont.oninput = function(e){ if (e.target.id === 'raBuscar') pinta(); };
    ES.sel = sel; pinta();
  }
  function moverA(){
    var ids = Object.keys(ES.sel || {}); if (!ids.length){ aviso('Marca al menos un proceso.', true); return; }
    ventana('<h2 style="font-size:17px">Mover ' + ids.length + ' proceso(s)</h2>' + selectorDestino() + '<div id="raImp" class="muted" style="margin-top:8px"></div>' + MOTIVO + BOTONES, function(d){
      enlazarDestino(d);
      var prev = function(){ var v = lee(d); post('mover', {ids: ids, gerencia: v.gerencia, seccion: v.crear ? v.seccion_nueva : v.seccion, crear_seccion: !!v.crear, vista_previa: true}).then(function(r){ d.querySelector('#raImp').innerHTML = r.movimientos + ' proceso(s) cambian de lugar.' + impactoHtml(r.impacto); }).catch(function(e){ d.querySelector('#raImp').textContent = e.message; }); };
      d.addEventListener('change', prev); prev();
    }).then(function(v){
      if (!v) return;
      post('mover', {ids: ids, gerencia: v.gerencia, seccion: v.crear ? v.seccion_nueva : v.seccion, crear_seccion: !!v.crear, motivo: v.motivo}).then(function(r){ var t = 'Se movieron ' + r.movidos + ' proceso(s) a ' + r.destino.gerencia + ' › ' + r.destino.seccion + '.'; return contador().then(mover).then(function(){ aviso(t); }); }).then(function(){ if (A.alRecargar) A.alRecargar(); }).catch(falla);
    });
  }
  function liberarA(){
    var ids = Object.keys(ES.sel || {}); if (!ids.length){ aviso('Marca al menos un proceso.', true); return; }
    post('liberar', {ids: ids}).then(function(r){ var t = 'Liberados ' + r.liberados + ' proceso(s): la reasignación automática vuelve a considerarlos.'; return contador().then(mover).then(function(){ aviso(t); }); }).catch(falla);
  }

  // ---------------------------------------------------------------- gerencias y secciones: renombrar (CA-20…CA-24)
  function gerencias(){
    aviso('');
    cuerpo('<h3>Gerencias y secciones</h3><p class="muted">El nombre nuevo se actualiza de una vez en procesos, personas, alcances, bitácora y reporte; no cambian cifras. La hoja del Excel admite hasta 31 caracteres.</p>' +
      tabla(['Gerencia', 'Hoja de Excel', 'Secciones', ''], ES.cat.gerencias.map(function(g, i){
        return ['<b>' + esc(g.gerencia) + '</b>', esc(g.nombre_hoja || '(automático)'), g.secciones.map(function(s, k){ return esc(s) + ' <button class="btn btn-ghost" data-a="renSec" data-i="' + i + '" data-k="' + k + '" type="button" style="padding:2px 8px">Renombrar</button>'; }).join('<br>') || '—',
          '<button class="btn btn-ghost" data-a="renGer" data-i="' + i + '" type="button">Renombrar</button> <button class="btn btn-ghost" data-a="renHoja" data-i="' + i + '" type="button">Nombre de hoja</button>']; }), 'Sin gerencias.'));
  }
  function renombrar(tipo, g, s, titulo, actual, campo){
    ventana('<h2 style="font-size:17px">' + esc(titulo) + '</h2><label>' + (campo === 'hoja' ? 'Nombre de la hoja (máx. 31)' : 'Nombre nuevo') + '</label><input type="text" name="nuevo" maxlength="' + (campo === 'hoja' ? 31 : 150) + '" value="' + esc(actual) + '" autocomplete="off" data-obligatorio>' + BOTONES).then(function(v){
      if (!v) return;
      var c = {tipo: tipo, gerencia: g, seccion: s};
      if (campo === 'hoja') c.nombre_hoja = v.nuevo; else c.nuevo = v.nuevo;
      post('renombrar', c).then(function(r){ var t = r.sin_cambios ? 'Sin cambios.' : 'Listo: «' + r.anterior + '» → «' + r.nuevo + '».'; return contador().then(gerencias).then(function(){ aviso(t); }); }).then(function(){ if (A.alRecargar) A.alRecargar(); }).catch(falla);
    });
  }

  // ---------------------------------------------------------------- bitácora (CA-19, CA-27)
  var CRIT = {auto: 'Automático', stopper: 'Stopper resuelto', manual: 'Manual', liberar: 'Liberar', deshacer: 'Deshacer', renombre: 'Cambio de nombre'};
  function bitacora(){
    aviso('');
    cuerpo('<h3>Bitácora de migraciones</h3><div class="row" style="gap:8px;flex-wrap:wrap;align-items:end">' +
      '<div><label>Gerencia de origen</label><input type="text" id="bfO"></div><div><label>Gerencia actual</label><input type="text" id="bfD"></div>' +
      '<div><label>Criterio</label><select id="bfC"><option value="">Todos</option>' + Object.keys(CRIT).map(function(k){ return '<option value="' + k + '">' + CRIT[k] + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Desde</label><input type="date" id="bfDe"></div><div><label>Hasta</label><input type="date" id="bfA"></div>' +
      '<button class="btn btn-navy" data-a="bitFiltrar" type="button">Filtrar</button><button class="btn btn-ghost" data-a="bitExcel" type="button">Exportar a Excel</button></div><div id="raBitTabla"></div>');
    bitFiltrar();
  }
  function bitFiltrar(){
    var p = '&gerencia_origen=' + encodeURIComponent(q('#bfO').value) + '&gerencia_actual=' + encodeURIComponent(q('#bfD').value) + '&criterio=' + q('#bfC').value + '&desde=' + q('#bfDe').value + '&hasta=' + q('#bfA').value;
    get('bitacora', p).then(function(j){
      ES.bit = j.eventos;
      q('#raBitTabla').innerHTML = tabla(['N.º', 'Proceso', 'Estado', 'Origen', 'Actual', 'Quién respondió', 'Criterio', 'Motivo', 'Usuario', 'Fecha y hora (Lima)', ''], j.eventos.map(function(x){
        return [x.n, nom(x) || '—', esc(x.estado), ubi(x.gerencia_origen, x.seccion_origen), ubi(x.gerencia_destino, x.seccion_destino), esc(x.respondedores), esc((CRIT[x.tipo] || x.tipo) + (x.deshecho ? ' (deshecho)' : '')), esc(x.motivo), esc(x.actor_nombre), esc(x.fecha_lima),
          ['auto', 'stopper', 'manual'].indexOf(x.tipo) >= 0 && !x.deshecho ? '<button class="btn btn-ghost" data-a="deshacer" data-ev="' + esc(x.id) + '" type="button">Deshacer</button>' : '']; }), 'Sin eventos con esos filtros.');
    }).catch(falla);
  }
  function bitExcel(){
    if (!raiz.XLSX){ aviso('No se cargó el generador de Excel.', true); return; }
    var filas = (ES.bit || []).map(function(x){ return {'N.º': x.n, 'Proceso': x.proceso || '', 'Subproceso': x.subproceso || '', 'Estado': x.estado, 'Gerencia de origen': x.gerencia_origen, 'Sección de origen': x.seccion_origen, 'Gerencia actual': x.gerencia_destino, 'Sección actual': x.seccion_destino, 'Quién respondió': x.respondedores, 'Criterio': (CRIT[x.tipo] || x.tipo) + (x.deshecho ? ' (deshecho)' : ''), 'Motivo': x.motivo, 'Usuario': x.actor_nombre, 'Fecha y hora (Lima)': x.fecha_lima}; });
    var wb = raiz.XLSX.utils.book_new(); raiz.XLSX.utils.book_append_sheet(wb, raiz.XLSX.utils.json_to_sheet(filas.length ? filas : [{'(sin datos)': ''}]), 'Bitácora de migraciones');
    raiz.XLSX.writeFile(wb, 'Bitácora de migraciones - ' + A.campana.nombre + ' - ' + new Date().toISOString().slice(0, 10) + '.xlsx');
  }
  function deshacer(b){
    ventana('<h2 style="font-size:17px">Deshacer movimiento</h2><p>El proceso vuelve a donde estaba antes de este evento.</p>' + MOTIVO + BOTONES).then(function(v){
      if (!v) return; post('deshacer', {id: b.dataset.ev, motivo: v.motivo}).then(function(){ contador(); bitFiltrar(); aviso('Movimiento deshecho.'); if (A.alRecargar) A.alRecargar(); }).catch(falla);
    });
  }

  var ACCIONES = {
    raPrevia: function(){ cont.onchange = null; cont.oninput = null; vistaPrevia(); }, raAplicar: aplicar,
    raBandeja: function(){ cont.onchange = null; cont.oninput = null; bandeja(); },
    stSug: function(){ resolver('sugerido'); }, stOtro: function(){ resolver('otro'); }, stMant: function(){ resolver('mantener'); },
    raMover: function(){ contador().then(mover); }, moverA: moverA, liberarA: liberarA,
    raGer: function(){ cont.onchange = null; cont.oninput = null; contador().then(gerencias); },
    renGer: function(b){ var g = ES.cat.gerencias[+b.dataset.i]; renombrar('gerencia', g.gerencia, '', 'Renombrar gerencia', g.gerencia); },
    renHoja: function(b){ var g = ES.cat.gerencias[+b.dataset.i]; renombrar('gerencia', g.gerencia, '', 'Nombre de la hoja de Excel', g.nombre_hoja, 'hoja'); },
    renSec: function(b){ var g = ES.cat.gerencias[+b.dataset.i], s = g.secciones[+b.dataset.k]; renombrar('seccion', g.gerencia, s, 'Renombrar sección', s); },
    raBit: function(){ cont.onchange = null; cont.oninput = null; bitacora(); }, bitFiltrar: bitFiltrar, bitExcel: bitExcel, deshacer: deshacer
  };

  // Para el aviso de la pestaña: cantidad de stoppers abiertos de una campaña.
  function contarAbiertos(api, campanaId){ return api('/a/reasignacion/catalogo?campana_id=' + encodeURIComponent(campanaId)).then(function(j){ return j.stoppers_abiertos; }); }
  raiz.ReasignacionConsola = {pintar: pintar, contarAbiertos: contarAbiertos};
})(typeof window !== 'undefined' ? window : this);
