/* ============================================================
 * Voz MBC · Relevamiento de procesos — API (Cloudflare Worker)
 *
 * Por qué existe: el modo "relevamiento" de Voz trata información de clientes
 * (procesos, sistemas, tipos de datos personales). Por eso NO usa el backend de
 * las encuestas de Voz (Apps Script + Gemini): todo queda en esta cuenta de
 * Cloudflare, separado por campaña y borrable al cierre del proyecto.
 *
 *   - Transcripción: Workers AI (Whisper). El audio se procesa en memoria y se
 *     descarta; solo se guarda el texto que el encuestado revisa.
 *   - Estructuración: Claude (SDK de Anthropic) convierte las respuestas en una
 *     fila del inventario, marcando cada campo como dicho / inferido / vacío.
 *   - Base: D1 (ver schema.sql y migracion-002.sql).
 *
 * Dos formas de entrar a la encuesta:
 *   - Enlace personal (?k=TOKEN): personas cargadas desde el Excel, con su sección.
 *   - Enlace abierto (?c=CODIGO): cualquiera busca su proceso en el inventario,
 *     lo elige, se identifica y recibe su propio enlace personal.
 *
 * Rutas del enlace abierto (sin token, con el código público de la campaña):
 *   GET  /r/abierta?c=           nombre de la campaña y áreas para el registro
 *   GET  /r/buscar?c=&q=&g=      buscador de procesos y de personas del inventario anterior (también acepta ?k= en lugar de ?c=)
 *   POST /r/registro             {c, nombre, correo, gerencia, seccion, cargo, procesos[]} -> {k}
 * Rutas del encuestado (autenticadas con su token personal, ?k= o campo k):
 *   GET  /r/sesion?k=            datos para pintar la encuesta
 *   POST /r/elegir               {k, proceso_id | proceso_ids[]}   (uno o varios, de cualquier gerencia)
 *   POST /r/soltar               {k, proceso_id}   (quita el proceso de su lista y sus respuestas)
 *   POST /r/revision             {k, proceso_id, estado, comentario}
 *   POST /r/proceso              {k, macroproceso, proceso, subproceso, descripcion}
 *   POST /r/respuesta            {k, proceso_id, pregunta, texto, sistemas[]}
 *   POST /r/verificar            {k, proceso_id, pregunta}   (la IA marca el checklist del bloque)
 *   POST /r/punto                {k, proceso_id, pregunta, punto, estado}   (la persona marca "lo mencioné" / "no aplica")
 *   POST /r/confidencial         {k, proceso_id, texto}   (la IA propone las opciones de la pregunta de información confidencial desde lo que la persona dijo; no guarda)
 *   POST /r/imagen?...&pregunta=bconf&finalidad=confidencial   cuerpo: imagen/PDF/DOCX -> {datos, completo, faltan}   (igual: propone, no guarda)
 *   POST /r/campo                {k, proceso_id, punto}   (la persona confirma que la descripción precargada sigue vigente; no se edita)
 *   GET  /a/embudo/export?campana_id=&conjunto=eventos|personas|gerentes|gerencias|secciones|avance_diario|todos&formato=json|csv&desde=&hasta=&limite=&despues=   embudo de puntos de contacto (solo lectura; sin textos, PIN ni correos)
 *   GET  /a/embudo/reporte-gerencias?campana_id=   datos del reporte de avance por gerencia (procesos, usuarios, observados); el Excel lo arma la consola
 *   GET  /a/embudo/funnel?campana_id=   tablas de la trazabilidad (resumen, embudo por gerencia, secciones, gerentes, usuarios, evolucion)
 *   POST /a/embudo/backfill      {campana_id}   reconstruye eventos desde los datos anteriores (reconstruido=1; repetirla no duplica) y toma la foto inicial del avance
 *   POST /a/embudo/marcar-enviado {campana_id, encuestado_ids[]}   el administrador MBC marca que preparó el correo (.eml) de acceso de un Gerente/Supervisor (canal outlook)
 *   GET  /a/campana/historial?id=&proceso_id=&campo=&origen=&actor=&desde=&hasta=&limite=&pagina=   historial de cambios de la matriz
 *   POST /r/transcribir?k=       cuerpo: audio WAV (bytes) -> {texto}
 *   POST /r/imagen?k=&proceso_id=&pregunta=   cuerpo: imagen JPEG/PNG/WEBP (bytes) -> {texto}   (la IA la lee; no se guarda)
 *   POST /r/enviar               {k}
 * Rutas de la consola (cabecera x-admin-code):
 *   GET  /a/campanas
 *   POST /a/campana              {nombre, cliente, glosario}
 *   POST /a/campana/glosario     {campana_id, glosario}
 *   POST /a/enlace               {campana_id, abierta?, regenerar?, dominio?}
 *   POST /a/importar             {campana_id, modo, upsert?, estructura[] (hoja Gerencias: {area, gerencia, seccion}), encuestados[], procesos[] (con matriz opcional; con upsert se actualiza por id o código), sistemas[]}
 *   GET  /a/campana?id=          volcado completo de la campaña
 *   POST /a/proceso              {campana_id, id?, codigo, gerencia, seccion, macroproceso, proceso, subproceso, descripcion}
 *   POST /a/proceso/borrar       {proceso_id, campana_id?, forzar?, confirmar_nombre?}   (solo si nadie lo respondió; con validación, precarga o matriz solo con forzar + el nombre escrito, y queda en borrados_forzados)
 *   POST /a/proceso/borrar-grupo {campana_id, gerencia, seccion, macroproceso, proceso?, forzar?, confirmar_nombre?}   (borra un macroproceso o proceso entero; 409 si algún subproceso tiene respuestas, o validación/precarga/matriz sin forzar)
 *   GET  /a/campana/borrados?id=   registro de los borrados forzados (quién, cuándo, qué se perdió y copia de la matriz y la precarga)
 *   POST /a/estructura/crear     {campana_id, gerencia, seccion?}   (constructor: gerencia o sección en el esqueleto)
 *   POST /a/estructura/eliminar  {campana_id, gerencia, seccion?}   (solo si no tiene procesos ni personas)
 *   POST /a/importar             {..., dry_run?}   (dry_run: calcula los campos que cambiarían sin escribir)
 *   POST /a/proceso/renombrar    {campana_id, nivel: macroproceso|proceso, gerencia, seccion, macroproceso, proceso?, nuevo}
 *   POST /a/fuera-alcance        {campana_id, proceso_ids[], valor}   (1 = fuera de alcance: no se ve en la encuesta ni se estructura)
 *   POST /a/entrevista           {campana_id, proceso_ids[], estado: ''|agendada|realizada, fecha?, entrevistado?}
 *   POST /a/proceso/mover        {campana_id, proceso_ids[], gerencia, seccion, macroproceso?} | {campana_id, movimientos[]} (constructor del mapa; movimientos restaura)
 *   POST /a/campana/sistemas     {campana_id, sistemas: ["Nombre" | "Nombre | tipo"] o texto con una por línea}   (catálogo de aplicaciones: reemplaza lo cargado por el equipo)
 *   POST /a/precarga/extraer?proceso_id=&nombre=   cuerpo: archivo JPG/PNG/PDF/DOCX (bytes) -> {puntos[{id, texto, cita}]}   (la IA extrae solo lo explícito; no guarda)
 *   POST /a/precarga             {proceso_id, puntos[{punto, texto, archivos[]}]}   (guarda la precarga y la refleja en la matriz; devuelve escritos y bloqueados; texto vacío la quita del punto)
 *   POST /a/documentos?campana_id=&gerencia=&nombre=   cuerpo: UN archivo JPG/PNG/PDF/DOCX (bytes); queda en R2 como «pendiente» de clasificar (carga masiva: el navegador manda uno por uno)
 *   GET  /a/documentos?campana_id=&gerencia=&estado=&estado_ia=&desde=&hasta=&q=&confianza=baja|sin&orden=confianza   bandeja con sus procesos y el umbral
 *   GET  /a/documentos/archivo?id=       el archivo, para abrirlo antes de clasificar
 *   POST /a/documentos/borrar {id} (elimina el documento, su archivo y sus borradores sin aprobar) | /a/documentos/gerencia {id, gerencia, seccion?} | /a/documentos/analizar {id} (la IA propone procesos con confianza) | /a/documentos/procesos {id, procesos[]} (lista final: confirma, quita y agrega;
 *        lo recién confirmado queda «pendiente» (en cola, sin tope) y responde `por_extraer[proceso_id]`; la consola dispara la lectura de cada par, 2 en paralelo como máximo; el cron recoge los que no alcanzó)
 *   POST /a/documentos/extraer {id, proceso_id, origen?:'confirmacion'|'reproceso'}   (lee o vuelve a leer el documento para UN proceso confirmado y ESPERA el resultado: estados pendiente > leyendo > procesando > generado|error,
 *        tiempo máximo EXTRACCION_MAX_MIN (8 min); 409 si ese par ya se está leyendo; el resultado queda como borrador, cada ejecución en su historial)
 *   GET  /a/documentos/historial?id=[&proceso_id=]   últimas 50 ejecuciones de lectura del documento (proceso, origen, quién, inicio, fin, resultado, mensaje)
 *   POST /a/precarga/borrador {proceso_id, decisiones[{id, accion:'aprobar'|'descartar', texto?}]}
 *   (cron cada 15 min: vence las lecturas colgadas, completa la matriz y lee hasta 4 pares «pendiente» de hace más de 2 min)
 *   POST /a/campana/umbral       {campana_id, umbral 0..1}   (bajo ese valor la clasificación se resalta como de baja confianza)
 *   POST /r/identificar          {c, g?, s?, id | correo}   (enlace de sección: la persona elige su nombre o escribe su correo y entra a su registro)
 *   POST /a/campana/renovar-accesos {campana_id}   cierra las sesiones y enlaces personales de la campaña (cada persona entra de nuevo con su PIN)
 *   POST /a/encuestado           {campana_id, personas[{nombre, correo?, gerencia, seccion, rol?}]}   (alta rápida de responsables, sin enlace personal)
 *   POST /a/ventana              {campana_id, gerencia, seccion, abre?, cierra?, mensaje?}   (disponibilidad de una sección: abre bloquea antes; cierra es solo plazo)
 *   POST /a/campana/invitacion   {campana_id, invitacion}   (texto de invitación; vacío = texto base)
 *   POST /a/campana/cliente      {campana_id, accion: generar|renovar|desactivar|definir, codigo?, alias?}   (acceso de solo lectura de la administradora del cliente; definir = la clave y el nombre de la dirección los elige el consultor)
 *   POST /c/personas | /c/asignar | /c/enlaces | /c/enlace-abierto   cabecera x-client-code: ÚNICA escritura del cliente (agregar responsables a una sección, asignar procesos, copiar enlaces; sin tocar respuestas, matriz ni validación).
 *        La clave puede ser la del administrador del cliente o la de un Supervisor (alcance limitado a sus secciones o procesos; toda delegación queda registrada).
 *   POST /c/supervisores         {accion: crear|editar|activar|desactivar|clave, id?, nombre?, correo?, clave?, alcance?}   solo el administrador del cliente
 *   GET  /c/trazabilidad  |  GET /a/campana/trazabilidad?id=   delegaciones, acciones de supervisores y lista de supervisores
 *   GET  /c/campana              cabecera x-client-code: volcado SIN respuestas, correos ni enlaces personales (panel del cliente)
 *   POST /a/campana/logo         {campana_id, logo}   (data URI; vacío lo quita)
 *   POST /a/campana/ia           {campana_id, ia_auto}   (la tarea programada completa la matriz con la IA)
 *   POST /a/asignar              {encuestado_id, agregar[], desasignar[], quitar[], restaurar[]}   (lista de procesos de una persona; desasignar quita solo la asignación del equipo;
 *                                quitar un proceso de su sección lo marca «excluido» y restaurar lo devuelve)
 *   POST /a/asignar-por-inventario {campana_id}   (asigna por el nombre en el inventario anterior)
 *   POST /a/matriz               {proceso_id, matriz?, validacion?, validado_por?}   (fila de la matriz y check de validación)
 *   POST /a/validacion           {campana_id, proceso_ids[], validacion, validado_por}   (validación en bloque)
 *   POST /a/encuestado/borrar    {encuestado_id | encuestado_ids[], forzar?}   (con respuestas, solo con forzar)
 *   POST /a/respuesta/borrar     {encuestado_id, proceso_id | proceso_ids[]}   (borra sus respuestas en esos procesos; la persona se queda)
 *   POST /a/estructurar          {proceso_id}
 *   POST /a/borrar-campana       {campana_id, confirmar}   (confirmar = nombre exacto)
 *   GET  /a/campana/flujo?id=    validación final por gerente y por gerencia (flujo guiado del Supervisor)
 *   POST /a/flujo/reabrir        {campana_id, supervisor_id, motivo}   (reabre la aprobación final de un Gerente)
 * Flujo guiado del Supervisor (x-client-code de un Supervisor; ver flujo.js):
 *   GET  /c/flujo                estado de los 4 pasos, compuertas y procesos de su alcance
 *   POST /c/flujo/confirmar      {paso, confirmar_final?}
 *   POST /c/flujo/retroceder     {}   (retira la confirmación del último paso)
 *   GET  /c/flujo/catalogo?q=    procesos ya cargados por MBC que no están en su alcance (para elegirlos)
 *   POST /c/flujo/proceso        {accion: agregar | incorporar{proceso_ids} | soltar | quitar | restaurar, ...}
 *   GET  /health            público, solo {ok}; GET /a/health (x-admin-code) trae la IA y los modelos
 * Tarea programada (cada 15 minutos, wrangler.toml): la IA estructura los procesos con respuestas nuevas y completa la matriz.
 *
 * La matriz (procesos.matriz, JSON) replica las columnas del inventario del cliente y agrega las del contrato;
 * procesos.validacion guarda el check: '' (sin tocar), 'actualizado' o 'validado'.
 *
 * Secretos (npx wrangler secret put ...): ADMIN_CODE, INTERNAL_CODE (IA vía processiq-api)
 * y, opcional, ANTHROPIC_API_KEY (IA directa).
 * Registro: Workers Logs (observability en wrangler.toml). Nunca se registran tokens completos,
 * nombres, correos ni respuestas.
 * ============================================================ */

import Anthropic from '@anthropic-ai/sdk';
import { leerEstructura, prepararEstructura, asegurarEstructura, areasDeEstructura, crearEstructura, eliminarEstructura } from './estructura.js';
import { rutaFlujo, rutaFlujoCatalogo, rutaFlujoConfirmar, rutaFlujoRetroceder, rutaFlujoProceso, rutaFlujoAdmin, rutaFlujoReabrir, guardarCambio } from './flujo.js';
import { ESQUEMA_CLASIFICAR, mensajeErrorIA, rutaDocumentoSubir, rutaDocumentos, rutaDocumentoArchivo, rutaDocumentoGerencia, rutaDocumentoAnalizar, rutaDocumentoBorrar, rutaDocumentoProcesos, rutaUmbral,
  rutaDocumentoExtraer, rutaDocumentoHistorial, extraerPendientes, vencerExtracciones, rutaPrecargaBorrador, borradoresDeCampana, sentenciasRastroDeProcesos, sentenciasRastroDeCampana, borrarArchivosDeCampana } from './documentos.js';
import { complementar, partesDe, componer } from './complemento.js';
import { ambitoDe, enSecs, claveArea, registrarAccion } from './ambito.js';
import { limpiarDatos, evaluar, resumenTexto, UBICACIONES, ESQUEMA_IA, PROMPT_IA, desdeSalidaIA, camposMatriz } from './confidencial.js';
import { PUNTO_CAMPO, ACTOR_IA, ACTOR_CONSOLA, actorEncuestado, sentenciasHistorial, conBorrados, ultimosEventos, puedeAutomatico, valoresDeProceso, validarCampoDeEncuesta, rutaHistorialMatriz, puntosValidados } from './matriz-sync.js';
import { HttpError, ahora, uid, txt, normal, mismaArea, log, mascara, igualSeguro, tokenNuevo, pinValido, salNueva, hashPin, verificarPin } from './comun.js';
import { calcularReporteGerencias } from './reporte-gerencias.js';
import * as REASIG from './reasignacion-db.js';
import { registrarEventos, visitanteValido, eventosEnlaceCompartido, eventoDelegados, eventosPersonasAgregadas, eventoEnlaceAbierto, eventosIngreso, eventoPrimeraRespuesta, backfillEmbudo, exportarEmbudo, eventoEncuestaTerminada, calcularFunnel, eventosGerenteIngreso, rutaMarcarEnviado } from './embudo.js';
import { fotoDiaria } from './embudo-areas.js';
import { hashClaveSup, listaSupervisores, gestionarSupervisores, rutaPersonaPerfil, rutaUsuario, rutaClavesPerfiles, aplicarPerfil, asignarSeccionesYProcesos } from './usuarios.js';

// Modelo de IA y esfuerzo por tarea: se cambian en wrangler.toml [vars] sin tocar el código (por defecto, Claude Sonnet 5.5).
// estructurar = completar la matriz; revision = checklist de cada bloque; imagen = leer imágenes (con el modelo de revisión).
const IA_POR_DEFECTO = { estructurar: ['claude-sonnet-5-5', 'medium'], revision: ['claude-sonnet-5-5', 'low'], imagen: ['claude-sonnet-5-5', 'low'] };
function iaDe(env, tarea) {
  const v = { estructurar: [env.IA_MODELO_ESTRUCTURAR, env.IA_ESFUERZO_ESTRUCTURAR], revision: [env.IA_MODELO_REVISION, env.IA_ESFUERZO_REVISION],
    imagen: [env.IA_MODELO_REVISION, env.IA_ESFUERZO_IMAGEN] }[tarea];
  const d = IA_POR_DEFECTO[tarea];
  return { modelo: String(v[0] || d[0]).trim(), esfuerzo: String(v[1] || d[1]).trim() };
}
const WHISPER = '@cf/openai/whisper-large-v3-turbo';
// TOPE DE COSTO de la IA de Cloudflare. Con Workers Paid, lo que pasa del cupo gratuito (10.000 neuronas al día por
// CUENTA, ~215 min de audio) se cobra sin límite: ~46,4 neuronas por minuto, US$ 0,00051/min. El tope no busca quedarse en
// el cupo sino frenar un uso anormal: 1.000 min/día son ~US$ 0,40 de excedente como máximo.
// Se cambia en wrangler.toml [vars] IA_MINUTOS_DIA. Al llegar al tope, el dictado se apaga hasta las 00:00 UTC (19:00 Lima).
const IA_MINUTOS_DIA_POR_DEFECTO = 1000;
const BYTES_POR_SEGUNDO_WAV = 32000;     // el navegador manda WAV 16 kHz, mono, 16 bits

export async function reservarAudioIA(env, segundos) {
  const tope = (Number(env.IA_MINUTOS_DIA) > 0 ? Number(env.IA_MINUTOS_DIA) : IA_MINUTOS_DIA_POR_DEFECTO) * 60;
  const dia = new Date().toISOString().slice(0, 10);
  // Suma solo si cabe: la condición va en el mismo UPDATE para que dos pedidos a la vez no pasen el tope.
  await env.DB.prepare('INSERT OR IGNORE INTO uso_ia (dia) VALUES (?)').bind(dia).run();
  const r = await env.DB.prepare('UPDATE uso_ia SET segundos = segundos + ?, llamadas = llamadas + 1 WHERE dia = ? AND segundos + ? <= ?')
    .bind(segundos, dia, segundos, tope).run();
  if (!r.meta || !r.meta.changes) {
    log('tope_ia_diario', { dia, tope_min: tope / 60, segundos });
    throw new HttpError(429, 'El dictado por voz llegó a su límite de hoy. Escribe tu respuesta; mañana vuelve a estar disponible.');
  }
}
const MAX_AUDIO = 8 * 1024 * 1024;       // por tramo; el navegador corta en tramos de 2 min
const MAX_PDF = 10 * 1024 * 1024, MAX_PDF_PAGINAS = 20;   // el PDF se manda completo a la IA
const MAX_IMAGEN = 6 * 1024 * 1024;      // el navegador la reduce antes (máx. 1600 px, JPEG)
const MAX_TEXTO = 12000;
// Encuesta por bloques: cada bloque se responde con una grabación y trae el checklist de lo que la matriz necesita.
// Después de cada respuesta, la IA marca qué puntos se cubrieron y pide solo lo que falta. Un punto que no existe
// en el área (p. ej. no hay indicadores) se marca "no aplica": así ningún dato queda vacío sin explicación.
// Tercer elemento de cada punto: 1 = puede no existir en un proceso y la persona puede marcarlo "no aplica" a mano.
// Objetivo, inicio y fin, pasos, frecuencia e interacción existen siempre: esos solo se cumplen contándolos.
// Los puntos siguen los campos de la matriz que definió TDP (2026-10-06), más las aprobaciones externas que pidió.
const BLOQUES = [
  { id: 'b1', t: 'El proceso: objetivo, actividades, riesgos y aprobaciones',
    g: 'Cuéntanos para qué existe el proceso y si ayuda a mitigar algún riesgo; si viene de otro proceso o genera actividades después; sus actividades principales en orden (qué se hace, cada cuánto, si es manual o en un sistema, y cómo y dónde se registra); quién lo aprueba, en qué niveles y cómo se formaliza (reunión, correo); y si es uno de los 3 procesos que más carga o esfuerzo te generan.',
    puntos: [
      ['objetivo', 'Para qué existe el proceso (su objetivo)'],
      ['riesgos', 'Si el proceso o sus actividades ayudan a mitigar algún riesgo (por ejemplo, de cumplimiento normativo)', 1],
      ['inicio_fin', 'Si viene de otro proceso o genera actividades después (qué lo inicia y dónde termina)'],
      ['actividades', 'Las actividades principales, en orden: qué se hace, cada cuánto (frecuencia), cómo y dónde se registra'],
      ['manual_sistema', 'Si cada actividad es manual o por sistema (y en cuál: SAP, Excel…)'],
      ['aprobaciones', 'Quién aprueba el proceso, en qué niveles (jefe, gerente, comité…) y cómo se formaliza (reunión, correo…); y si depende de otras áreas'],
      ['carga', 'Si es uno de los 3 procesos que más carga o esfuerzo te generan (sí o no) y qué actividad toma más tiempo o esfuerzo', 1]
    ] },
  { id: 'b2', t: 'Sistemas y terceros', sistemas: true,
    g: 'Cuéntanos qué ERP, aplicativos o plataformas digitales usan, también los de otras empresas de las que dependen (Toyota Brasil, Kinto, el portal de SUNAT), y con qué terceros se relacionan (proveedores, concesionarios, clientes, funcionarios públicos u otros), en qué actividades participa cada uno y de qué forma.',
    puntos: [
      ['sistemas', 'Qué ERP, aplicativos o plataformas digitales usan, incluidas las de terceros (Toyota Brasil, Kinto, portal SUNAT) (su nombre)', 1],
      ['terceros', 'Con qué terceros se relacionan (proveedores, concesionarios, clientes, funcionarios públicos u otros), en qué actividades participa cada uno y de qué forma', 1]
    ] },
  // Pregunta 3: estructurada (Sí/No, cuál y dónde se almacena). No lleva voz, archivos ni revisión de la IA: se responde con opciones.
  { id: 'bconf', tipo: 'estructurada', t: 'Información altamente confidencial', opciones: UBICACIONES,
    g: '¿El proceso gestiona actualmente información Altamente Confidencial (nómina de colaboradores, expedientes de personal, contratos estratégicos, presupuestos, rundown, lista de precios, datos personales, información de proyectos no divulgados, entre otros)? Si es así, indica cuál y dónde se almacena (puedes marcar varias opciones).',
    puntos: [
      ['confidencial', 'Si el proceso gestiona información altamente confidencial, cuál y dónde se almacena']
    ] },
  { id: 'b3', t: 'Datos personales, documentación, estándares e indicadores',
    g: 'Cuéntanos si manejan datos de personas (de clientes, proveedores, trabajadores, dealers, funcionarios públicos u otros), qué datos y con qué objetivo los usan; qué documentos respaldan el proceso (procedimientos, formatos, reportes, informes finales, comprobantes de pago…); qué estándares aplican (primero uno oficial de TDP; luego uno global de TMC o de Mitsui & CO; y, si los hay, otros como NTP o ISO) y, si existen, con qué indicadores lo miden. La normativa legal solo si la mencionan.',
    puntos: [
      ['datos_personales', 'Si manejan datos de personas (de clientes, proveedores, trabajadores, dealers, funcionarios públicos u otros): de quiénes y qué datos', 1],
      ['finalidad_dp', 'Objetivo o para qué usan esos datos personales', 1],
      ['documentacion', 'Qué documentos o registros respaldan el proceso: procedimientos, instructivos, flujos, formatos, reportes, informes finales, comprobantes de pago…', 1],
      ['estandar_tdp', 'Estándar corporativo oficial de TDP (política, procedimiento o instructivo interno formalizado), si lo hay', 1],
      ['estandar_global', 'Estándar global de TMC (Toyota Motor Corporation) o de Mitsui & CO (casa matriz), si lo hay', 1],
      ['normativa', 'Qué normas legales peruanas lo regulan (opcional: solo si la mencionan)', 1],
      ['kpis', 'Con qué indicadores lo miden (opcional)', 1]
    ] }
];
// q1..q6: formato anterior (6 preguntas), que se sigue aceptando y mostrando en la consola.
const PREGUNTAS = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', ...BLOQUES.map(b => b.id)];
// Los bloques de texto libre (voz, archivos, checklist que revisa la IA) y los estructurados (opciones) se tratan distinto.
const BLOQUES_TEXTO = BLOQUES.filter(b => b.tipo !== 'estructurada');
const esEstructurada = id => BLOQUES.some(b => b.id === id && b.tipo === 'estructurada');
const MSG_ESTRUCTURADA = 'Esta pregunta se responde con opciones (o con voz o un archivo que la IA convierte en opciones): no admite marcas a mano ni revisión por bloque.';
// Posición del bloque en la encuesta (las preguntas del formato anterior van primero).
const ordenBloque = id => BLOQUES.findIndex(b => b.id === id);
const ESTADOS_REVISION = ['vigente', 'cambio', 'no_participo', 'no_existe'];
const PULSE_INGEST = 'https://pulse.mbc-latam.com/api/ai-usage';

// ---------------------------------------------------------------- utilidades


function cors(req, env) {
  const origen = req.headers.get('Origin') || '';
  const lista = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'Vary': 'Origin' };
  if (lista.includes(origen)) {
    h['Access-Control-Allow-Origin'] = origen;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'content-type, x-admin-code, x-client-code';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(obj, status, h) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, h || {})
  });
}


function aBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function cuerpo(req) {
  try { return await req.json(); } catch (e) { throw new HttpError(400, 'Cuerpo JSON inválido'); }
}

const VACIAS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'en', 'a', 'al', 'para', 'por', 'con', 'un', 'una', 'o']);


// Columnas de la matriz de procesos. La consola muestra las de la matriz que definió TDP (2026-10-06) y las aprobaciones
// externas; las demás son del formato anterior y se siguen aceptando para no perder lo que ya está cargado.
const MATRIZ_CLAVES = ['division', 'gerencia', 'seccion', 'participantes', 'niv0', 'macroproceso', 'niv1', 'proceso', 'niv2', 'subproceso',
  'alcance', 'objetivo', 'documentacion', 'normativa', 'crit_normativa', 'riesgos', 'crit_riesgo', 'datos_personales', 'detalle_dp',
  'terceros', 'crit_tercero', 'tecnologia', 'estandar_tdp', 'priorizacion', 'sancion', 'dueno', 'areas', 'actividades', 'kpis',
  'frecuencia', 'uso_tecnologia', 'sistemas_dp', 'automatizacion', 'cod_riesgo', 'categoria_mapa', 'proceso_mapa', 'comentarios',
  'codigo_2021', 'division_2021', 'gerencia_2021', 'seccion_2021', 'mapeo_org', 'origen',
  'interaccion', 'finalidad_terceros', 'finalidad_dp', 'estandar_tmc', 'otros_estandares',
  'aprob_externa', 'aprob_area', 'aprob_responsable', 'aprob_momento',
  'origen_proceso', 'aprob_niveles', 'aprob_formalizacion', 'carga', 'aprobadores', 'iac_gestiona', 'iac_ubicacion'];
const VALIDACIONES = ['', 'actualizado', 'validado'];

function limpiarMatriz(m) {
  const out = {};
  if (!m || typeof m !== 'object') return out;
  MATRIZ_CLAVES.forEach(k => {
    const v = m[k] == null ? '' : String(m[k]).trim();
    if (v) out[k] = v.slice(0, 4000);
  });
  return out;
}

function leerMatriz(s) {
  try { const o = JSON.parse(s || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

// Nombre de persona (inventario anterior, uno por línea) en el que aparecen todas las palabras buscadas al inicio de una palabra.
function personaQueCoincide(personas, terms) {
  if (!personas) return '';
  for (const linea of String(personas).split('\n')) {
    const n = normal(linea);
    if (n && terms.every(t => n.startsWith(t) || n.includes(' ' + t))) return linea.trim();
  }
  return '';
}

// Dos nombres son la misma persona si las palabras del más corto (al menos dos) están todas en el otro:
// "Yulissa Llaves" y "Yulissa Llaves Reyes" coinciden; un solo nombre de pila no basta.
const tokensNombre = s => normal(s).split(' ').filter(t => t.length > 1 && !VACIAS.has(t));
function mismoNombre(a, b) {
  const x = tokensNombre(a), y = tokensNombre(b);
  const [corto, largo] = x.length <= y.length ? [x, y] : [y, x];
  return corto.length >= 2 && corto.every(t => largo.includes(t));
}

// Buscador del inventario: cada palabra escrita debe aparecer en el proceso (nombre, ruta, código, área o
// descripción) o en el nombre de una persona que participa en él. Pesa más si aparece en el nombre del proceso
// y si es de la gerencia preferida.
function buscarProcesos(procs, q, gerenciaPreferida) {
  const nq = normal(q);
  let terms = nq.split(' ').filter(Boolean);
  if (terms.length > 1) terms = terms.filter(t => !VACIAS.has(t));
  if (!terms.length) return [];
  const gp = normal(gerenciaPreferida);
  const buscaPersona = terms.join('').length >= 3;
  const out = [];
  for (const p of procs) {
    const nombre = normal(p.subproceso || p.proceso || p.macroproceso);
    const ruta = normal(p.proceso + ' ' + p.macroproceso);
    const resto = normal([p.codigo, p.seccion, p.gerencia, p.descripcion].join(' '));
    const persona = buscaPersona ? personaQueCoincide(p.personas, terms) : '';
    let score = 0, ok = true;
    for (const t of terms) {
      if (nombre.startsWith(t) || nombre.includes(' ' + t)) score += 6;
      else if (nombre.includes(t)) score += 4;
      else if (ruta.includes(t)) score += 2;
      else if (resto.includes(t)) score += 1;
      else { ok = false; break; }
    }
    if (!ok && persona) { ok = true; score = 3 * terms.length; }
    if (!ok) continue;
    if (p.codigo && normal(p.codigo) === nq) score += 20;
    if (gp && normal(p.gerencia) === gp) score += 3;
    out.push({ p, score, persona });
  }
  out.sort((a, b) => b.score - a.score || normal(a.p.subproceso || a.p.proceso).localeCompare(normal(b.p.subproceso || b.p.proceso)));
  return out;
}

// Datos de un proceso que puede ver un encuestado (nunca quién lo respondió).
function publico(p) {
  return { id: p.id, codigo: p.codigo, gerencia: p.gerencia, seccion: p.seccion, macroproceso: p.macroproceso,
    proceso: p.proceso, subproceso: p.subproceso, descripcion: p.descripcion, nuevo: p.fuente === 'nuevo' };
}

// ---------------------------------------------------------------- encuestado
// Disponibilidad por fecha de una sección: «abre» bloquea mientras no llega la fecha; «cierra» es solo el plazo (no bloquea).
// Las fechas se evalúan por día en hora de Lima (UTC-5, sin horario de verano).
const hoyLima = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const DIAS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
function fechaLarga(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  return DIAS_ES[d.getUTCDay()] + ' ' + d.getUTCDate() + ' de ' + MESES_ES[d.getUTCMonth()];
}
async function ventanaDe(env, campId, gerencia, seccion) {
  const r = await env.DB.prepare('SELECT gerencia, seccion, abre, cierra, mensaje FROM ventanas WHERE campana_id=?').bind(campId).all();
  return r.results.find(v => mismaArea(v.gerencia, gerencia) && mismaArea(v.seccion, seccion)) || null;
}
function estadoVentana(v) {
  if (!v) return { estado: 'abierta', abre: '', cierra: '', mensaje: '' };
  const hoy = hoyLima();
  const estado = v.abre && hoy < v.abre ? 'antes' : v.cierra && hoy > v.cierra ? 'vencida' : 'abierta';
  return { estado, abre: v.abre, cierra: v.cierra, mensaje: v.mensaje };
}
const mensajeAntes = v => v.mensaje || 'Esta sección estará disponible desde el ' + fechaLarga(v.abre) + '.';
async function exigirVentanaAbierta(env, campId, gerencia, seccion) {
  const v = await ventanaDe(env, campId, gerencia, seccion);
  if (v && estadoVentana(v).estado === 'antes') throw new HttpError(423, mensajeAntes(v));
}

async function encuestadoPorToken(env, k) {
  if (!k || k.length < 12) throw new HttpError(401, 'Enlace inválido');
  const e = await env.DB.prepare('SELECT * FROM encuestados WHERE token = ?').bind(k).first();
  if (!e) throw new HttpError(401, 'Enlace inválido o vencido');
  await exigirVentanaAbierta(env, e.campana_id, e.gerencia, e.seccion);   // sección que aún no abre: 423 con el mensaje
  return e;
}

async function marcarEnCurso(env, e) {
  if (e.estado === 'pendiente') {
    await env.DB.prepare("UPDATE encuestados SET estado='en_curso', actualizado=? WHERE id=?").bind(ahora(), e.id).run();
  } else {
    await env.DB.prepare('UPDATE encuestados SET actualizado=? WHERE id=?').bind(ahora(), e.id).run();
  }
}

// Un encuestado puede responder los procesos de su sección, los que eligió con el buscador y los que agregó.
async function procesoPermitido(env, e, procesoId) {
  const p = await env.DB.prepare('SELECT * FROM procesos WHERE id=? AND campana_id=?').bind(procesoId, e.campana_id).first();
  if (!p) throw new HttpError(404, 'Proceso no encontrado');
  if (p.fuera_alcance) throw new HttpError(409, 'Este proceso no se levanta en esta encuesta');
  const a = await env.DB.prepare('SELECT origen FROM asignaciones WHERE encuestado_id=? AND proceso_id=?').bind(e.id, p.id).first();
  if (a && a.origen === 'excluido') throw new HttpError(403, 'Este proceso ya no está en tu lista. Si te corresponde, búscalo en el paso 2.');
  if ((mismaArea(p.gerencia, e.gerencia) && mismaArea(p.seccion, e.seccion)) || p.creado_por === e.id) return p;
  if (!a) throw new HttpError(403, 'Primero elige este proceso en el paso 1');
  return p;
}

// Un proceso es «de su sección» si está en su gerencia y sección, sea del inventario o agregado por cualquier persona de la
// sección: lo que alguien agrega lo ven todos al refrescar. El que agregó la persona misma no cuenta aquí: es «propio» y se
// muestra en su parte 2.
const deSuSeccion = (p, e) => mismaArea(p.gerencia, e.gerencia) && mismaArea(p.seccion, e.seccion) && !(p.fuente === 'nuevo' && p.creado_por === e.id);

async function rutaSesion(env, url) {
  const e = await encuestadoPorToken(env, url.searchParams.get('k'));
  const [camp, procs, asig, revs, resps, sis, pre, asigCons, respOtros, ultimas, analisis] = await Promise.all([
    env.DB.prepare('SELECT nombre, cliente, logo, ia_auto FROM campanas WHERE id=?').bind(e.campana_id).first(),
    env.DB.prepare(`SELECT id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, descripcion, fuente, creado_por, orden, matriz, actualizado_en, validacion
      FROM procesos WHERE campana_id=? AND fuera_alcance=0`).bind(e.campana_id).all(),
    env.DB.prepare('SELECT proceso_id, origen FROM asignaciones WHERE encuestado_id=?').bind(e.id).all(),
    env.DB.prepare('SELECT proceso_id, estado, comentario FROM revisiones WHERE encuestado_id=?').bind(e.id).all(),
    env.DB.prepare('SELECT proceso_id, pregunta, texto, sistemas, checklist, datos FROM respuestas WHERE encuestado_id=?').bind(e.id).all(),
    env.DB.prepare('SELECT nombre, tipo FROM sistemas WHERE campana_id=? ORDER BY nombre').bind(e.campana_id).all(),
    env.DB.prepare('SELECT pc.proceso_id, pc.punto, pc.texto, pc.archivos, pc.actualizado FROM precarga pc JOIN procesos p ON p.id=pc.proceso_id WHERE p.campana_id=?').bind(e.campana_id).all(),
    // Responsables asignados por el equipo (nombres sugeridos) y personas que ya empezaron a responder un proceso.
    env.DB.prepare("SELECT a.proceso_id, a.encuestado_id, x.nombre FROM asignaciones a JOIN encuestados x ON x.id=a.encuestado_id WHERE x.campana_id=? AND a.origen='consultor'").bind(e.campana_id).all(),
    env.DB.prepare("SELECT DISTINCT r.proceso_id, x.nombre FROM respuestas r JOIN encuestados x ON x.id=r.encuestado_id WHERE x.campana_id=? AND x.id<>? AND (trim(r.texto)<>'' OR r.sistemas<>'[]')").bind(e.campana_id, e.id).all(),
    // Última respuesta con texto de cada proceso y cuándo se estructuró por última vez: si la respuesta es más nueva, la descripción está desactualizada.
    env.DB.prepare("SELECT r.proceso_id, MAX(r.actualizado) AS ultima FROM respuestas r JOIN encuestados x ON x.id=r.encuestado_id WHERE x.campana_id=? AND trim(r.texto)<>'' GROUP BY r.proceso_id").bind(e.campana_id).all(),
    env.DB.prepare('SELECT proceso_id, generado FROM estructurado WHERE campana_id=?').bind(e.campana_id).all()
  ]);
  // «excluido»: el equipo quitó de su lista un proceso de su sección (no le corresponde).
  const excluidos = new Set(asig.results.filter(a => a.origen === 'excluido').map(a => a.proceso_id));
  const elegidos = new Set(asig.results.filter(a => a.origen !== 'excluido').map(a => a.proceso_id));
  // Procesos que el equipo le asignó o que le corresponden por su nombre en el inventario anterior.
  const asignadoPor = {};
  asig.results.forEach(a => { if (a.origen && a.origen !== 'encuestado' && a.origen !== 'excluido') asignadoPor[a.proceso_id] = a.origen; });
  // Su sección (del inventario o agregados por cualquier persona de la sección), lo que eligió con el buscador y lo que agregó.
  // La sección se compara normalizada: una diferencia de mayúsculas o tildes en la carga no deja a nadie sin procesos.
  const enSeccion = p => deSuSeccion(p, e);
  const orden = (a, b) => (a.orden - b.orden) || normal(a.macroproceso).localeCompare(normal(b.macroproceso))
    || normal(a.proceso).localeCompare(normal(b.proceso)) || normal(a.subproceso).localeCompare(normal(b.subproceso));
  const mios = new Set(asig.results.filter(a => a.origen === 'consultor').map(a => a.proceso_id));
  const sugeridosPor = {}, completandoPor = {};
  asigCons.results.forEach(x => { if (x.encuestado_id !== e.id) (sugeridosPor[x.proceso_id] = sugeridosPor[x.proceso_id] || []).push(x.nombre); });
  respOtros.results.forEach(x => { (completandoPor[x.proceso_id] = completandoPor[x.proceso_id] || []).push(x.nombre); });
  const procesos = procs.results.filter(p => (enSeccion(p) && !excluidos.has(p.id)) || p.creado_por === e.id || elegidos.has(p.id)).sort(orden)
    .map(p => Object.assign(publico(p), {
      enSeccion: enSeccion(p),
      propio: p.fuente === 'nuevo' && p.creado_por === e.id,
      elegido: elegidos.has(p.id),
      asignado: asignadoPor[p.id] || '',
      mio: mios.has(p.id),                              // el equipo se lo asignó a esta persona
      sugeridos: sugeridosPor[p.id] || [],              // otras personas a quienes el equipo se lo asignó (solo nombres)
      completando: completandoPor[p.id] || []           // otras personas que ya empezaron a responderlo (solo nombres, nunca lo que dijeron)
    }));
  log('sesion', { campana: e.campana_id, origen: e.origen, estado: e.estado, procesos: procesos.length, k: mascara(e.token) });
  // Puntos que el equipo precargó (ids) y su texto: la encuesta lo muestra tal cual, de solo lectura, sin importar lo que tenga la matriz.
  // La precarga no marca ningún check: eso solo lo hace la respuesta de la persona.
  const precarga = {}, precarga_txt = {}, visibles = new Set(procesos.map(x => x.id));
  pre.results.forEach(x => {
    if (!visibles.has(x.proceso_id)) return;
    (precarga[x.proceso_id] = precarga[x.proceso_id] || []).push(x.punto);
    const texto = String(x.texto || '').trim();
    if (!texto) return;
    let archivos = [];
    try { archivos = JSON.parse(x.archivos || '[]'); } catch (_) { /* sin archivos */ }
    (precarga_txt[x.proceso_id] = precarga_txt[x.proceso_id] || {})[x.punto] = { texto, archivos: Array.isArray(archivos) ? archivos : [], actualizado: x.actualizado };
  });
  // Lo ya trabajado de cada proceso (IA, documentos, equipo, otras validaciones) desde la matriz, la única fuente: la persona
  // lo conserva, lo edita o lo reemplaza. Solo los campos con punto en el checklist; nunca el resto de la matriz.
  const eventos = await ultimosEventos(env, { campana_id: e.campana_id }), valores = {};
  const ultimaResp = {}, generadoEn = {};
  ultimas.results.forEach(x => { ultimaResp[x.proceso_id] = x.ultima; });
  analisis.results.forEach(x => { generadoEn[x.proceso_id] = x.generado; });
  const desactualizado = pid => !!ultimaResp[pid] && (!generadoEn[pid] || ultimaResp[pid] > generadoEn[pid]);
  procs.results.forEach(p => {
    if (!visibles.has(p.id)) return;
    const v = valoresDeProceso(p, leerMatriz(p.matriz), eventos[p.id], { desactualizado: desactualizado(p.id) });
    if (Object.keys(v).length) valores[p.id] = v;
  });
  // Puntos del checklist que otras personas ya cubrieron en los procesos que esta persona responde: solo sus nombres, nunca su texto.
  const activos = revs.results.filter(r => (r.estado === 'vigente' || r.estado === 'cambio') && visibles.has(r.proceso_id)).map(r => r.proceso_id);
  const otros = {};
  for (let i = 0; i < activos.length; i += 30) {
    const tanda = activos.slice(i, i + 30);
    const rs = await env.DB.prepare(`SELECT r.proceso_id, r.checklist, x.nombre FROM respuestas r JOIN encuestados x ON x.id=r.encuestado_id
      WHERE x.campana_id=? AND x.id<>? AND r.proceso_id IN (${tanda.map(() => '?').join(',')})`).bind(e.campana_id, e.id, ...tanda).all();
    rs.results.forEach(r => {
      const ck = leerMatriz(r.checklist);
      Object.keys(ck).forEach(k => {
        if (k[0] === '_' || !ck[k] || ck[k].estado !== 'cubierto') return;
        const o = (otros[r.proceso_id] = otros[r.proceso_id] || {}), l = (o[k] = o[k] || []);
        if (!l.includes(r.nombre)) l.push(r.nombre);
      });
    });
  }
  const revisiones = {};
  revs.results.forEach(r => { revisiones[r.proceso_id] = { estado: r.estado, comentario: r.comentario }; });
  const respuestas = {};
  resps.results.forEach(r => {
    (respuestas[r.proceso_id] = respuestas[r.proceso_id] || {})[r.pregunta] = {
      texto: r.texto, sistemas: JSON.parse(r.sistemas || '[]'), checklist: leerMatriz(r.checklist), datos: leerMatriz(r.datos)
    };
  });
  return {
    ok: true,
    campana: camp,
    encuestado: { nombre: e.nombre, gerencia: e.gerencia, seccion: e.seccion, rol: e.rol, estado: e.estado, origen: e.origen },
    procesos, revisiones, respuestas, precarga, precarga_txt, otros, valores,
    sistemas: sis.results,
    bloques: BLOQUES,
    fuera_alcance: (await env.DB.prepare('SELECT COUNT(*) AS n FROM procesos WHERE campana_id=? AND fuera_alcance=1').bind(e.campana_id).first()).n,
    areas: await areasDeCampana(env, e.campana_id)
  };
}

async function rutaRevision(env, b) {
  const e = await encuestadoPorToken(env, b.k);
  const p = await procesoPermitido(env, e, b.proceso_id);
  if (!ESTADOS_REVISION.includes(b.estado)) throw new HttpError(400, 'Estado inválido');
  await env.DB.prepare(`INSERT INTO revisiones (encuestado_id, proceso_id, estado, comentario, actualizado) VALUES (?,?,?,?,?)
    ON CONFLICT(encuestado_id, proceso_id) DO UPDATE SET estado=excluded.estado, comentario=excluded.comentario, actualizado=excluded.actualizado`)
    .bind(e.id, p.id, b.estado, txt(b.comentario, 1500), ahora()).run();
  await marcarEnCurso(env, e);
  return { ok: true };
}

// Nombre de un proceso para compararlo: sin tildes, códigos, paréntesis ni signos.
const claveProceso = s => normal(s).replace(/\([^)]*\)/g, ' ').replace(/^[a-z]{0,4}\.?\d+(\.\d+)*\s+/, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const tokensProceso = c => new Set(c.split(' ').filter(t => t && !VACIAS.has(t)));
// «Parecido»: todas las palabras del nombre más corto (mínimo 2) están en el otro.
function nombreParecido(a, b) {
  const ta = tokensProceso(a), tb = tokensProceso(b);
  const [c, l] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  return c.size >= 2 && [...c].every(t => l.has(t));
}

async function rutaProcesoNuevo(env, b) {
  const e = await encuestadoPorToken(env, b.k);
  const nombre = txt(b.proceso, 200);
  if (!nombre) throw new HttpError(400, 'Indica el nombre del proceso');
  // Sección o área a la que pertenece el proceso: debe ser una del inventario; si no llega, la de la persona.
  let gerencia = e.gerencia, seccion = e.seccion;
  if (b.seccion_nueva) seccion = txt(b.seccion_nueva, 150) || seccion;   // área que aún no está en el inventario (p. ej. un negocio nuevo)
  else if (b.seccion) {
    const hallada = (await areasDeCampana(env, e.campana_id)).flatMap(a => a.secciones.map(s => ({ gerencia: a.gerencia, seccion: s })))
      .find(x => mismaArea(x.seccion, b.seccion) && (!b.gerencia || mismaArea(x.gerencia, b.gerencia)));
    if (!hallada) throw new HttpError(400, 'Elige una sección de la lista');
    gerencia = hallada.gerencia; seccion = hallada.seccion;
  }
  // Antes de crearlo se busca si ya existe (en el inventario o agregado por otra persona): un duplicado confunde
  // la matriz y parte las respuestas. Mismo nombre y misma sección: no se crea. Mismo nombre en otra sección o nombre
  // parecido: se ofrece usar el existente y, si es otro distinto, se crea con confirmar_distinto.
  const clave = claveProceso(nombre);
  if (clave) {
    const todos = (await env.DB.prepare(`SELECT id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, descripcion, fuente, fuera_alcance
      FROM procesos WHERE campana_id=?`).bind(e.campana_id).all()).results;
    const exactos = [], parecidos = [];
    todos.forEach(p => {
      const claves = [p.subproceso || p.proceso || p.macroproceso, p.proceso].map(claveProceso).filter(Boolean);
      if (claves.includes(clave)) exactos.push(p);
      else if (claves.some(c => nombreParecido(c, clave))) parecidos.push(p);
    });
    const mismaSec = p => mismaArea(p.gerencia, gerencia) && mismaArea(p.seccion, seccion);
    const exacto = exactos.find(mismaSec) || exactos[0];
    if (exacto && exacto.fuera_alcance) throw new HttpError(409, `«${nombre}» ya existe, pero no se levanta en esta encuesta. Si te corresponde, avisa al equipo consultor.`);
    const bloqueado = !!exacto && mismaSec(exacto);
    if (exacto && (bloqueado || !b.confirmar_distinto)) {
      log('proceso_duplicado', { campana: e.campana_id, bloqueado });
      return { ok: true, duplicado: publico(exacto), bloqueado };
    }
    const cercanos = parecidos.filter(p => !p.fuera_alcance).slice(0, 5);
    if (!exacto && cercanos.length && !b.confirmar_distinto) {
      log('proceso_parecido', { campana: e.campana_id, n: cercanos.length });
      return { ok: true, parecidos: cercanos.map(publico) };
    }
  }
  const id = uid();
  await env.DB.prepare(`INSERT INTO procesos (id, campana_id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, descripcion, fuente, creado_por, orden)
    VALUES (?,?,?,?,?,?,?,?,?,'nuevo',?,9999)`)
    .bind(id, e.campana_id, '', gerencia, seccion, txt(b.macroproceso, 200), nombre, txt(b.subproceso, 200), txt(b.descripcion, 1500), e.id).run();
  await env.DB.prepare(`INSERT INTO revisiones (encuestado_id, proceso_id, estado, comentario, actualizado) VALUES (?,?,'vigente','',?)`)
    .bind(e.id, id, ahora()).run();
  await marcarEnCurso(env, e);
  return { ok: true, proceso: { id, codigo: '', gerencia, seccion, macroproceso: txt(b.macroproceso, 200), proceso: nombre,
    subproceso: txt(b.subproceso, 200), descripcion: txt(b.descripcion, 1500), nuevo: true, enSeccion: false, propio: true, elegido: false } };
}

// Asigna procesos a una persona. Por tandas de 30: límite de parámetros de D1. La primera asignación manda (no se
// sobrescribe el origen). Si la persona los eligió quedan como "participo"; si los asignó el equipo o su nombre en el
// inventario anterior, la persona confirma su relación con cada uno.
async function asignarProcesos(env, e, ids, origen) {
  const t = ahora(), procesos = [];
  for (let i = 0; i < ids.length; i += 30) {
    const tanda = ids.slice(i, i + 30);
    const r = await env.DB.prepare(`SELECT * FROM procesos WHERE campana_id=? AND fuera_alcance=0 AND id IN (${tanda.map(() => '?').join(',')})`)
      .bind(e.campana_id, ...tanda).all();
    procesos.push(...r.results);
  }
  const st = [];
  procesos.forEach(p => {
    // Si el equipo lo había quitado de su lista, elegirlo o asignarlo de nuevo lo devuelve.
    if (origen !== 'inventario') st.push(env.DB.prepare("DELETE FROM asignaciones WHERE encuestado_id=? AND proceso_id=? AND origen='excluido'").bind(e.id, p.id));
    st.push(env.DB.prepare('INSERT OR IGNORE INTO asignaciones (encuestado_id, proceso_id, creado, origen) VALUES (?,?,?,?)')
      .bind(e.id, p.id, t, origen));
    if (origen !== 'encuestado') return;
    // Si antes dijo "no participo" o "ya no se hace", elegirlo lo vuelve a activar.
    st.push(env.DB.prepare(`INSERT INTO revisiones (encuestado_id, proceso_id, estado, comentario, actualizado) VALUES (?,?,'vigente','',?)
      ON CONFLICT(encuestado_id, proceso_id) DO UPDATE SET
        estado=CASE WHEN revisiones.estado IN ('vigente','cambio') THEN revisiones.estado ELSE 'vigente' END, actualizado=excluded.actualizado`)
      .bind(e.id, p.id, t));
  });
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  return procesos;
}

// Elegir uno o varios procesos del inventario (de cualquier gerencia): quedan en su lista y listos para responder.
async function rutaElegir(env, b) {
  const e = await encuestadoPorToken(env, b.k);
  const ids = [...new Set((Array.isArray(b.proceso_ids) ? b.proceso_ids : [b.proceso_id]).map(x => txt(x, 60)).filter(Boolean))].slice(0, 60);
  if (!ids.length) throw new HttpError(400, 'No se indicó el proceso');
  const procesos = await asignarProcesos(env, e, ids, 'encuestado');
  if (!procesos.length) throw new HttpError(404, 'Proceso no encontrado');
  await marcarEnCurso(env, e);
  const vista = p => Object.assign(publico(p), {
    enSeccion: deSuSeccion(p, e),
    propio: p.fuente === 'nuevo' && p.creado_por === e.id,
    elegido: true
  });
  return { ok: true, proceso: vista(procesos[0]), procesos: procesos.map(vista) };
}

// Quitar un proceso de su lista: borra solo lo de esta persona. Un proceso nuevo que nadie
// más eligió ni respondió desaparece; si alguien más lo usa, se conserva para esa persona.
async function rutaSoltar(env, b) {
  const e = await encuestadoPorToken(env, b.k);
  const p = await procesoPermitido(env, e, b.proceso_id);
  const otros = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM asignaciones WHERE proceso_id=? AND encuestado_id<>?) +
      (SELECT COUNT(*) FROM revisiones WHERE proceso_id=? AND encuestado_id<>?) +
      (SELECT COUNT(*) FROM respuestas WHERE proceso_id=? AND encuestado_id<>?) AS n`)
    .bind(p.id, e.id, p.id, e.id, p.id, e.id).first();
  const st = [
    env.DB.prepare('DELETE FROM asignaciones WHERE encuestado_id=? AND proceso_id=?').bind(e.id, p.id),
    env.DB.prepare('DELETE FROM revisiones WHERE encuestado_id=? AND proceso_id=?').bind(e.id, p.id),
    env.DB.prepare('DELETE FROM respuestas WHERE encuestado_id=? AND proceso_id=?').bind(e.id, p.id)
  ];
  if (p.fuente === 'nuevo' && p.creado_por === e.id && !otros.n) {
    st.push(env.DB.prepare('DELETE FROM estructurado WHERE proceso_id=?').bind(p.id));
    st.push(env.DB.prepare('DELETE FROM precarga WHERE proceso_id=?').bind(p.id));
    st.push(...sentenciasRastroDeProcesos(env, 'SELECT ?', [p.id]));
    st.push(env.DB.prepare('DELETE FROM procesos WHERE id=?').bind(p.id));
  }
  await env.DB.batch(st);
  return { ok: true };
}

// Pregunta estructurada: se guarda lo marcado (aunque esté a medias) y el punto solo queda cubierto cuando la respuesta está completa.
async function respuestaEstructurada(env, e, p, bloque, b, ctx) {
  if (!b.datos || typeof b.datos !== 'object') throw new HttpError(400, 'Falta la respuesta');
  const datos = limpiarDatos(b.datos), ev = evaluar(datos), punto = bloque.puntos[0][0];
  const prev = await env.DB.prepare('SELECT checklist FROM respuestas WHERE encuestado_id=? AND proceso_id=? AND pregunta=?').bind(e.id, p.id, bloque.id).first();
  const c = leerMatriz(prev && prev.checklist);
  if (ev.completo) c[punto] = { estado: 'cubierto', fuente: 'persona', evidencia: resumenTexto(datos).slice(0, 200) }; else delete c[punto];
  await env.DB.prepare(`INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, checklist, datos, actualizado) VALUES (?,?,?,?,?,?)
    ON CONFLICT(encuestado_id, proceso_id, pregunta) DO UPDATE SET checklist=excluded.checklist, datos=excluded.datos, actualizado=excluded.actualizado`)
    .bind(e.id, p.id, bloque.id, JSON.stringify(c), JSON.stringify(datos), ahora()).run();
  await marcarEnCurso(env, e);
  if (datos.confidencial) registrarEventos(env, ctx, [eventoPrimeraRespuesta(e, p.id, bloque.id)]);
  return { ok: true, completo: ev.completo, faltan: ev.faltan, datos, checklist: c };
}

async function rutaRespuesta(env, b, ctx) {
  const e = await encuestadoPorToken(env, b.k);
  const p = await procesoPermitido(env, e, b.proceso_id);
  if (!PREGUNTAS.includes(b.pregunta)) throw new HttpError(400, 'Pregunta inválida');
  if (esEstructurada(b.pregunta)) return respuestaEstructurada(env, e, p, BLOQUES.find(x => x.id === b.pregunta), b, ctx);
  const sistemas = Array.isArray(b.sistemas) ? b.sistemas.map(s => txt(s, 120)).filter(Boolean).slice(0, 60) : [];
  await env.DB.prepare(`INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, sistemas, actualizado) VALUES (?,?,?,?,?,?)
    ON CONFLICT(encuestado_id, proceso_id, pregunta) DO UPDATE SET texto=excluded.texto, sistemas=excluded.sistemas, actualizado=excluded.actualizado`)
    .bind(e.id, p.id, b.pregunta, txt(b.texto, MAX_TEXTO), JSON.stringify(sistemas), ahora()).run();
  // Una aplicación que la persona agregó a mano (no estaba en la lista) queda en la lista de la campaña para los demás.
  if (sistemas.length) {
    const cat = new Set((await env.DB.prepare('SELECT nombre FROM sistemas WHERE campana_id=?').bind(e.campana_id).all()).results.map(x => normal(x.nombre)));
    const nuevos = [...new Map(sistemas.filter(n => !cat.has(normal(n))).map(n => [normal(n), n])).values()].slice(0, 10);
    if (nuevos.length) await env.DB.batch(nuevos.map(n => env.DB.prepare("INSERT INTO sistemas (id, campana_id, nombre, tipo) VALUES (?,?,?,'agregado')").bind(uid(), e.campana_id, n)));
  }
  // Sistemas que la IA detectó y la persona desmarcó: no se vuelven a marcar solos (se guardan en el checklist).
  if (Array.isArray(b.sis_rechazados)) {
    const r = await env.DB.prepare('SELECT checklist FROM respuestas WHERE encuestado_id=? AND proceso_id=? AND pregunta=?').bind(e.id, p.id, b.pregunta).first();
    const c = leerMatriz(r && r.checklist);
    c._sistemas_rechazados = b.sis_rechazados.map(s => txt(s, 120)).filter(Boolean).slice(0, 60);
    await env.DB.prepare('UPDATE respuestas SET checklist=? WHERE encuestado_id=? AND proceso_id=? AND pregunta=?').bind(JSON.stringify(c), e.id, p.id, b.pregunta).run();
  }
  await marcarEnCurso(env, e);
  if (txt(b.texto, MAX_TEXTO) || sistemas.length) registrarEventos(env, ctx, [eventoPrimeraRespuesta(e, p.id, b.pregunta)]);   // embudo: solo la primera con contenido
  return { ok: true };
}

// Pista para Whisper: primero el glosario y luego los sistemas (sin el detalle entre paréntesis), sin repetir y
// cortada entre términos. Whisper admite unos 224 tokens de pista: con una más larga, Workers AI falla con
// "3030: Failed to decode audio file" aunque el audio esté bien (pasó con los 26 sistemas de TDP, ~600 caracteres).
const MAX_PISTA = 350;
function pistaWhisper(glosario, sistemas) {
  const terminos = [];
  String(glosario || '').split(/[,;\n]/).concat(sistemas.map(s => String(s).replace(/\s*\([^)]*\)/g, '')))
    .map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .forEach(t => { if (!terminos.some(p => normal(p) === normal(t))) terminos.push(t); });
  let out = '';
  terminos.forEach(t => { const sig = out ? out + ', ' + t : t; if (sig.length <= MAX_PISTA) out = sig; });
  return out;
}

async function rutaTranscribir(env, req, url) {
  const e = await encuestadoPorToken(env, url.searchParams.get('k'));
  const buf = await req.arrayBuffer();
  if (!buf.byteLength) throw new HttpError(400, 'Audio vacío');
  if (buf.byteLength > MAX_AUDIO) throw new HttpError(413, 'Tramo de audio demasiado grande');
  const camp = await env.DB.prepare('SELECT glosario FROM campanas WHERE id=?').bind(e.campana_id).first();
  const sis = await env.DB.prepare('SELECT nombre FROM sistemas WHERE campana_id=? LIMIT 40').bind(e.campana_id).all();
  // El glosario orienta a Whisper con siglas y nombres propios que suele escribir mal.
  const pista = pistaWhisper(camp && camp.glosario, sis.results.map(s => s.nombre));
  const audio = aBase64(buf);
  const segundos = Math.ceil(buf.byteLength / BYTES_POR_SEGUNDO_WAV);
  // Cada intento se cobra aparte, así que cada uno pasa por el tope diario antes de llamar a Whisper.
  const whisper = async p => { await reservarAudioIA(env, segundos);
    return env.AI.run(WHISPER, { audio, language: 'es', vad_filter: true, initial_prompt: p || undefined }); };
  // Workers AI a veces responde "3030: Failed to decode audio file" con audio válido: el mismo archivo falla y al
  // repetirlo funciona (pruebas del 2026-09-30, ~1 de cada 3 llamadas). Se reintenta con pausa, alternando con y
  // sin pista por si la pista fuera la causa (sin pista solo se pierde la ayuda con siglas y nombres).
  const intentos = [pista, '', pista, '', ''];
  let r = null, ultimo = null;
  for (let i = 0; i < intentos.length && !r; i++) {
    if (i) await new Promise(ok => setTimeout(ok, 400 * i));
    try {
      r = await whisper(intentos[i]);
    } catch (err) {
      if (err instanceof HttpError) throw err;   // tope diario: no reintentar
      ultimo = err;
      log('whisper_reintento', { campana: e.campana_id, intento: i + 1, pista: intentos[i].length, bytes: buf.byteLength,
        error: String((err && err.message) || err).slice(0, 160) });
    }
  }
  if (!r) {
    console.error('whisper', ultimo && ultimo.message);
    throw new HttpError(502, 'No se pudo transcribir el audio. Inténtalo de nuevo o escribe tu respuesta.');
  }
  return { ok: true, texto: String(r.text || '').trim() };
}

async function rutaEnviar(env, b, ctx) {
  const e = await encuestadoPorToken(env, b.k);
  await env.DB.prepare("UPDATE encuestados SET estado='enviado', actualizado=? WHERE id=?").bind(ahora(), e.id).run();
  log('enviado', { campana: e.campana_id, k: mascara(e.token) });
  registrarEventos(env, ctx, [eventoEncuestaTerminada(e)]);   // embudo: fecha del «Terminé» (solo la primera vez)
  return { ok: true };
}

// ---------------------------------------------------------------- enlace abierto
async function campanaAbierta(env, c) {
  if (!c || c.length < 8) throw new HttpError(404, 'Este enlace no es válido.');
  const camp = await env.DB.prepare('SELECT * FROM campanas WHERE codigo_publico=?').bind(c).first();
  if (!camp || !camp.abierta) throw new HttpError(404, 'Este enlace no está activo. Pide el enlace vigente al equipo consultor.');
  return camp;
}

// Gerencias y secciones para el registro: las del inventario y las de las personas cargadas
// (no las que escribieron otros al registrarse, para no propagar errores de tipeo).
async function areasDeCampana(env, campId) {
  const r = await env.DB.prepare(`SELECT gerencia, seccion FROM procesos WHERE campana_id=? AND fuente<>'nuevo'
    UNION SELECT gerencia, seccion FROM encuestados WHERE campana_id=? AND origen='carga'`).bind(campId, campId).all();
  const m = {};
  r.results.forEach(x => { (m[x.gerencia] = m[x.gerencia] || new Set()).add(x.seccion); });
  areasDeEstructura(await leerEstructura(env, campId)).forEach(a => { m[a.gerencia] = m[a.gerencia] || new Set(); a.secciones.forEach(x => m[a.gerencia].add(x)); });
  const orden = (a, b) => a.localeCompare(b, 'es');
  return Object.keys(m).sort(orden).map(g => ({ gerencia: g, secciones: Array.from(m[g]).sort(orden) }));
}

async function rutaAbierta(env, url, ctx) {
  const camp = await campanaAbierta(env, url.searchParams.get('c'));
  const g = txt(url.searchParams.get('g'), 150), sec = txt(url.searchParams.get('s'), 150);
  log('abierta', { campana: camp.id, g: !!g, s: !!sec });
  const areas = await areasDeCampana(env, camp.id);
  const salida = { ok: true, campana: { nombre: camp.nombre, cliente: camp.cliente, logo: camp.logo || '' }, dominio: camp.dominio || '', areas };
  if (sec) {
    // Enlace de sección: la sección viene en el enlace y debe existir en el mapa.
    const area = areas.find(a => mismaArea(a.gerencia, g));
    const nombreSec = area && area.secciones.find(x => mismaArea(x, sec));
    if (!nombreSec) throw new HttpError(404, 'Este enlace ya no es válido. Pide uno nuevo al equipo consultor.');
    const visitante = visitanteValido(url.searchParams.get('v'));   // embudo: solo si llega el visitante; se registra aparte y sin demora
    if (visitante) registrarEventos(env, ctx, [eventoEnlaceAbierto(camp.id, area.gerencia, nombreSec, visitante)]);
    const v = estadoVentana(await ventanaDe(env, camp.id, area.gerencia, nombreSec));
    const bloqueada = v.estado === 'antes';
    let resp = [];
    if (!bloqueada) {
      // Avance de cada persona (solo cifras): «X de N confirmados» = procesos de la sección con su relación marcada.
      const [pers, procs, revs, excl] = await Promise.all([
        env.DB.prepare('SELECT id, nombre, rol, gerencia, seccion, actualizado, ultimo_acceso FROM encuestados WHERE campana_id=? ORDER BY nombre').bind(camp.id).all(),
        env.DB.prepare('SELECT id, gerencia, seccion, fuente, fuera_alcance, creado_por FROM procesos WHERE campana_id=?').bind(camp.id).all(),
        env.DB.prepare('SELECT r.encuestado_id, r.proceso_id FROM revisiones r JOIN encuestados e ON e.id=r.encuestado_id WHERE e.campana_id=?').bind(camp.id).all(),
        env.DB.prepare("SELECT a.encuestado_id, a.proceso_id FROM asignaciones a JOIN encuestados e ON e.id=a.encuestado_id WHERE e.campana_id=? AND a.origen='excluido'").bind(camp.id).all()
      ]);
      const base = procs.results.filter(p => !p.fuera_alcance && mismaArea(p.gerencia, area.gerencia) && mismaArea(p.seccion, nombreSec));
      resp = pers.results.filter(x => mismaArea(x.gerencia, area.gerencia) && mismaArea(x.seccion, nombreSec)).map(x => {
        const fuera = new Set(excl.results.filter(a => a.encuestado_id === x.id).map(a => a.proceso_id));
        const suyos = new Set(base.filter(p => !fuera.has(p.id) && p.creado_por !== x.id).map(p => p.id));
        const hechos = revs.results.filter(r => r.encuestado_id === x.id && suyos.has(r.proceso_id)).length;
        return { id: x.id, nombre: x.nombre, rol: x.rol, acceso: x.ultimo_acceso || x.actualizado || '', confirmados: hechos, total: suyos.size };
      });
    }
    salida.seccion = { gerencia: area.gerencia, seccion: nombreSec, bloqueada, mensaje: bloqueada ? mensajeAntes(v) : '', responsables: resp };
  }
  return salida;
}

// Verificación ligera con PIN de 4 dígitos (RNF-01). Quien aún no tiene PIN (cargado por Excel o registrado antes)
// lo crea en su primer ingreso con el mismo envío. 5 fallos seguidos bloquean a la persona hasta que MBC la desbloquee desde la
// consola (pin_bloqueo no vacío); además cada IP tiene su propio límite temporal.
const PIN_FALLOS_MAX = 5;
const MSG_PIN = 'Los datos no coinciden. Revisa tu PIN o pide a la consultora que lo restablezca.';
async function exigirPin(env, e, pin, ip) {
  const ventana = Math.floor(Date.now() / 600000), clave = 'r:' + String(ip || 'sin-ip').slice(0, 60), limite = (Number(env.LIMITE_INTENTOS) || 15) * 2;
  const bloqueada = () => new HttpError(423, 'Tu acceso está bloqueado por intentos fallidos. Pide al equipo MBC que lo desbloquee.', { bloqueado: true });
  const fila = await env.DB.prepare('SELECT n FROM login_intentos WHERE ip=? AND ventana=?').bind(clave, ventana).first();
  if (fila && fila.n >= limite) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos y vuelve a intentar.');
  if (e.pin_bloqueo) throw bloqueada();
  if (!e.pin_hash) {   // primer ingreso: crea su PIN. Solo gana el primer envío: si otro lo creó en paralelo, este se rechaza.
    if (!pinValido(pin)) throw new HttpError(400, 'Crea un PIN de 4 dígitos.', { requierePin: 'crear' });
    const sal = salNueva();
    const hecho = await env.DB.prepare("UPDATE encuestados SET pin_hash=?, pin_sal=?, pin_fallos=0, pin_bloqueo='' WHERE id=? AND pin_hash='' RETURNING id").bind(await hashPin(pin, sal), sal, e.id).first();
    if (!hecho) throw new HttpError(409, 'Esta persona ya creó su PIN. Vuelve a elegir tu nombre e ingresa con él.', { requierePin: 'pedir' });
    return 'creado';
  }
  if (!pinValido(pin)) throw new HttpError(400, 'Escribe tu PIN de 4 dígitos.', { requierePin: 'pedir' });
  // El intento se cuenta ANTES de comparar el PIN y de forma atómica: así una ráfaga de envíos en paralelo no puede probar más de
  // 5 PIN (solo los 5 primeros llegan a compararse; el resto se rechaza como bloqueado).
  const intento = await env.DB.prepare("UPDATE encuestados SET pin_fallos = pin_fallos + 1 WHERE id=? AND pin_bloqueo='' RETURNING pin_fallos").bind(e.id).first();
  const bloquear = () => env.DB.prepare("UPDATE encuestados SET pin_bloqueo=? WHERE id=? AND pin_bloqueo=''").bind(ahora(), e.id).run();
  if (!intento) throw bloqueada();
  if (intento.pin_fallos > PIN_FALLOS_MAX) { await bloquear(); throw bloqueada(); }
  if (await verificarPin(pin, e.pin_sal, e.pin_hash)) {
    await env.DB.prepare("UPDATE encuestados SET pin_fallos=0 WHERE id=? AND pin_bloqueo=''").bind(e.id).run();
    return 'ok';
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO login_intentos (ip, ventana, n) VALUES (?,?,1) ON CONFLICT(ip, ventana) DO UPDATE SET n=n+1').bind(clave, ventana),
    env.DB.prepare('DELETE FROM login_intentos WHERE ventana < ?').bind(ventana - 6)
  ]);
  if (intento.pin_fallos >= PIN_FALLOS_MAX) {
    await bloquear();
    throw new HttpError(423, 'Superaste los 5 intentos: tu acceso quedó bloqueado. Pide al equipo MBC que lo desbloquee.', { bloqueado: true });
  }
  throw new HttpError(401, MSG_PIN, { requierePin: 'pedir' });
}
const tocarAcceso = (env, e) => env.DB.prepare('UPDATE encuestados SET ultimo_acceso=? WHERE id=?').bind(ahora(), e.id).run();

// Enlace de sección: la persona elige su nombre en la lista y entra a su registro con su PIN.
async function rutaIdentificar(env, b, ctx) {
  const camp = await campanaAbierta(env, b.c);
  const e = await env.DB.prepare('SELECT * FROM encuestados WHERE id=? AND campana_id=?').bind(txt(b.id, 60), camp.id).first();
  if (!e) throw new HttpError(404, 'No encontramos a esa persona. Actualiza la página y elige de nuevo.');
  await exigirVentanaAbierta(env, camp.id, e.gerencia, e.seccion);
  const pin = await exigirPin(env, e, b.pin, b._ip);
  await tocarAcceso(env, e);
  registrarEventos(env, ctx, eventosIngreso(e, b.v, pin, 'precargada'));
  log('identificar', { campana: camp.id, pin });
  return { ok: true, k: e.token, nombre: e.nombre };
}

async function rutaBuscar(env, url) {
  const q = txt(url.searchParams.get('q'), 120);
  let campId, preferida = txt(url.searchParams.get('g'), 150);
  const elegidos = new Set();
  if (url.searchParams.get('k')) {
    const e = await encuestadoPorToken(env, url.searchParams.get('k'));
    campId = e.campana_id;
    preferida = preferida || e.gerencia;
    const a = await env.DB.prepare(`SELECT proceso_id FROM revisiones WHERE encuestado_id=? AND estado IN ('vigente','cambio')`).bind(e.id).all();
    a.results.forEach(x => elegidos.add(x.proceso_id));
  } else {
    campId = (await campanaAbierta(env, url.searchParams.get('c'))).id;
  }
  // Mínimo 2 letras y máximo 15 resultados: el buscador ayuda a encontrar, no a descargar el inventario.
  if (normal(q).length < 2) return { ok: true, total: 0, resultados: [], personas: [] };
  const procs = await env.DB.prepare(`SELECT id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, descripcion, fuente, personas
    FROM procesos WHERE campana_id=? AND fuera_alcance=0`).bind(campId).all();
  const r = buscarProcesos(procs.results, q, preferida);
  // Quien escribe su nombre ve todos los procesos donde figura en el inventario anterior y puede elegirlos de una vez.
  const grupos = {};
  r.forEach(x => {
    if (!x.persona) return;
    const g = grupos[normal(x.persona)] = grupos[normal(x.persona)] || { nombre: x.persona, procesos: [] };
    g.procesos.push(x.p);
  });
  const personas = Object.values(grupos).sort((a, b) => b.procesos.length - a.procesos.length).slice(0, 5)
    .map(g => ({ nombre: g.nombre, total: g.procesos.length,
      procesos: g.procesos.slice(0, 60).map(p => Object.assign(publico(p), { elegido: elegidos.has(p.id) })) }));
  return { ok: true, total: r.length, personas,
    resultados: r.slice(0, 15).map(x => Object.assign(publico(x.p), { elegido: elegidos.has(x.p.id), persona: x.persona || '' })) };
}

async function rutaRegistro(env, b, ctx) {
  const camp = await campanaAbierta(env, b.c);
  const nombre = txt(b.nombre, 150);
  const gerencia = txt(b.gerencia, 150), seccion = txt(b.seccion, 150);
  if (nombre.length < 3) throw new HttpError(400, 'Escribe tu nombre y apellido.');
  if (!gerencia || !seccion) throw new HttpError(400, 'Indica tu gerencia y tu sección.');
  // Un nombre, una persona en la sección (RN-06): quien ya se registró entra eligiendo su nombre en la lista, con su PIN.
  const mismos = (await env.DB.prepare('SELECT nombre, gerencia, seccion FROM encuestados WHERE campana_id=?').bind(camp.id).all()).results
    .some(x => normal(x.nombre) === normal(nombre) && mismaArea(x.gerencia, gerencia) && mismaArea(x.seccion, seccion));
  if (mismos) throw new HttpError(409, 'Ya hay alguien registrado con ese nombre en esta sección. Si eres tú, elígelo en la lista e ingresa con tu PIN; si no, agrega tu segundo apellido.');
  if (!pinValido(b.pin)) throw new HttpError(400, 'Crea un PIN de 4 dígitos.', { requierePin: 'crear' });
  await exigirVentanaAbierta(env, camp.id, gerencia, seccion);
  if (b.fija) {   // enlace de sección: la sección debe existir en el mapa
    const areas = await areasDeCampana(env, camp.id), area = areas.find(a => mismaArea(a.gerencia, gerencia));
    if (!area || !area.secciones.some(x => mismaArea(x, seccion))) throw new HttpError(400, 'Esa sección no existe en esta encuesta.');
  }

  const ids = [...new Set(Array.isArray(b.procesos) ? b.procesos.map(x => txt(x, 60)).filter(Boolean) : [])].slice(0, 60);
  const id = uid(), token = tokenNuevo(), t = ahora(), sal = salNueva();
  await env.DB.prepare(`INSERT INTO encuestados (id, campana_id, token, nombre, gerencia, seccion, rol, estado, actualizado, origen, creado, pin_hash, pin_sal, ultimo_acceso)
    VALUES (?,?,?,?,?,?,?,?,?,'abierto',?,?,?,?)`).bind(id, camp.id, token, nombre, gerencia, seccion, txt(b.cargo, 80), ids.length ? 'en_curso' : 'pendiente', t, t, await hashPin(b.pin, sal), sal, t).run();
  const e = { id, campana_id: camp.id };
  const elegidos = ids.length ? await asignarProcesos(env, e, ids, 'encuestado') : [];
  // Procesos donde figura con su nombre en el inventario anterior: quedan en su lista para que confirme su relación.
  const conNombre = await env.DB.prepare(`SELECT id, personas FROM procesos WHERE campana_id=? AND personas<>'' AND fuera_alcance=0`).bind(camp.id).all();
  const yaElegidos = new Set(elegidos.map(p => p.id));
  const suyos = conNombre.results.filter(p => !yaElegidos.has(p.id) && p.personas.split('\n').some(l => mismoNombre(l, nombre))).map(p => p.id).slice(0, 60);
  if (suyos.length) await asignarProcesos(env, e, suyos, 'inventario');
  registrarEventos(env, ctx, eventosIngreso({ id, campana_id: camp.id, gerencia, seccion }, b.v, 'creado', 'registro_abierto'));
  log('registro', { campana: camp.id, procesos: elegidos.length, inventario: suyos.length, dominio: !!camp.dominio });
  return { ok: true, k: token, nombre };
}

// ---------------------------------------------------------------- consola
// Los códigos incorrectos se cuentan por IP (misma tabla y ventana que el panel del cliente, con prefijo 'a:'):
// pasado el límite se bloquea unos minutos, aunque el siguiente intento fuera el correcto.
async function exigirAdmin(req, env) {
  const codigo = (env.ADMIN_CODE || '').trim();
  if (!codigo) throw new HttpError(500, 'Falta configurar ADMIN_CODE en el Worker');
  const ip = 'a:' + (req.headers.get('cf-connecting-ip') || 'sin-ip').slice(0, 60);
  const ventana = Math.floor(Date.now() / 600000), limite = Number(env.LIMITE_INTENTOS) || 15;
  const fila = await env.DB.prepare('SELECT n FROM login_intentos WHERE ip=? AND ventana=?').bind(ip, ventana).first();
  if (fila && fila.n >= limite) throw new HttpError(429, 'Demasiados intentos con un código incorrecto. Espera unos minutos y vuelve a intentar.');
  if (!igualSeguro(req.headers.get('x-admin-code') || '', codigo)) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO login_intentos (ip, ventana, n) VALUES (?,?,1) ON CONFLICT(ip, ventana) DO UPDATE SET n=n+1').bind(ip, ventana),
      env.DB.prepare('DELETE FROM login_intentos WHERE ventana < ?').bind(ventana - 6)
    ]);
    throw new HttpError(401, 'Código de administración incorrecto');
  }
}

async function rutaCampanas(env) {
  const r = await env.DB.prepare(`SELECT c.id, c.nombre, c.cliente, c.creada,
      (SELECT COUNT(*) FROM encuestados e WHERE e.campana_id=c.id) AS encuestados,
      (SELECT COUNT(*) FROM procesos p WHERE p.campana_id=c.id) AS procesos
    FROM campanas c ORDER BY c.creada DESC`).all();
  return { ok: true, campanas: r.results };
}

async function rutaCampanaNueva(env, b) {
  const nombre = txt(b.nombre, 150), cliente = txt(b.cliente, 150);
  if (!nombre || !cliente) throw new HttpError(400, 'Nombre y cliente son obligatorios');
  const id = uid();
  await env.DB.prepare('INSERT INTO campanas (id, nombre, cliente, glosario, creada) VALUES (?,?,?,?,?)')
    .bind(id, nombre, cliente, txt(b.glosario, 800), ahora()).run();
  return { ok: true, id };
}

// Catálogo de aplicaciones de la campaña: reemplaza la lista que cargó el equipo. Se conservan las que la IA detectó o las
// personas agregaron (salvo que ya estén en la lista nueva). Las respuestas ya guardadas no cambian: guardan el nombre.
async function rutaSistemas(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const filas = (Array.isArray(b.sistemas) ? b.sistemas : String(b.sistemas || '').split('\n'))
    .map(x => typeof x === 'string' ? { nombre: x.split('|')[0], tipo: x.split('|')[1] } : x)
    .map(x => ({ nombre: txt(x && x.nombre, 120), tipo: txt(x && x.tipo, 80) })).filter(x => x.nombre).slice(0, 200);
  if (!filas.length) throw new HttpError(400, 'Escribe al menos una aplicación');
  const previos = (await env.DB.prepare('SELECT nombre, tipo FROM sistemas WHERE campana_id=?').bind(camp.id).all()).results;
  const nuevos = new Set(filas.map(x => normal(x.nombre)));
  const st = [env.DB.prepare("DELETE FROM sistemas WHERE campana_id=? AND tipo NOT IN ('detectado','agregado')").bind(camp.id)];
  previos.filter(x => (x.tipo === 'detectado' || x.tipo === 'agregado') && nuevos.has(normal(x.nombre)))
    .forEach(x => st.push(env.DB.prepare('DELETE FROM sistemas WHERE campana_id=? AND nombre=?').bind(camp.id, x.nombre)));
  const vistos = new Set();
  filas.forEach(x => {
    const k = normal(x.nombre);
    if (vistos.has(k)) return;
    vistos.add(k);
    st.push(env.DB.prepare('INSERT INTO sistemas (id, campana_id, nombre, tipo) VALUES (?,?,?,?)').bind(uid(), camp.id, x.nombre, x.tipo));
  });
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  const lista = (await env.DB.prepare('SELECT nombre, tipo FROM sistemas WHERE campana_id=? ORDER BY nombre').bind(camp.id).all()).results;
  log('sistemas', { campana: camp.id, total: lista.length, cargados: vistos.size });
  return { ok: true, total: lista.length, sistemas: lista };
}

async function rutaGlosario(env, b) {
  await env.DB.prepare('UPDATE campanas SET glosario=? WHERE id=?').bind(txt(b.glosario, 800), b.campana_id).run();
  return { ok: true };
}

// Activa, desactiva o renueva el enlace abierto. Renovar invalida el enlace anterior.
async function rutaEnlace(env, b) {
  const camp = await env.DB.prepare('SELECT * FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const codigo = (!camp.codigo_publico || b.regenerar) ? tokenNuevo().slice(0, 12) : camp.codigo_publico;
  const abierta = b.abierta === undefined ? camp.abierta : (b.abierta ? 1 : 0);
  const dominio = b.dominio === undefined ? camp.dominio : txt(b.dominio, 80).toLowerCase().replace(/^@/, '');
  await env.DB.prepare('UPDATE campanas SET codigo_publico=?, abierta=?, dominio=? WHERE id=?').bind(codigo, abierta, dominio, camp.id).run();
  return { ok: true, codigo_publico: codigo, abierta, dominio };
}

async function rutaImportar(env, b, ctx) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  // Solo filas que sean objetos: un null, un número o un texto suelto en la lista se ignoran en vez de provocar un error 500.
  const filas = v => (Array.isArray(v) ? v : []).filter(x => x && typeof x === 'object' && !Array.isArray(x));
  const enc = filas(b.encuestados), pro = filas(b.procesos), sis = filas(b.sistemas);
  const hojaEst = filas(b.estructura);   // hoja «Gerencias»: {area, gerencia, seccion}
  if (enc.length > 500 || pro.length > 3000 || sis.length > 1000 || hojaEst.length > 2000) throw new HttpError(413, 'Demasiadas filas en una sola carga');
  const st = [];
  if (b.modo === 'reemplazar') {
    // Reemplazar solo se permite antes de que haya respuestas: nunca se pierde lo que ya contaron.
    const ya = await env.DB.prepare(`SELECT COUNT(*) AS n FROM respuestas r JOIN encuestados e ON e.id=r.encuestado_id WHERE e.campana_id=?`).bind(camp.id).first();
    if (ya.n > 0) throw new HttpError(409, 'La campaña ya tiene respuestas: usa el modo "agregar" para no perderlas');
    st.push(env.DB.prepare('DELETE FROM asignaciones WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=?)').bind(camp.id));
    st.push(env.DB.prepare('DELETE FROM revisiones WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=?)').bind(camp.id));
    st.push(env.DB.prepare('DELETE FROM encuestados WHERE campana_id=?').bind(camp.id));
    st.push(env.DB.prepare('DELETE FROM estructurado WHERE campana_id=?').bind(camp.id));
    st.push(env.DB.prepare('DELETE FROM precarga WHERE proceso_id IN (SELECT id FROM procesos WHERE campana_id=?)').bind(camp.id));
    st.push(...sentenciasRastroDeProcesos(env, 'SELECT id FROM procesos WHERE campana_id=?', [camp.id]));
    st.push(env.DB.prepare('DELETE FROM procesos WHERE campana_id=?').bind(camp.id));
    st.push(env.DB.prepare('DELETE FROM sistemas WHERE campana_id=?').bind(camp.id));
    st.push(env.DB.prepare('DELETE FROM estructura WHERE campana_id=?').bind(camp.id));
  }
  const agregar = b.modo !== 'reemplazar';
  const t = ahora();
  // Esqueleto (Área > Gerencia > Sección): las filas de personas y procesos se vinculan a él y lo que no esté se agrega y se informa.
  const E = prepararEstructura(agregar ? await leerEstructura(env, camp.id) : [], hojaEst);

  // Áreas de referencia: las del inventario ya cargado (si se agrega) y las de esta carga. Las personas se
  // escriben con la misma gerencia y sección que los procesos: así cada una ve los procesos de su sección.
  const areas = {};
  const registrarArea = (g, s) => {
    if (!normal(g)) return;
    const a = areas[normal(g)] = areas[normal(g)] || { nombre: g, secciones: {} };
    if (normal(s) && !a.secciones[normal(s)]) a.secciones[normal(s)] = s;
  };
  if (agregar) {
    const ya = await env.DB.prepare(`SELECT gerencia, seccion FROM procesos WHERE campana_id=? AND fuente<>'nuevo' GROUP BY gerencia, seccion`).bind(camp.id).all();
    ya.results.forEach(x => registrarArea(x.gerencia, x.seccion));
  }
  pro.forEach(x => registrarArea(txt(x.gerencia, 150), txt(x.seccion, 150)));
  // Si la sección escrita no existe y la gerencia tiene una sola sección, se usa esa (p. ej. "CI" -> "Control Interno").
  const canonica = (g, s) => {
    const a = areas[normal(g)];
    if (!a) return [g, s];
    const secs = Object.keys(a.secciones);
    return [a.nombre, a.secciones[normal(s)] || (secs.length === 1 ? a.secciones[secs[0]] : s)];
  };

  // Personas: una por correo. Si el correo ya existe en la campaña se actualiza su área y rol y conserva su enlace.
  const porCorreo = {};
  if (agregar) {
    const ya = await env.DB.prepare(`SELECT id, lower(correo) AS correo FROM encuestados WHERE campana_id=? AND correo<>''`).bind(camp.id).all();
    ya.results.forEach(x => { porCorreo[x.correo] = x.id; });
  }
  let nE = 0, nEAct = 0, nP = 0, nPAct = 0, nS = 0;
  // Una persona con procesos de varias secciones se escribe en varias filas con el mismo correo (una por sección): la primera es su sección
  // principal y las demás le suman todos los procesos de esa sección. La columna perfil (responsable, supervisor o gerente) da el acceso al panel.
  const plan = {};
  const quePerfil = v => { const p = normal(v); return ['responsable', 'supervisor', 'gerente'].includes(p) ? p : ''; };
  enc.forEach((x, fila) => {
    const nombre = txt(x.nombre, 150), correo = txt(x.correo, 150).toLowerCase();
    const gRaw = txt(x.gerencia, 150), sRaw = txt(x.seccion, 150);
    if (E.activo() && (!nombre || !gRaw)) return;
    const [gerencia, seccion] = E.activo() ? E.vincular(gRaw, sRaw, 'personas', true) : canonica(gRaw, sRaw);
    if (!nombre || !gerencia || !seccion) return;
    const perfil = quePerfil(x.perfil);
    if (correo && plan[correo]) {   // otra fila de la misma persona: una sección más (o el perfil, si la primera fila no lo traía)
      const p = plan[correo];
      const yaEsta = (mismaArea(p.gerencia, gerencia) && mismaArea(p.seccion, seccion)) || p.extras.some(e => mismaArea(e.g, gerencia) && mismaArea(e.s, seccion));
      if (!yaEsta) p.extras.push({ g: gerencia, s: seccion });
      if (!p.perfil && perfil) p.perfil = perfil;
      return;
    }
    let id = correo && porCorreo[correo];   // si el correo ya existe en la campaña se actualiza y conserva su enlace
    if (id) {
      st.push(env.DB.prepare('UPDATE encuestados SET nombre=?, gerencia=?, seccion=?, rol=? WHERE id=?').bind(nombre, gerencia, seccion, txt(x.rol, 60), id));
      nEAct++;
    } else {
      id = uid();
      st.push(env.DB.prepare('INSERT INTO encuestados (id, campana_id, token, nombre, correo, gerencia, seccion, rol, creado) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(id, camp.id, tokenNuevo(), nombre, correo, gerencia, seccion, txt(x.rol, 60), t));
      nE++;
    }
    plan[correo || 'fila:' + fila] = { id, nombre, correo, gerencia, seccion, perfil, extras: [] };
  });

  // Procesos: con upsert (carga de la matriz), una fila con el id de un proceso de la campaña (columna oculta del Excel)
  // o con un código que ya existe se actualiza en vez de duplicarse.
  // La matriz se combina (json_patch): las columnas que trae el archivo se actualizan y las que no trae se conservan.
  // El Excel exportado de la matriz no trae la gerencia: una fila que ya existe (por id o código) conserva su gerencia y sección;
  // solo la fila nueva las necesita. Lo que no se puede cargar se informa en `descartadas` en vez de saltarse en silencio (2026-11-20).
  const porCodigo = {}, porId = {}, porRuta = {}, actual = {};
  const descartadas = [], vistos = new Set(), cambiosDetalle = [];
  let nCampos = 0, nValidadosCambiados = 0;
  // Sin código, un proceso se reconoce por su ruta completa (gerencia, sección, macroproceso, proceso, subproceso).
  const rutaDe = (g, s, m, p, sp) => [g, s, m, p, sp].map(v => normal(v)).join('|');
  if (b.upsert && agregar) {
    const ya = await env.DB.prepare('SELECT id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, validacion, matriz, matriz_ia FROM procesos WHERE campana_id=?').bind(camp.id).all();
    ya.results.forEach(x => {
      porId[x.id] = x.id; actual[x.id] = x;
      if (normal(x.codigo)) porCodigo[normal(x.codigo)] = x.id;
      const r = rutaDe(x.gerencia, x.seccion, x.macroproceso, x.proceso, x.subproceso);
      if (!(r in porRuta)) porRuta[r] = x.id;
    });
  }
  pro.forEach((x, i) => {
    const gRaw = txt(x.gerencia, 150), sRaw = txt(x.seccion, 150);
    const nombre = txt(x.proceso, 200) || txt(x.subproceso, 200);
    const fila = Number(x.fila) || i + 1;
    const id = porId[txt(x.id, 60)] || (normal(x.codigo) && porCodigo[normal(x.codigo)]) ||
      (gRaw && sRaw && porRuta[rutaDe(gRaw, sRaw, txt(x.macroproceso, 200), txt(x.proceso, 200), txt(x.subproceso, 200))]);
    if (!id && !nombre) { descartadas.push({ fila, motivo: 'Sin proceso ni subproceso' }); return; }
    if (!id && (!gRaw || !sRaw)) {
      descartadas.push({ fila, motivo: (nombre || 'Fila') + ': no coincide con ningún proceso de la campaña (ID o código) y no trae gerencia y sección para crearlo' });
      return;
    }
    // Un mismo proceso dos veces en el archivo: solo cuenta la primera fila (la otra se informa).
    if (id && vistos.has(id)) { descartadas.push({ fila, motivo: (nombre || 'Fila') + ': el mismo proceso (ID o código) ya aparece antes en el archivo' }); return; }
    if (id) vistos.add(id);
    const previo = id ? actual[id] : null;
    const sinArea = !!previo && (!gRaw || !sRaw);   // actualización sin gerencia/sección en el archivo: se conservan las del proceso
    const [gerencia, seccion] = sinArea ? [previo.gerencia, previo.seccion] : E.vincular(gRaw, sRaw, 'procesos', false);
    const matriz = limpiarMatriz(x.matriz);
    // El Excel exportado repite la identificación que el proceso tiene en sus columnas (la matriz puede no tenerla): si no la editaron,
    // no cuenta como cambio ni se escribe en la matriz.
    if (previo) ['macroproceso', 'proceso', 'subproceso', 'seccion'].forEach(k => { if (k in matriz && matriz[k] === String(previo[k] || '')) delete matriz[k]; });
    if (E.activo() && !sinArea) { if (matriz.gerencia) matriz.gerencia = gerencia; if (matriz.seccion) matriz.seccion = seccion; }   // la matriz usa los nombres del esqueleto
    const val = VALIDACIONES.includes(x.validacion) ? x.validacion : null;
    // Nombres del inventario anterior (columna PARTICIPANTES): alimentan el buscador por persona.
    const personas = txt(x.personas || matriz.participantes || '', 4000);
    if (id) {
      // Un campo que el archivo cambia deja de ser de la IA: lo escribió el equipo.
      const mPrev = leerMatriz((actual[id] || {}).matriz), iaPrev = leerMatriz((actual[id] || {}).matriz_ia);
      let cambios = 0;
      const campos = [];
      Object.keys(matriz).forEach(k => {
        if (matriz[k] !== String(mPrev[k] || '')) { delete iaPrev[k]; cambios++; campos.push({ campo: k, anterior: String(mPrev[k] || ''), nuevo: matriz[k] }); }
      });
      nCampos += cambios;
      if (cambios) cambiosDetalle.push({ fila, proceso_id: id, nombre: nombre || previo.subproceso || previo.proceso, validado: previo.validacion === 'validado', campos });
      if (cambios && previo.validacion === 'validado') nValidadosCambiados++;   // la validación se mantiene: se avisa a la consola
      st.push(env.DB.prepare(`UPDATE procesos SET gerencia=?, seccion=?, macroproceso=?, proceso=?, subproceso=?,
          descripcion=CASE WHEN ?<>'' THEN ? ELSE descripcion END, personas=CASE WHEN ?<>'' THEN ? ELSE personas END,
          matriz=CASE WHEN ?<>'{}' THEN json_patch(matriz, ?) ELSE matriz END, matriz_ia=?,
          validacion=COALESCE(?, validacion), validado_por=CASE WHEN ?='validado' THEN ? ELSE validado_por END,
          validado_en=CASE WHEN ?='validado' THEN ? ELSE validado_en END, actualizado_en=? WHERE id=?`)
        .bind(gerencia, seccion, txt(x.macroproceso, 200) || previo.macroproceso, txt(x.proceso, 200) || previo.proceso, txt(x.subproceso, 200) || previo.subproceso,
          txt(x.descripcion, 1500), txt(x.descripcion, 1500), personas, personas, JSON.stringify(matriz), JSON.stringify(matriz), JSON.stringify(iaPrev),
          val, val, txt(x.validado_por, 150), val, t, t, id));
      st.push(...sentenciasHistorial(env, { id, campana_id: camp.id }, mPrev, Object.assign({}, mPrev, matriz), ACTOR_CONSOLA, 'importacion'));
      nPAct++;
      return;
    }
    st.push(env.DB.prepare(`INSERT INTO procesos (id, campana_id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, descripcion, fuente, orden,
        matriz, validacion, validado_por, validado_en, personas) VALUES (?,?,?,?,?,?,?,?,?,'inventario',?,?,?,?,?,?)`)
      .bind(uid(), camp.id, txt(x.codigo, 60), gerencia, seccion, txt(x.macroproceso, 200), txt(x.proceso, 200), txt(x.subproceso, 200),
        txt(x.descripcion, 1500), i, JSON.stringify(matriz), val || '', val === 'validado' ? txt(x.validado_por, 150) : '', val === 'validado' ? t : null, personas));
    nP++;
  });

  // Vista previa: calcula qué cambiaría la carga sin escribir nada (la consola la usa para pedir confirmación).
  if (b.dry_run) {
    const existentes = !agregar ? (await env.DB.prepare('SELECT COUNT(*) AS n FROM procesos WHERE campana_id=?').bind(camp.id).first()).n : 0;
    return { ok: true, dry_run: true, reemplaza: !agregar, procesos_existentes: existentes, procesos: nP, procesos_actualizados: nPAct, campos_cambiados: nCampos,
      validados_modificados: nValidadosCambiados, descartadas, cambios: cambiosDetalle.slice(0, 200), cambios_total: cambiosDetalle.length,
      campos_sobrescritos: cambiosDetalle.reduce((t, c) => t + c.campos.filter(x => x.anterior).length, 0) };
  }

  // Sistemas: sin repetir nombres ya cargados.
  const sisYa = new Set();
  if (agregar) (await env.DB.prepare('SELECT nombre FROM sistemas WHERE campana_id=?').bind(camp.id).all()).results.forEach(x => sisYa.add(normal(x.nombre)));
  sis.forEach(x => {
    const nombre = txt(x.nombre, 120);
    if (!nombre || sisYa.has(normal(nombre))) return;
    sisYa.add(normal(nombre));
    st.push(env.DB.prepare('INSERT INTO sistemas (id, campana_id, nombre, tipo) VALUES (?,?,?,?)').bind(uid(), camp.id, nombre, txt(x.tipo, 80)));
    nS++;
  });
  st.push(...E.sentencias(env, camp.id));
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  const estructura = E.activo() ? E.resultado() : null;
  // Secciones adicionales y perfiles: se resuelven ya con los procesos cargados. Las claves de Supervisor y Gerente se devuelven una sola vez.
  const claves = [], avisosPerfil = [];
  let asignados = 0;
  const pendientes = Object.values(plan).filter(p => p.extras.length || p.perfil);
  if (pendientes.length) {
    const campCompleta = await env.DB.prepare('SELECT * FROM campanas WHERE id=?').bind(camp.id).first();
    for (const p of pendientes) {
      try {
        asignados += await asignarSeccionesYProcesos(env, camp.id, p.id, p.extras, []);
        if (p.perfil) {
          const r = await aplicarPerfil(env, campCompleta, p, p.perfil, { secciones: p.extras.length ? p.extras : undefined, ctx, motivo: 'importacion' });
          if (r.clave) claves.push({ encuestado_id: p.id, nombre: p.nombre, correo: p.correo, perfil: p.perfil, clave: r.clave });
        }
      } catch (e) { avisosPerfil.push(p.nombre + ': ' + (e instanceof HttpError ? e.message : 'no se pudo dar el perfil')); }
    }
  }
  log('importar', { campana: camp.id, modo: b.modo, upsert: !!b.upsert, nE, nEAct, nP, nPAct, nCampos, descartadas: descartadas.length, nS, asignados, claves: claves.length, estructura: estructura ? estructura.total : 0, sin_vincular: estructura ? estructura.sin_vincular.length : 0 });
  return { ok: true, encuestados: nE, encuestados_actualizados: nEAct, procesos: nP, procesos_actualizados: nPAct, campos_cambiados: nCampos, validados_modificados: nValidadosCambiados, descartadas, sistemas: nS, estructura, asignados, claves, avisos_perfil: avisosPerfil };
}

async function rutaCampana(env, url) {
  const id = url.searchParams.get('id');
  const camp = await env.DB.prepare('SELECT * FROM campanas WHERE id=?').bind(id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const q = s => env.DB.prepare(s).bind(id).all().then(r => r.results);
  const [encuestados, procesos, revisiones, respuestas, asignaciones, sistemas, estructurado, precarga, ventanas] = await Promise.all([
    q("SELECT id, token, nombre, correo, gerencia, seccion, rol, estado, actualizado, origen, creado, ultimo_acceso, pin_hash<>'' AS tiene_pin, pin_bloqueo<>'' AS bloqueado FROM encuestados WHERE campana_id=? ORDER BY gerencia, seccion, nombre"),
    q('SELECT * FROM procesos WHERE campana_id=? ORDER BY gerencia, seccion, orden, macroproceso, proceso, subproceso'),
    q('SELECT r.* FROM revisiones r JOIN encuestados e ON e.id=r.encuestado_id WHERE e.campana_id=?'),
    q('SELECT r.* FROM respuestas r JOIN encuestados e ON e.id=r.encuestado_id WHERE e.campana_id=?'),
    q('SELECT a.* FROM asignaciones a JOIN encuestados e ON e.id=a.encuestado_id WHERE e.campana_id=?'),
    q('SELECT nombre, tipo FROM sistemas WHERE campana_id=? ORDER BY nombre'),
    q('SELECT proceso_id, datos, modelo, generado FROM estructurado WHERE campana_id=?'),
    q('SELECT pc.proceso_id, pc.bloque, pc.punto, pc.texto, pc.archivos, pc.actualizado FROM precarga pc JOIN procesos p ON p.id=pc.proceso_id WHERE p.campana_id=?'),
    q('SELECT gerencia, seccion, abre, cierra, mensaje FROM ventanas WHERE campana_id=?')
  ]);
  estructurado.forEach(x => { x.datos = JSON.parse(x.datos); });
  precarga.forEach(x => { x.archivos = JSON.parse(x.archivos || '[]'); });
  respuestas.forEach(x => { x.sistemas = JSON.parse(x.sistemas || '[]'); x.checklist = leerMatriz(x.checklist); x.datos = leerMatriz(x.datos); });
  procesos.forEach(x => { x.matriz = leerMatriz(x.matriz); x.matriz_ia = leerMatriz(x.matriz_ia); });
  const borr = await borradoresDeCampana(env, id);
  const validados = await puntosValidados(env, id);   // campos que una persona validó desde la encuesta: la consola los cuenta como cubiertos (cobertura.js)
  const sups = (await env.DB.prepare("SELECT id, encuestado_id, perfil, activo FROM supervisores WHERE campana_id=? AND encuestado_id<>''").bind(id).all()).results;
  encuestados.forEach(e => { const sp = sups.find(x => x.encuestado_id === e.id && x.activo); e.perfil = sp ? sp.perfil : 'responsable'; e.sup_id = sp ? sp.id : ''; });
  return { ok: true, campana: camp, encuestados, procesos, revisiones, respuestas, asignaciones, sistemas, estructurado, precarga, validados, precarga_borrador: borr.precarga_borrador, extracciones: borr.extracciones, punto_campo: PUNTO_CAMPO, ventanas, estructura: await leerEstructura(env, id), supervisores: await listaSupervisores(env, id), bloques: BLOQUES, estandares_base: ESTANDARES_BASE };
}

// Alta o edición de un proceso desde el mapa de la consola.
async function rutaProcesoAdmin(env, b) {
  const f = {
    codigo: txt(b.codigo, 60), gerencia: txt(b.gerencia, 150), seccion: txt(b.seccion, 150),
    macroproceso: txt(b.macroproceso, 200), proceso: txt(b.proceso, 200), subproceso: txt(b.subproceso, 200), descripcion: txt(b.descripcion, 1500)
  };
  if (!f.gerencia || !f.seccion) throw new HttpError(400, 'Gerencia y sección son obligatorias');
  if (!f.proceso && !f.subproceso) throw new HttpError(400, 'Indica el proceso o el subproceso');
  if (b.id) {
    const p = await env.DB.prepare('SELECT * FROM procesos WHERE id=? AND campana_id=?').bind(txt(b.id, 60), txt(b.campana_id, 60)).first();
    if (!p) throw new HttpError(404, 'Proceso no encontrado');
    // Si cambia la ubicación o el nombre, la fila de la matriz se mantiene al día y queda «actualizado» (salvo que esté validada).
    const mx = leerMatriz(p.matriz);
    ['gerencia', 'seccion', 'macroproceso', 'proceso', 'subproceso'].forEach(k => { if (f[k] !== String(p[k] || '') && (k in mx || k !== 'gerencia')) mx[k] = f[k]; });
    const cambio = ['gerencia', 'seccion', 'macroproceso', 'proceso', 'subproceso'].some(k => f[k] !== String(p[k] || ''));
    const validacion = cambio && p.validacion !== 'validado' ? 'actualizado' : p.validacion;
    await env.DB.prepare(`UPDATE procesos SET codigo=?, gerencia=?, seccion=?, macroproceso=?, proceso=?, subproceso=?, descripcion=?, matriz=?, validacion=?, actualizado_en=CASE WHEN ? THEN ? ELSE actualizado_en END WHERE id=?`)
      .bind(f.codigo, f.gerencia, f.seccion, f.macroproceso, f.proceso, f.subproceso, f.descripcion, JSON.stringify(mx), validacion, cambio ? 1 : 0, ahora(), p.id).run();
    if (cambio) {
      const hist = sentenciasHistorial(env, p, leerMatriz(p.matriz), mx, ACTOR_CONSOLA, 'consola');
      if (hist.length) await env.DB.batch(hist);
      await asegurarEstructura(env, p.campana_id, f.gerencia, f.seccion);
    }
    return { ok: true, id: p.id };
  }
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const id = uid();
  await env.DB.prepare(`INSERT INTO procesos (id, campana_id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, descripcion, fuente, orden)
    VALUES (?,?,?,?,?,?,?,?,?,'consultor',5000)`)
    .bind(id, camp.id, f.codigo, f.gerencia, f.seccion, f.macroproceso, f.proceso, f.subproceso, f.descripcion).run();
  await asegurarEstructura(env, camp.id, f.gerencia, f.seccion);
  return { ok: true, id };
}

// Constructor del mapa: mueve procesos a otra gerencia / sección (y, si se indica, a otro macroproceso).
// Las respuestas y asignaciones cuelgan del id del proceso, así que se conservan. Se actualizan los mismos campos de la matriz
// y la fila queda como «actualizado» si no estaba validada. `movimientos` ([{id, gerencia, seccion, macroproceso, validacion,
// actualizado_en}]) restaura un estado anterior: es lo que usa «Deshacer». Las personas ven los procesos por su sección,
// así que la encuesta se actualiza sola.
async function rutaProcesoMover(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const restaura = Array.isArray(b.movimientos);
  let movs;
  if (restaura) movs = b.movimientos;
  else {
    const ids = [...new Set((Array.isArray(b.proceso_ids) ? b.proceso_ids : []).map(x => txt(x, 60)).filter(Boolean))];
    movs = ids.map(id => ({ id, gerencia: b.gerencia, seccion: b.seccion, macroproceso: b.macroproceso, proceso: b.proceso }));
  }
  if (!movs.length) throw new HttpError(400, 'No hay procesos para mover');
  if (movs.length > 300) throw new HttpError(400, 'Máximo 300 procesos por movimiento');
  const t = ahora(), st = [], procesos = [];
  for (const m of movs) {
    const g = txt(m.gerencia, 150), sec = txt(m.seccion, 150);
    if (!g || !sec) throw new HttpError(400, 'Gerencia y sección son obligatorias');
    const p = await env.DB.prepare('SELECT * FROM procesos WHERE id=? AND campana_id=?').bind(txt(m.id, 60), camp.id).first();
    if (!p) throw new HttpError(404, 'Proceso no encontrado');
    const mac = m.macroproceso === undefined || m.macroproceso === null ? p.macroproceso : txt(m.macroproceso, 200);
    const mx = leerMatriz(p.matriz);
    mx.gerencia = g; mx.seccion = sec;
    if (mac !== p.macroproceso) mx.macroproceso = mac;
    const pro = m.proceso === undefined || m.proceso === null ? p.proceso : txt(m.proceso, 200);
    if (pro !== p.proceso) mx.proceso = pro;
    // Una fila que era un proceso (sin subproceso) y pasa a colgar de otro proceso conserva su nombre como subproceso.
    // Al deshacer, el movimiento trae el subproceso que tenía.
    let sub = p.subproceso;
    if (restaura && m.subproceso !== undefined) sub = txt(m.subproceso, 200);
    else if (!restaura && pro !== p.proceso && !p.subproceso && p.proceso) sub = p.proceso;
    if (sub !== p.subproceso) mx.subproceso = sub;
    const validacion = restaura ? txt(m.validacion, 20) : (p.validacion === 'validado' ? 'validado' : 'actualizado');
    const actualizado = restaura && m.actualizado_en !== undefined ? (m.actualizado_en ? txt(m.actualizado_en, 40) : null) : t;
    st.push(env.DB.prepare('UPDATE procesos SET gerencia=?, seccion=?, macroproceso=?, proceso=?, subproceso=?, matriz=?, validacion=?, actualizado_en=? WHERE id=?')
      .bind(g, sec, mac, pro, sub, JSON.stringify(mx), validacion, actualizado, p.id));
    st.push(...sentenciasHistorial(env, p, leerMatriz(p.matriz), mx, ACTOR_CONSOLA, 'consola'));
    procesos.push({ id: p.id, gerencia: g, seccion: sec, macroproceso: mac, proceso: pro, subproceso: sub, matriz: mx, validacion, actualizado_en: actualizado });
  }
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  for (const p of procesos) await asegurarEstructura(env, camp.id, p.gerencia, p.seccion);
  log('mover', { campana: camp.id, procesos: procesos.length, restaura });
  return { ok: true, procesos };
}

// Renombrar un macroproceso o un proceso en todas sus filas de una sección (el nivel Proceso del mapa y de la matriz no es una
// fila propia: es el texto que comparten sus subprocesos). Actualiza también el campo de la matriz y deja la fila como
// «actualizado» si no estaba validada.
async function rutaProcesoRenombrar(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const nivel = b.nivel === 'macroproceso' ? 'macroproceso' : b.nivel === 'proceso' ? 'proceso' : '';
  if (!nivel) throw new HttpError(400, 'Nivel inválido');
  const nuevoNombre = txt(b.nuevo, 200);
  if (!nuevoNombre) throw new HttpError(400, 'Escribe el nuevo nombre');
  const g = txt(b.gerencia, 150), sec = txt(b.seccion, 150);
  let sql = 'SELECT * FROM procesos WHERE campana_id=? AND gerencia=? AND seccion=? AND macroproceso=?';
  const par = [camp.id, g, sec, txt(b.macroproceso, 200)];
  if (nivel === 'proceso') { sql += ' AND proceso=?'; par.push(txt(b.proceso, 200)); }
  const filas = (await env.DB.prepare(sql).bind(...par).all()).results;
  if (!filas.length) throw new HttpError(404, 'No hay filas con ese nombre');
  if (filas.length > 400) throw new HttpError(400, 'Demasiadas filas para un solo cambio');
  const t = ahora(), st = [], procesos = [];
  for (const p of filas) {
    const mx = leerMatriz(p.matriz);
    mx[nivel] = nuevoNombre;
    const validacion = p.validacion === 'validado' ? 'validado' : 'actualizado';
    st.push(env.DB.prepare(`UPDATE procesos SET ${nivel}=?, matriz=?, validacion=?, actualizado_en=? WHERE id=?`)
      .bind(nuevoNombre, JSON.stringify(mx), validacion, t, p.id));
    st.push(...sentenciasHistorial(env, p, leerMatriz(p.matriz), mx, ACTOR_CONSOLA, 'consola'));
    procesos.push({ id: p.id, [nivel]: nuevoNombre, matriz: mx, validacion, actualizado_en: t });
  }
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  log('renombrar', { campana: camp.id, nivel, filas: procesos.length });
  return { ok: true, procesos };
}

// Marca o quita «fuera de alcance» a procesos (p. ej. la compra de bienes y servicios, que se levanta aparte): dejan de verse
// en la encuesta y de estructurarse con IA. No se borra nada: se pueden reincorporar.
async function rutaFueraAlcance(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const ids = [...new Set((Array.isArray(b.proceso_ids) ? b.proceso_ids : []).map(x => txt(x, 60)).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'No hay procesos');
  if (ids.length > 400) throw new HttpError(400, 'Máximo 400 procesos por cambio');
  const valor = b.valor ? 1 : 0, st = ids.map(id => env.DB.prepare('UPDATE procesos SET fuera_alcance=? WHERE id=? AND campana_id=?').bind(valor, id, camp.id));
  await env.DB.batch(st);
  log('fuera_alcance', { campana: camp.id, valor, procesos: ids.length });
  return { ok: true, procesos: ids.map(id => ({ id, fuera_alcance: valor })) };
}

// Seguimiento de entrevistas: marca procesos como pendiente / agendada / realizada, con fecha y entrevistado.
// Sin fecha, agendar o realizar usa hoy (hora de Lima). Pendiente borra fecha y entrevistado. No toca la validación.
async function rutaEntrevista(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const estado = String(b.estado || '');
  if (!['', 'agendada', 'realizada'].includes(estado)) throw new HttpError(400, 'Estado inválido');
  const ids = [...new Set((Array.isArray(b.proceso_ids) ? b.proceso_ids : []).map(x => txt(x, 60)).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'No hay procesos');
  if (ids.length > 400) throw new HttpError(400, 'Máximo 400 procesos por cambio');
  let fecha = null;
  if (estado) {
    fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha || '')) ? String(b.fecha) : new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  }
  const quien = b.entrevistado === undefined ? undefined : txt(b.entrevistado, 200);
  const st = [], procesos = [];
  for (const id of ids) {
    const p = await env.DB.prepare('SELECT id, entrevistado FROM procesos WHERE id=? AND campana_id=?').bind(id, camp.id).first();
    if (!p) throw new HttpError(404, 'Proceso no encontrado');
    const entrevistado = !estado ? '' : (quien === undefined ? p.entrevistado : quien);
    st.push(env.DB.prepare('UPDATE procesos SET entrevista=?, entrevista_fecha=?, entrevistado=? WHERE id=?').bind(estado, fecha, entrevistado, id));
    procesos.push({ id, entrevista: estado, entrevista_fecha: fecha, entrevistado });
  }
  await env.DB.batch(st);
  log('entrevista', { campana: camp.id, estado, procesos: procesos.length });
  return { ok: true, procesos };
}

// Constructor del mapa: gerencias y secciones guardadas en el esqueleto de la campaña (antes solo vivían en el navegador).
async function rutaEstructuraCrear(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  return { ok: true, estructura: await crearEstructura(env, camp.id, b.gerencia, b.seccion) };
}
async function rutaEstructuraEliminar(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  return { ok: true, estructura: await eliminarEstructura(env, camp.id, b.gerencia, b.seccion) };
}

// Borrar un proceso del mapa: solo si nadie lo respondió (lo respondido se discute en la validación).
const sentenciasBorrarProceso = (env, id) => [
  env.DB.prepare('DELETE FROM asignaciones WHERE proceso_id=?').bind(id),
  env.DB.prepare('DELETE FROM revisiones WHERE proceso_id=?').bind(id),
  env.DB.prepare('DELETE FROM respuestas WHERE proceso_id=?').bind(id),
  env.DB.prepare('DELETE FROM estructurado WHERE proceso_id=?').bind(id),
  env.DB.prepare('DELETE FROM precarga WHERE proceso_id=?').bind(id),
  ...sentenciasRastroDeProcesos(env, 'SELECT ?', [id]),
  env.DB.prepare('DELETE FROM procesos WHERE id=?').bind(id)
];
const consultaConRespuestas = `SELECT COUNT(*) AS n FROM respuestas WHERE proceso_id=? AND (trim(texto)<>'' OR sistemas<>'[]')`;

// Trabajo ya hecho que un borrado destruiría aunque nadie haya respondido la encuesta: validación del equipo, información previa
// de documentos (precarga) y contenido de la matriz (inventario 2021 u otros campos). Los campos de identificación no cuentan.
const MATRIZ_IDENTIFICA = ['division', 'gerencia', 'seccion', 'niv0', 'macroproceso', 'niv1', 'proceso', 'niv2', 'subproceso', 'participantes'];
async function contenidoProceso(env, p) {
  const out = [];
  if (p.validacion === 'validado') out.push('validado');
  const pre = await env.DB.prepare("SELECT COUNT(*) AS n FROM precarga WHERE proceso_id=? AND trim(texto)<>''").bind(p.id).first();
  if (pre.n) out.push('precarga');
  let m = {}; try { m = JSON.parse(p.matriz || '{}') || {}; } catch (e) { m = {}; }
  if (Object.keys(limpiarMatriz(m)).some(k => !MATRIZ_IDENTIFICA.includes(k))) out.push('matriz');
  return out;
}
const MOTIVOS_BORRADO = { validado: 'está validado', precarga: 'tiene información previa de documentos (precarga)', matriz: 'tiene contenido en la matriz' };
const textoMotivos = (n, m) => ` (${n} ${n === 1 ? 'subproceso' : 'subprocesos'}${m.length ? ': ' + m.map(k => MOTIVOS_BORRADO[k]).join(', ') : ''})`;


// Borrado forzado: quien lo pide escribe el nombre exacto para confirmar y queda un registro con la copia de lo que se pierde.
function exigirNombre(b, esperado) {
  if (normal(txt(b.confirmar_nombre, 200)) !== normal(esperado) || !normal(esperado))
    throw new HttpError(400, 'Escribe el nombre «' + esperado + '» tal cual para confirmar el borrado.');
}
async function sentenciasRegistroForzado(env, campId, filas, contenidos, alcance, nombre) {
  const t = ahora(), st = [];
  for (let i = 0; i < filas.length; i++) {
    if (!contenidos[i].length) continue;
    const p = filas[i];
    const pre = (await env.DB.prepare("SELECT punto, texto, archivos FROM precarga WHERE proceso_id=? AND trim(texto)<>''").bind(p.id).all()).results
      .map(x => ({ punto: x.punto, texto: x.texto, archivos: x.archivos }));
    st.push(env.DB.prepare(`INSERT INTO borrados_forzados (id, campana_id, proceso_id, gerencia, seccion, macroproceso, proceso, subproceso, alcance, motivos,
        nombre_confirmado, validacion, matriz, precarga, actor_nombre, creado) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(uid(), campId, p.id, p.gerencia || '', p.seccion || '', p.macroproceso || '', p.proceso || '', p.subproceso || '', alcance, contenidos[i].join(','),
        txt(nombre, 200), p.validacion || '', p.matriz || '{}', JSON.stringify(pre), ACTOR_CONSOLA.nombre, t));
  }
  return st;
}
// GET /a/campana/borrados?id=  -> borrados forzados de la campaña, los más recientes primero
async function rutaBorradosForzados(env, url) {
  const id = url.searchParams.get('id') || '';
  const r = await env.DB.prepare('SELECT * FROM borrados_forzados WHERE campana_id=? ORDER BY creado DESC LIMIT 200').bind(id).all();
  return { ok: true, borrados: r.results.map(x => Object.assign(x, { motivos: x.motivos ? x.motivos.split(',') : [] })) };
}

async function rutaProcesoBorrar(env, b) {
  // campana_id es opcional por compatibilidad; si llega, el proceso debe ser de esa campaña.
  const p = await env.DB.prepare("SELECT * FROM procesos WHERE id=? AND (?='' OR campana_id=?)").bind(b.proceso_id, txt(b.campana_id, 60), txt(b.campana_id, 60)).first();
  if (!p) throw new HttpError(404, 'Proceso no encontrado');
  const n = await env.DB.prepare(consultaConRespuestas).bind(p.id).first();
  if (n.n) throw new HttpError(409, 'Este proceso ya tiene respuestas y no se puede borrar. Edítalo o resuélvelo en la reunión de validación.');
  const cont = await contenidoProceso(env, p);
  let registro = [];
  if (cont.length) {
    if (!b.forzar) throw new HttpError(409, 'Este proceso ' + cont.map(k => MOTIVOS_BORRADO[k]).join(' y ') + ': no se puede borrar sin perder ese trabajo. Muévelo, márcalo fuera de alcance o bórralo de todos modos escribiendo su nombre.');
    const nombre = p.subproceso || p.proceso || p.macroproceso;
    exigirNombre(b, nombre);
    registro = await sentenciasRegistroForzado(env, p.campana_id, [p], [cont], 'proceso', b.confirmar_nombre);
    log('borrado_forzado', { campana: p.campana_id, procesos: 1, motivos: cont.join(',') });
  }
  await env.DB.batch([...registro, ...sentenciasBorrarProceso(env, p.id)]);
  return { ok: true };
}

// Borrar un macroproceso (con todos sus procesos y subprocesos) o un proceso de una sección. Son texto compartido por las filas,
// así que borrarlos es borrar sus filas: se rechaza entero si alguna ya tiene respuestas.
async function rutaProcesoBorrarGrupo(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const g = txt(b.gerencia, 150), sec = txt(b.seccion, 150), mac = txt(b.macroproceso, 200);
  const conProceso = b.proceso !== undefined && b.proceso !== null;
  const pro = conProceso ? txt(b.proceso, 200) : '';
  const filas = (await env.DB.prepare('SELECT * FROM procesos WHERE campana_id=? AND gerencia=? AND seccion=?').bind(camp.id, g, sec).all()).results
    .filter(p => String(p.macroproceso || '') === mac && (!conProceso || String(p.proceso || '') === pro));
  if (!filas.length) throw new HttpError(404, 'No hay procesos en ese grupo');
  if (filas.length > 400) throw new HttpError(400, 'Demasiados procesos para borrarlos juntos');
  for (const p of filas) {
    if ((await env.DB.prepare(consultaConRespuestas).bind(p.id).first()).n)
      throw new HttpError(409, 'Hay procesos con respuestas en este grupo: no se borra nada. Muévelos o resuélvelos en la reunión de validación.');
  }
  const contenidos = [];
  for (const p of filas) contenidos.push(await contenidoProceso(env, p));
  const conTrabajo = contenidos.filter(c => c.length);
  let registro = [];
  if (conTrabajo.length) {
    const motivos = [...new Set(conTrabajo.flat())];
    if (!b.forzar) throw new HttpError(409, 'Hay trabajo hecho en este grupo' + textoMotivos(conTrabajo.length, motivos) + ': no se borra nada. Muévelos a otro grupo, márcalos fuera de alcance o bórralos de todos modos escribiendo el nombre.');
    exigirNombre(b, conProceso ? pro : mac);
    registro = await sentenciasRegistroForzado(env, camp.id, filas, contenidos, 'grupo', b.confirmar_nombre);
    log('borrado_forzado', { campana: camp.id, procesos: conTrabajo.length, motivos: motivos.join(',') });
  }
  const st = [...registro, ...filas.flatMap(p => sentenciasBorrarProceso(env, p.id))];
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  log('borrar_grupo', { campana: camp.id, procesos: filas.length });
  return { ok: true, borrados: filas.map(p => p.id) };
}

// Fila de la matriz de un proceso: guarda los campos editados y el check de validación.
// Un campo enviado vacío se borra. Editar una fila sin tocar el check la deja como "actualizado".
async function rutaMatriz(env, b) {
  const p = await env.DB.prepare('SELECT * FROM procesos WHERE id=?').bind(b.proceso_id).first();
  if (!p) throw new HttpError(404, 'Proceso no encontrado');
  const m = leerMatriz(p.matriz), ia = leerMatriz(p.matriz_ia), antes = Object.assign({}, m);
  const edita = b.matriz && typeof b.matriz === 'object';
  if (edita) {
    MATRIZ_CLAVES.forEach(k => {
      if (!Object.prototype.hasOwnProperty.call(b.matriz, k)) return;
      const v = String(b.matriz[k] == null ? '' : b.matriz[k]).trim().slice(0, 4000);
      if (v !== String(m[k] || '')) delete ia[k];   // lo que cambia el equipo deja de ser de la IA
      if (v) m[k] = v; else delete m[k];
    });
  }
  let validacion = p.validacion || '', validadoPor = p.validado_por || '', validadoEn = p.validado_en || null;
  if (b.validacion !== undefined) {
    if (!VALIDACIONES.includes(b.validacion)) throw new HttpError(400, 'Estado de validación inválido');
    validacion = b.validacion;
    if (validacion === 'validado') { validadoPor = txt(b.validado_por, 150) || validadoPor; validadoEn = ahora(); }
    else { validadoPor = ''; validadoEn = null; }
  } else if (edita && !validacion) {
    validacion = 'actualizado';
  }
  // La encuesta y el mapa usan la misma identificación que la matriz.
  const f = {
    codigo: txt(m.niv2 || p.codigo, 60), gerencia: txt(m.gerencia || p.gerencia, 150), seccion: txt(m.seccion || p.seccion, 150),
    macroproceso: txt(m.macroproceso || p.macroproceso, 200), proceso: txt(m.proceso || p.proceso, 200), subproceso: txt(m.subproceso || p.subproceso, 200)
  };
  const t = ahora();
  await env.DB.batch([
    env.DB.prepare(`UPDATE procesos SET matriz=?, matriz_ia=?, validacion=?, validado_por=?, validado_en=?, actualizado_en=?,
      codigo=?, gerencia=?, seccion=?, macroproceso=?, proceso=?, subproceso=? WHERE id=?`)
      .bind(JSON.stringify(m), JSON.stringify(ia), validacion, validadoPor, validadoEn, t, f.codigo, f.gerencia, f.seccion, f.macroproceso, f.proceso, f.subproceso, p.id),
    ...sentenciasHistorial(env, p, antes, conBorrados(antes, m), ACTOR_CONSOLA, 'consola')
  ]);
  log('matriz', { campana: p.campana_id, proceso: p.id, validacion, campos: edita ? Object.keys(b.matriz).length : 0 });
  return { ok: true, proceso: Object.assign({}, p, f, { matriz: m, matriz_ia: ia, validacion, validado_por: validadoPor, validado_en: validadoEn, actualizado_en: t }) };
}

// Validación en bloque (p. ej. la gerencia da conformidad a todo su inventario en la reunión de cierre).
async function rutaValidacion(env, b) {
  const ids = Array.isArray(b.proceso_ids) ? b.proceso_ids.map(x => txt(x, 60)).filter(Boolean).slice(0, 1000) : [];
  if (!ids.length) throw new HttpError(400, 'No se indicaron procesos');
  if (!VALIDACIONES.includes(b.validacion)) throw new HttpError(400, 'Estado de validación inválido');
  const t = ahora(), v = b.validacion, por = v === 'validado' ? txt(b.validado_por, 150) : '';
  const st = ids.map(id => env.DB.prepare('UPDATE procesos SET validacion=?, validado_por=?, validado_en=?, actualizado_en=? WHERE id=? AND campana_id=?')
    .bind(v, por, v === 'validado' ? t : null, t, id, b.campana_id));
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  log('validacion', { campana: b.campana_id, validacion: v, procesos: ids.length });
  return { ok: true, procesos: ids.length, validado_en: v === 'validado' ? t : null, validado_por: por };
}

// Borrar contactos (encuestados) de una campaña: uno o varios (hasta 30 por llamada, por el límite de
// parámetros de D1). Quien ya respondió solo se borra con forzar=true y sus respuestas se borran con él.
// Los procesos que agregó se borran si nadie más los usa; si otra persona los usa, se conservan sin autor.
const MAX_BORRAR = 30;
// Cierra todas las sesiones y enlaces personales de una campaña: cada persona recibe un acceso nuevo que solo se entrega tras
// verificar su PIN, de modo que un enlace ?k= enviado antes (por correo, chat…) deja de servir. Nadie pierde su avance.
async function rutaRenovarAccesos(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(txt(b.campana_id, 60)).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM encuestados WHERE campana_id=?').bind(camp.id).first()).n;
  await env.DB.prepare('UPDATE encuestados SET token = lower(hex(randomblob(10))) WHERE campana_id=?').bind(camp.id).run();
  await registrarAccion(env, camp.id, { rol: 'admin', nombre: 'Equipo MBC' }, 'accesos_renovados', { personas: n });
  log('accesos_renovados', { campana: camp.id, personas: n });
  return { ok: true, personas: n };
}

// Con accion='desbloquear' se levanta el bloqueo por intentos y la persona conserva su PIN. Sin ella se restablece el PIN
// (lo creará de nuevo en su próximo ingreso) y, con revocar_enlace, cambia su enlace de sesión: el anterior deja de funcionar
// y se entrega el nuevo. Solo el equipo consultor.
async function rutaEncuestadoPin(env, b) {
  const e = await env.DB.prepare('SELECT id, campana_id, nombre FROM encuestados WHERE id=?').bind(txt(b.encuestado_id, 60)).first();
  if (!e) throw new HttpError(404, 'Persona no encontrada');
  if (b.accion === 'desbloquear') {
    await env.DB.prepare("UPDATE encuestados SET pin_fallos=0, pin_bloqueo='' WHERE id=?").bind(e.id).run();
    await registrarAccion(env, e.campana_id, { rol: 'admin', nombre: 'Equipo MBC' }, 'pin_desbloqueado', { persona: e.nombre, encuestado_id: e.id });
    log('pin_desbloqueado', { campana: e.campana_id });
    return { ok: true };
  }
  const token = b.revocar_enlace ? tokenNuevo() : null;
  await env.DB.prepare(`UPDATE encuestados SET pin_hash='', pin_sal='', pin_fallos=0, pin_bloqueo=''${token ? ', token=?' : ''} WHERE id=?`)
    .bind(...(token ? [token, e.id] : [e.id])).run();
  await registrarAccion(env, e.campana_id, { rol: 'admin', nombre: 'Equipo MBC' }, token ? 'enlace_revocado' : 'pin_restablecido', { persona: e.nombre, encuestado_id: e.id });
  log('pin_restablecido', { campana: e.campana_id, enlace: !!token });
  return Object.assign({ ok: true }, token ? { k: token } : {});
}

async function rutaEncuestadoBorrar(env, b) {
  const ids = [...new Set((Array.isArray(b.encuestado_ids) ? b.encuestado_ids : [b.encuestado_id]).map(x => txt(x, 60)).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'No se indicaron personas');
  if (ids.length > MAX_BORRAR) throw new HttpError(413, 'Borra como máximo ' + MAX_BORRAR + ' personas por vez');
  const ph = ids.map(() => '?').join(',');
  const enc = (await env.DB.prepare(`SELECT id, campana_id FROM encuestados WHERE id IN (${ph})`).bind(...ids).all()).results;
  if (!enc.length) throw new HttpError(404, 'Persona no encontrada');
  const conResp = (await env.DB.prepare(`SELECT COUNT(DISTINCT encuestado_id) AS n FROM respuestas
      WHERE encuestado_id IN (${ph}) AND (trim(texto)<>'' OR sistemas<>'[]')`).bind(...ids).first()).n;
  if (conResp && !b.forzar) {
    throw new HttpError(409, conResp === 1 ? 'Esta persona ya respondió: confirma que también quieres borrar sus respuestas.'
      : conResp + ' de estas personas ya respondieron: confirma que también quieres borrar sus respuestas.');
  }
  const st = [];
  const propios = (await env.DB.prepare(`SELECT id FROM procesos WHERE creado_por IN (${ph})`).bind(...ids).all()).results;
  for (const p of propios) {
    const otros = await env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM asignaciones WHERE proceso_id=? AND encuestado_id NOT IN (${ph})) +
        (SELECT COUNT(*) FROM revisiones WHERE proceso_id=? AND encuestado_id NOT IN (${ph})) +
        (SELECT COUNT(*) FROM respuestas WHERE proceso_id=? AND encuestado_id NOT IN (${ph})) AS n`)
      .bind(p.id, ...ids, p.id, ...ids, p.id, ...ids).first();
    if (otros.n) {
      st.push(env.DB.prepare('UPDATE procesos SET creado_por=NULL WHERE id=?').bind(p.id));
    } else {
      st.push(env.DB.prepare('DELETE FROM estructurado WHERE proceso_id=?').bind(p.id));
      st.push(env.DB.prepare('DELETE FROM precarga WHERE proceso_id=?').bind(p.id));
      st.push(...sentenciasRastroDeProcesos(env, 'SELECT ?', [p.id]));
      st.push(env.DB.prepare('DELETE FROM procesos WHERE id=?').bind(p.id));
    }
  }
  st.push(env.DB.prepare(`DELETE FROM asignaciones WHERE encuestado_id IN (${ph})`).bind(...ids));
  st.push(env.DB.prepare(`DELETE FROM revisiones WHERE encuestado_id IN (${ph})`).bind(...ids));
  st.push(env.DB.prepare(`DELETE FROM respuestas WHERE encuestado_id IN (${ph})`).bind(...ids));
  st.push(env.DB.prepare(`DELETE FROM encuestados WHERE id IN (${ph})`).bind(...ids));
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  log('encuestados_borrados', { campana: enc[0].campana_id, personas: enc.length, con_respuestas: conResp, forzado: !!b.forzar });
  return { ok: true, borrados: enc.length, con_respuestas: conResp };
}

// Borrar las respuestas de una persona en uno o varios procesos, sin borrar a la persona ni sus otras respuestas.
// Se borran sus bloques y su marca de relación con el proceso: el proceso sigue en su lista (vuelve a «por marcar»)
// y puede volver a responderlo con su mismo enlace. El análisis de la IA de esos procesos se borra porque incluía
// lo que esta persona dijo; se regenera desde la consola con lo que queda.
async function rutaRespuestaBorrar(env, b) {
  const e = await env.DB.prepare('SELECT id, campana_id, estado FROM encuestados WHERE id=?').bind(txt(b.encuestado_id, 60)).first();
  if (!e) throw new HttpError(404, 'Persona no encontrada');
  const ids = [...new Set((Array.isArray(b.proceso_ids) ? b.proceso_ids : [b.proceso_id]).map(x => txt(x, 60)).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, 'No se indicaron procesos');
  if (ids.length > MAX_BORRAR) throw new HttpError(413, 'Borra como máximo ' + MAX_BORRAR + ' procesos por vez');
  const ph = ids.map(() => '?').join(',');
  const procs = (await env.DB.prepare(`SELECT id FROM procesos WHERE campana_id=? AND id IN (${ph})`).bind(e.campana_id, ...ids).all()).results.map(p => p.id);
  if (!procs.length) throw new HttpError(404, 'Proceso no encontrado');
  const pp = procs.map(() => '?').join(',');
  const res = await env.DB.batch([
    env.DB.prepare(`DELETE FROM respuestas WHERE encuestado_id=? AND proceso_id IN (${pp})`).bind(e.id, ...procs),
    env.DB.prepare(`DELETE FROM revisiones WHERE encuestado_id=? AND proceso_id IN (${pp})`).bind(e.id, ...procs),
    env.DB.prepare(`DELETE FROM estructurado WHERE proceso_id IN (${pp})`).bind(...procs)
  ]);
  // Si ya no le queda nada respondido, vuelve a «sin empezar»; si le queda algo y había terminado, pasa a «en curso».
  const queda = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM respuestas WHERE encuestado_id=?) + (SELECT COUNT(*) FROM revisiones WHERE encuestado_id=?) AS n`).bind(e.id, e.id).first();
  const estado = queda.n ? (e.estado === 'enviado' ? 'en_curso' : e.estado) : 'pendiente';
  if (estado !== e.estado) await env.DB.prepare('UPDATE encuestados SET estado=? WHERE id=?').bind(estado, e.id).run();
  const bloques = (res[0].meta && res[0].meta.changes) || 0, analisis = (res[2].meta && res[2].meta.changes) || 0;
  log('respuestas_borradas', { campana: e.campana_id, procesos: procs.length, bloques, analisis_ia: analisis });
  return { ok: true, procesos: procs.length, bloques, analisis_ia: analisis, estado };
}

async function rutaBorrarCampana(env, b) {
  const camp = await env.DB.prepare('SELECT * FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  if (b.confirmar !== camp.nombre) throw new HttpError(400, 'Para borrar, escribe el nombre exacto de la campaña');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM respuestas WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=?)').bind(camp.id),
    env.DB.prepare('DELETE FROM revisiones WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=?)').bind(camp.id),
    env.DB.prepare('DELETE FROM asignaciones WHERE encuestado_id IN (SELECT id FROM encuestados WHERE campana_id=?)').bind(camp.id),
    env.DB.prepare('DELETE FROM estructurado WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM precarga WHERE proceso_id IN (SELECT id FROM procesos WHERE campana_id=?)').bind(camp.id),
    ...sentenciasRastroDeProcesos(env, 'SELECT id FROM procesos WHERE campana_id=?', [camp.id]),
    ...sentenciasRastroDeCampana(env, camp.id),
    env.DB.prepare('DELETE FROM procesos WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM sistemas WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM ventanas WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM delegaciones WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM acciones WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM eventos WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM avance_diario WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM supervisores WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM estructura WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM flujo_pasos WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM aprobaciones WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM encuestados WHERE campana_id=?').bind(camp.id),
    env.DB.prepare('DELETE FROM campanas WHERE id=?').bind(camp.id)
  ]);
  // Los archivos de los documentos cargados (R2) se van con la campaña: la consola promete borrarla de forma definitiva.
  const archivos = await borrarArchivosDeCampana(env, camp.id).catch(() => -1);
  log('campana_borrada', { campana: camp.id, archivos });
  return { ok: true };
}

// ---------------------------------------------------------------- estructuración con Claude
// Campos de la matriz que la IA llena a partir de las respuestas (los de identificación vienen del catálogo).
// Son los que definió TDP (2026-10-06), con las mismas claves que la matriz de la consola, más las aprobaciones externas.
const CAMPOS = [
  ['objetivo', 'Objetivo del subproceso. Si la persona dijo que ayuda a mitigar algún riesgo (por ejemplo, de cumplimiento normativo), agrégalo al final como «Riesgo que mitiga: …»'],
  ['alcance', 'Actividades principales (alcance): de qué otro proceso viene y qué genera después (si lo dijeron), qué lo inicia, los pasos principales en secuencia (3 a 8, numerados) con, en cada uno, qué se hace, cuándo y cada cuánto, cómo, dónde se registra y si es manual o por sistema (cuál), y dónde termina'],
  ['aprobadores', 'Aprobadores del proceso (niveles, por ejemplo: jefe, gerente, comité ejecutivo) y cómo se formaliza cada aprobación (SAP, correo, reunión, ambos); incluye si depende de aprobaciones de otras áreas'],
  ['terceros', 'Terceros involucrados (proveedores, concesionarios, clientes, funcionarios públicos, otros), en qué actividades participa cada uno y de qué forma'],
  ['documentacion', 'Documentación o registros del subproceso: procedimientos, instructivos, flujos, formatos, reportes, informes finales, comprobantes de pago'],
  ['datos_personales', 'Si trata datos personales: "Sí" o "No"'],
  ['detalle_dp', 'Tipo/detalle de datos personales: de quiénes (clientes, proveedores, trabajadores, dealers, funcionarios públicos u otros) y qué datos (identificación, contacto, financieros, sensibles u otros)'],
  ['finalidad_dp', 'Objetivo o para qué usan esos datos personales (con las palabras de la persona)'],
  ['tecnologia', 'ERP, aplicativos y plataformas digitales de TDP o de terceros, con su nombre exacto (incluye portales, Excel y plataformas de otras empresas como Toyota Brasil, Kinto o el portal de SUNAT)'],
  ['frecuencia', 'Frecuencia de ejecución: se obtiene de las actividades (y volumen aproximado si lo dijeron)'],
  ['estandar_tdp', 'Estándar corporativo oficial de TDP: política, procedimiento o estándar interno formalizado que aplica (cuál). No cuenta un diagrama hecho por un proveedor sin estandarización'],
  ['estandar_tmc', 'Estándar global de Toyota Motor Corporation (TMC) o de Mitsui & Company (casa matriz) que aplica (cuál). No confundir con Mitsui Automotriz (MASA), que es un concesionario'],
  ['otros_estandares', 'Otros estándares nacionales o internacionales (NTP, ISO u otros)'],
  ['kpis', 'Indicadores o KPIs existentes'],
  ['normativa', 'Normativa legal peruana que regula el proceso, solo si el área la mencionó'],
  ['iac_gestiona', 'Información altamente confidencial (IAC): "No" si el proceso no la gestiona; si la gestiona, "Sí: " y cuál es. Usa solo lo marcado en la pregunta de información altamente confidencial; si no respondió, deja el estado vacío'],
  ['iac_ubicacion', 'Dónde se almacena la IAC: los lugares marcados en esa pregunta, separados por comas; "No aplica" si dijo que no la gestiona; vacío si no respondió'],
  ['carga', 'Carga: "Sí" si es uno de los 3 procesos que más carga o esfuerzo generan al área, "No" si no; si lo dijeron, agrega la actividad que más tiempo o esfuerzo toma (formato «Sí: actividad»)']
];

// Los campos van como LISTA de ítems con un solo esquema: un objeto con 20 o más propiedades
// anidadas supera el tamaño de gramática que admite la API ("compiled grammar is too large").
// normalizarSalida() la convierte después en {campo: {valor, estado, evidencia}}.
const SALIDA_SCHEMA = {
  type: 'object',
  properties: {
    campos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          campo: { type: 'string', enum: CAMPOS.map(([k]) => k) },
          valor: { type: 'string' },
          estado: { type: 'string', enum: ['dicho', 'inferido', 'vacio'] },
          evidencia: { type: 'string' }
        },
        required: ['campo', 'valor', 'estado', 'evidencia'],
        additionalProperties: false
      }
    },
    vigencia: { type: 'string', enum: ['vigente', 'cambio', 'no_existe', 'contradictorio', 'sin_revision'] },
    contradicciones: { type: 'array', items: { type: 'string' } },
    preguntas_validacion: { type: 'array', items: { type: 'string' } },
    resumen: { type: 'string' }
  },
  required: ['campos', 'vigencia', 'contradicciones', 'preguntas_validacion', 'resumen'],
  additionalProperties: false
};

// Glosario de estándares base; cada campaña lo puede editar en la consola (campanas.estandares). Vacío = este.
const ESTANDARES_BASE = 'TPS (Toyota Production System); Toyota Way; Jidoka; JIT (Just in Time); Kaizen; TMC Global Standards; ISO 9001; ISO 14001; ISO 27001; ISO 45001; NTP; Ley 29733 (protección de datos personales)';
const estandaresDe = camp => String((camp && camp.estandares) || '').trim() || ESTANDARES_BASE;
// Reglas para clasificar los estándares que menciona la persona: las usan la revisión del bloque 3, la estructuración y la prueba.
const REGLAS_ESTANDARES = `Clasificación de estándares:
- TDP (corporativo): solo estándares OFICIALES internos de la empresa del cliente: políticas, procedimientos, instructivos o manuales formalizados, incluidos los códigos con prefijo MO-, SO-, GO- o GE- (por ejemplo «el procedimiento SO-GCM-P-010»), el código de ética y el reglamento interno. No cuenta un diagrama de flujo hecho por un proveedor o por el área que nunca pasó por un proceso de estandarización.
- TMC (global): lo que viene de las casas matrices: de Toyota Motor Corporation (Toyota Way, TPS, Jidoka, JIT, Kaizen, TMC Global Standards, políticas o lineamientos globales) y de Mitsui & Company. OJO: «Mitsui Automotriz» o «MASA» es un concesionario peruano, no una casa matriz: no es un estándar. Si dicen solo «Mitsui» sin aclarar, no lo clasifiques.
- Otros: normas técnicas y de certificación externas: NTP, ISO (9001, 14001, 27001, 45001…), OHSAS, COSO, PCI y similares. Las leyes y reglamentos peruanos no van aquí: van en normativa.
- Si el nombre dicho coincide con un término del GLOSARIO DE ESTÁNDARES de la campaña, escríbelo como figura en el glosario; corrige los errores de transcripción («toyota uay» es Toyota Way, «iso nueve mil uno» es ISO 9001, «te pe es» es TPS). Si no está en el glosario, escríbelo como lo dijo, con su código o número si lo dio.
- Solo cuenta lo que la persona nombra o cita con claridad: «seguimos estándares de calidad» sin decir cuáles no sirve. Exige la cita: en la evidencia pon sus palabras.
- Cada estándar va en una sola categoría; varios en la misma categoría se separan con «; ».`;

const SISTEMA_PROMPT = `Eres un consultor senior de procesos que arma el inventario corporativo de procesos de un cliente.
Recibes la ficha de un proceso (tal como estaba en el inventario anterior, o como la agregó un colaborador o el equipo consultor) y las respuestas que dieron por voz o por escrito una o más personas que participan en él: el líder o un usuario de soporte de la sección dueña, o personas de otras áreas que intervienen. Las respuestas son transcripciones: pueden tener muletillas, errores de reconocimiento de voz y desorden.

Tu trabajo es llenar una fila del inventario. Para cada campo:
- estado "dicho": el dato aparece explícito en las respuestas. En "evidencia" pon una cita breve (máx. 20 palabras) de la respuesta que lo sustenta.
- estado "inferido": no se dijo, pero se deduce con razonable seguridad del contexto o del catálogo de sistemas. En "evidencia" explica en una frase de dónde lo deduces. Estos campos se validarán en la reunión.
- estado "vacio": no hay información suficiente. "valor" y "evidencia" quedan como cadena vacía. No inventes.

Reglas:
- Escribe en español neutro, conciso y profesional, listo para un entregable al cliente.
- Nunca incluyas nombres de personas ni datos personales concretos (DNI, teléfonos, nombres de clientes): usa cargos y categorías.
- Para sistemas, usa el nombre exacto del catálogo cuando coincida; si mencionan una herramienta que no está en el catálogo, inclúyela igual y dilo en la evidencia.
- "objetivo": si la persona dijo que el proceso ayuda a mitigar un riesgo, agrégalo al final como «Riesgo que mitiga: …»; si no lo dijo, no lo menciones. "alcance": cada actividad con su frecuencia, si es manual o por sistema (y en cuál) y, si lo contaron, qué se hace, cuándo, cómo y dónde se registra; si dijeron de qué otro proceso viene o qué genera después, inclúyelo.
- "carga": "Sí" solo si dijo que es uno de los procesos que más carga o esfuerzo le generan (con la actividad que más esfuerzo toma, si la dijo); si dijo que no, "No".
- "aprobadores": los niveles por los que pasa la aprobación del proceso (jefe, gerente, comité…) y cómo se formaliza cada una (SAP, correo, reunión…); si depende de aprobaciones de otras áreas, dilo ahí.
- Los campos que se deducen de las actividades (por ejemplo la frecuencia) se completan desde ellas; no los trates como una pregunta aparte.
- Si la persona dijo que algo no existe en su proceso (no hay terceros, no manejan datos personales, no hay indicadores), escribe "No aplica" con estado "dicho".
- Si hay una ficha del inventario anterior, compárala con lo que contaron: lo que cambió va en "contradicciones".
- Hay DOS fuentes y debes usar ambas: (1) la información previa de DOCUMENTOS que cargó el equipo consultor y (2) las respuestas de las ENCUESTAS. En la evidencia di de cuál sale cada dato (el documento por su nombre; la encuesta por el cargo o rol de la persona).
- Si las dos fuentes dicen lo mismo, no lo repitas. Si una amplía a la otra, combínalas sin perder ningún dato. Si difieren (cifras, frecuencias, sistemas, una afirma y la otra niega), no elijas una en silencio: conserva ambas versiones en el valor (indicando de dónde viene cada una), regístralo en "contradicciones" como «encuesta vs. documento» y agrega una pregunta en "preguntas_validacion".
- Si no hay respuestas de encuestas, trabaja solo con los documentos: lo que dicen explícitamente es "dicho" (cita el documento); lo que no cubren queda "vacio", sin inferir.
- Estándares ("estandar_tdp", "estandar_tmc", "otros_estandares") y "normativa": ${REGLAS_ESTANDARES}
- "vigencia": resume lo que dijeron sobre si el proceso sigue vigente. Quien marcó "existe, pero no participa" confirma que existe. Usa "contradictorio" si difieren y "sin_revision" si nadie lo marcó.
- "contradicciones": diferencias entre lo que dijeron las distintas personas, o entre la ficha anterior y lo que contaron ahora.
- "preguntas_validacion": 3 a 6 preguntas concretas para cerrar en la reunión los campos inferidos, vacíos o contradictorios. Nada genérico.
- "resumen": 2 o 3 frases que describan el proceso tal como opera hoy.`;

const VIGENCIA_TEXTO = {
  vigente: 'participa y el proceso sigue igual', cambio: 'participa, pero el proceso cambió',
  no_participo: 'el proceso existe, pero no participa', no_existe: 'el proceso ya no se hace'
};
const ORIGEN_TEXTO = { nuevo: 'agregado por un colaborador en la encuesta', consultor: 'agregado por el equipo consultor' };

export function textoParaClaude(camp, p, encuestados, revisiones, respuestas, sistemas, precarga) {
  const PREG = { q1: 'Objetivo, inicio y fin', q2: 'Actividades y participantes', q3: 'Sistemas y manualidad',
    q4: 'Terceros', q5: 'Datos personales', q6: 'Indicadores, normas y frecuencia' };
  BLOQUES.forEach((b, i) => { PREG[b.id] = 'Bloque ' + (i + 1) + ' · ' + b.t; });
  const lineas = [];
  lineas.push(`CLIENTE: ${camp.cliente}`);
  lineas.push(`PROCESO (ficha de partida):`);
  lineas.push(`- Código: ${p.codigo || '(sin código)'}`);
  lineas.push(`- Gerencia / sección dueña: ${p.gerencia} / ${p.seccion}`);
  lineas.push(`- Macroproceso: ${p.macroproceso || '-'} | Proceso: ${p.proceso || '-'} | Subproceso: ${p.subproceso || '-'}`);
  lineas.push(`- Origen: ${ORIGEN_TEXTO[p.fuente] || 'inventario anterior'}`);
  const m = leerMatriz(p.matriz);
  const previos = [['Objetivo', m.objetivo], ['Alcance', m.alcance], ['Tecnología', m.tecnologia], ['Terceros', m.terceros],
    ['Datos personales', [m.datos_personales, m.detalle_dp].filter(Boolean).join(': ')], ['Normativa', m.normativa],
    ['Documentación', m.documentacion], ['Estándar corporativo TDP', m.estandar_tdp]].filter(x => x[1]);
  if (previos.length) {
    lineas.push('- Ficha del inventario anterior:');
    previos.forEach(([k, v]) => lineas.push(`  · ${k}: ${String(v).replace(/\s+/g, ' ')}`));
  } else if (p.descripcion) {
    lineas.push(`- Descripción previa: ${p.descripcion}`);
  }
  lineas.push('');
  lineas.push(`CATÁLOGO DE SISTEMAS DEL CLIENTE: ${sistemas.map(s => s.nombre + (s.tipo ? ' (' + s.tipo + ')' : '')).join('; ') || '(no cargado)'}`);
  lineas.push(`GLOSARIO DE ESTÁNDARES DE LA CAMPAÑA: ${estandaresDe(camp)}`);
  lineas.push('');
  if (precarga && precarga.length) {
    lineas.push('=== FUENTE 1 · INFORMACIÓN PREVIA DE DOCUMENTOS DEL PROCESO (cargada y aprobada por el equipo consultor; cuenta como "dicho" y en la evidencia cita el documento) ===');
    precarga.forEach(x => {
      let docs = [];
      try { docs = JSON.parse(x.archivos || '[]'); } catch (e) { /* sin nombres de documento */ }
      lineas.push(`[${PUNTO_TXT[x.punto] || x.punto}] ${String(x.texto).replace(/\s+/g, ' ')}${docs.length ? ' (Fuente: ' + docs.join(', ') + ')' : ''}`);
    });
    lineas.push('');
  }
  if (!respuestas.some(r => (r.texto || '').trim()) && precarga && precarga.length) {
    lineas.push('=== FUENTE 2 · ENCUESTAS: todavía nadie respondió; trabaja solo con la información previa de documentos ===', '');
  } else if (encuestados.length) {
    lineas.push('=== FUENTE 2 · RESPUESTAS DE LAS ENCUESTAS (una sección por colaborador) ===', '');
  }
  encuestados.forEach(e => {
    const rev = revisiones.find(r => r.encuestado_id === e.id);
    const resp = respuestas.filter(r => r.encuestado_id === e.id);
    if (!rev && !resp.length) return;
    const area = e.gerencia + ' / ' + e.seccion + (e.gerencia === p.gerencia && e.seccion === p.seccion ? ' (sección dueña)' : ' (otra área)');
    lineas.push(`=== COLABORADOR (cargo o rol: ${e.rol || 'no indicado'} · área: ${area}) ===`);
    if (rev) lineas.push(`Vigencia marcada: ${VIGENCIA_TEXTO[rev.estado] || rev.estado}${rev.comentario ? ' — comentario: ' + rev.comentario : ''}`);
    resp.sort((a, b) => ordenBloque(a.pregunta) - ordenBloque(b.pregunta) || a.pregunta.localeCompare(b.pregunta)).forEach(r => {
      if (esEstructurada(r.pregunta)) { lineas.push(`[${PREG[r.pregunta]}] ${resumenTexto(leerMatriz(r.datos)) || '(sin responder)'}`); return; }
      const sis = JSON.parse(r.sistemas || '[]');
      const ck = leerMatriz(r.checklist);
      const nap = Object.keys(PUNTO_TXT).filter(k => ck[k] && ck[k].estado === 'no_aplica').map(k => PUNTO_TXT[k]);
      lineas.push(`[${PREG[r.pregunta] || r.pregunta}] ${r.texto || '(sin texto)'}${sis.length ? ' | Sistemas marcados: ' + sis.join(', ') : ''}` +
        (nap.length ? ' | Indicó que no aplica: ' + nap.join('; ') : ''));
    });
    lineas.push('');
  });
  lineas.push('Campos a llenar (devuelve un ítem por cada uno, en este orden, sin omitir ninguno):');
  CAMPOS.forEach(([k, d]) => lineas.push(`- ${k}: ${d}`));
  return lineas.join('\n');
}

// Lista de campos -> {campo: {valor, estado, evidencia}}; un campo omitido queda como vacío.
function normalizarSalida(s) {
  const campos = {};
  (s.campos || []).forEach(c => { if (c && c.campo) campos[c.campo] = { valor: c.valor || '', estado: c.estado || 'vacio', evidencia: c.evidencia || '' }; });
  CAMPOS.forEach(([k]) => { if (!campos[k]) campos[k] = { valor: '', estado: 'vacio', evidencia: '' }; });
  return Object.assign({}, s, { campos });
}

// Cada llamada a la IA: gasto a Pulse y una línea en Workers Logs con tokens y tiempo (para comparar modelos).
function registrarIA(ctx, tarea, msg, cfg, t0) {
  const u = msg.usage || {};
  const uso = { tarea, modelo: msg.model || cfg.modelo, esfuerzo: cfg.esfuerzo, entrada: u.input_tokens || 0, salida: u.output_tokens || 0, ms: Date.now() - t0 };
  log('ia', uso);
  ctx.waitUntil(registrarGasto(u, uso.modelo));
  return uso;
}

async function registrarGasto(uso, modelo) {
  if (!uso) return;
  try {
    await fetch(PULSE_INGEST, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'voz-relevamiento', provider: 'anthropic', model: modelo,
        inputTokens: uso.input_tokens || 0, outputTokens: uso.output_tokens || 0 })
    });
  } catch (e) { /* el registro de gasto nunca debe afectar al usuario */ }
}

// Cliente de Anthropic. Con ANTHROPIC_API_KEY propia llama directo; si no, pasa por el
// intermediario de ProcessIQ (service binding PROCESSIQ), que guarda la clave central:
// así este Worker nunca necesita conocerla.
function clienteClaude(env) {
  const clave = (env.ANTHROPIC_API_KEY || '').trim();
  if (clave) return new Anthropic({ apiKey: clave });
  const interno = (env.INTERNAL_CODE || '').trim();
  if (!env.PROCESSIQ || !interno) throw new HttpError(500, 'La IA no está configurada en el Worker');
  return new Anthropic({
    apiKey: 'via-processiq',   // el intermediario pone la clave real
    baseURL: 'https://processiq-api',
    defaultHeaders: { 'x-internal-code': interno },
    fetch: (url, init) => env.PROCESSIQ.fetch(new Request(url, init))
  });
}

async function rutaEstructurar(env, b, ctx) { return estructurarProceso(env, b.proceso_id, ctx, 'consola'); }

// La IA lee todo lo que contaron del proceso (voz transcrita, texto y lo que leyó de las imágenes), arma el análisis
// y completa la matriz. La usa la consola ("Estructurar con IA") y la tarea programada.
async function estructurarProceso(env, procesoId, ctx, origen) {
  const p = await env.DB.prepare('SELECT * FROM procesos WHERE id=?').bind(procesoId).first();
  if (!p) throw new HttpError(404, 'Proceso no encontrado');
  if (p.fuera_alcance) throw new HttpError(409, 'Este proceso está fuera de alcance: no se estructura');
  const camp = await env.DB.prepare('SELECT * FROM campanas WHERE id=?').bind(p.campana_id).first();
  const [enc, revs, resps, sis, pre] = await Promise.all([
    // Todas las personas que revisaron o respondieron este proceso, sean o no de la sección dueña.
    env.DB.prepare(`SELECT id, rol, gerencia, seccion FROM encuestados WHERE id IN
      (SELECT encuestado_id FROM revisiones WHERE proceso_id=? UNION SELECT encuestado_id FROM respuestas WHERE proceso_id=?)`).bind(p.id, p.id).all(),
    env.DB.prepare('SELECT * FROM revisiones WHERE proceso_id=?').bind(p.id).all(),
    env.DB.prepare('SELECT * FROM respuestas WHERE proceso_id=?').bind(p.id).all(),
    env.DB.prepare('SELECT nombre, tipo FROM sistemas WHERE campana_id=?').bind(p.campana_id).all(),
    env.DB.prepare('SELECT punto, texto, archivos FROM precarga WHERE proceso_id=? ORDER BY bloque, punto').bind(p.id).all()
  ]);
  if (!resps.results.some(r => (r.texto || '').trim()) && !pre.results.some(x => (x.texto || '').trim())) throw new HttpError(409, 'Este proceso todavía no tiene respuestas ni documentos');

  const client = clienteClaude(env), cfg = iaDe(env, 'estructurar'), t0 = Date.now();
  let msg;
  try {
    msg = await client.beta.messages.stream({
      model: cfg.modelo,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: cfg.esfuerzo, format: { type: 'json_schema', schema: SALIDA_SCHEMA } },
      system: SISTEMA_PROMPT,
      messages: [{ role: 'user', content: textoParaClaude(camp, p, enc.results, revs.results, resps.results, sis.results, pre.results) }]
    }).finalMessage();
  } catch (err) {
    console.error('claude', err && err.message);
    if (err instanceof Anthropic.RateLimitError) throw new HttpError(429, 'Límite de uso de la IA alcanzado: espera un minuto y reintenta');
    if (err instanceof Anthropic.APIError) throw new HttpError(502, 'La IA devolvió un error (' + (err.status || 'sin código') + '): ' + err.message);
    throw new HttpError(502, 'No se pudo contactar a la IA');
  }
  const uso = registrarIA(ctx, 'estructurar', msg, cfg, t0);
  if (msg.stop_reason === 'refusal') throw new HttpError(422, 'La IA no pudo procesar este proceso. Revisa las respuestas manualmente.');
  if (msg.stop_reason === 'max_tokens') throw new HttpError(502, 'La respuesta de la IA quedó incompleta. Reintenta.');
  const bloque = msg.content.find(c => c.type === 'text');
  let datos;
  try { datos = normalizarSalida(JSON.parse(bloque ? bloque.text : '')); } catch (e) { throw new HttpError(502, 'La IA devolvió un formato inesperado. Reintenta.'); }
  // Las dos columnas de información altamente confidencial salen de lo que las personas MARCARON, no de la redacción de la IA.
  const iac = camposMatriz(resps.results.filter(r => esEstructurada(r.pregunta)).map(r => leerMatriz(r.datos)));
  Object.keys(iac).forEach(k => {
    datos.campos[k] = iac[k] ? { valor: iac[k], estado: 'dicho', evidencia: 'Respuesta de la pregunta de información altamente confidencial' } : { valor: '', estado: 'vacio', evidencia: '' };
  });
  const generado = ahora();
  await env.DB.prepare(`INSERT INTO estructurado (proceso_id, campana_id, datos, modelo, generado) VALUES (?,?,?,?,?)
    ON CONFLICT(proceso_id) DO UPDATE SET datos=excluded.datos, modelo=excluded.modelo, generado=excluded.generado`)
    .bind(p.id, p.campana_id, JSON.stringify(datos), msg.model || cfg.modelo, generado).run();
  const c = await completarMatriz(env, p, datos);
  log('estructurado', { campana: p.campana_id, proceso: p.id, origen, completados: c.n });
  return { ok: true, proceso_id: p.id, datos, modelo: msg.model || cfg.modelo, generado, completados: c.n, uso,
    proceso: { id: p.id, matriz: c.matriz, matriz_ia: c.matriz_ia } };
}

// ---------------------------------------------------------------- la IA completa la matriz
// Con lo que estructuró la IA se completa la fila: se llenan los campos vacíos y se actualizan los que la IA misma
// llenó antes (procesos.matriz_ia los registra). Solo se escribe lo que la persona DIJO (estado "dicho"): lo que la IA
// deduce queda como sugerencia en la ficha. Nunca se pisa un dato del inventario anterior ni uno que escribió el
// equipo, y una fila validada no se toca.
const APROB_CAMPOS = ['aprob_area', 'aprob_responsable', 'aprob_momento'];
export async function completarMatriz(env, p, datos) {
  const m = leerMatriz(p.matriz), ia = leerMatriz(p.matriz_ia), antes = Object.assign({}, m);
  if (p.validacion === 'validado') return { n: 0, matriz: m, matriz_ia: ia };
  const c = (datos && datos.campos) || {}, t = ahora();
  const libre = k => !String(m[k] || '').trim() || !!ia[k];   // vacío, o lo llenó la IA y nadie lo editó
  const valor = k => { const x = c[k]; return x && x.estado !== 'vacio' ? String(x.valor || '').trim().slice(0, 4000) : ''; };
  const dicho = k => c[k] && c[k].estado === 'dicho' && !!valor(k);
  let n = 0, partesCambiadas = false;   // partesCambiadas: cambió el aporte guardado de un campo aunque su texto visible sea el mismo
  const poner = (k, v, estado) => { if (m[k] === v) return; m[k] = v; ia[k] = { estado, en: t }; n++; };
  CAMPOS.forEach(([k]) => {
    if (APROB_CAMPOS.includes(k) || !MATRIZ_CLAVES.includes(k)) return;
    if (!(dicho(k) && libre(k))) return;
    // La IA actualiza SU parte; lo que aprobó el equipo desde documentos (precarga) se conserva y se muestra junto a ella.
    const partes = partesDe(m[k], ia[k]), v = valor(k), junto = componer(partes.pre, v).slice(0, 4000);
    if (m[k] === junto) { if (ia[k] && ia[k].ia !== v) { ia[k] = Object.assign({}, ia[k], { pre: partes.pre, ia: v }); partesCambiadas = true; } return; }
    m[k] = junto; ia[k] = { estado: 'dicho', en: t, pre: partes.pre, ia: v }; n++;
  });
  // Aprobaciones: las tres columnas van juntas, una línea por aprobación y en el mismo orden («—» si falta un dato).
  // Se escriben cuando la persona dijo de dónde depende; cada columna guarda si fue dicha o deducida.
  if (dicho('aprob_area') && APROB_CAMPOS.every(libre)) {
    const cols = APROB_CAMPOS.map(k => valor(k).split('\n').map(x => x.trim()));
    const filas = Math.max(...cols.map(x => (x.some(Boolean) ? x.length : 0)));
    if (filas) APROB_CAMPOS.forEach((k, i) => poner(k, Array.from({ length: filas }, (_, j) => cols[i][j] || '—').join('\n'),
      valor(k) ? c[k].estado : 'inferido'));
  }
  if (n) await env.DB.batch([
    env.DB.prepare('UPDATE procesos SET matriz=?, matriz_ia=?, actualizado_en=? WHERE id=?').bind(JSON.stringify(m), JSON.stringify(ia), t, p.id),
    ...sentenciasHistorial(env, p, antes, m, ACTOR_IA, 'ia')
  ]);
  else if (partesCambiadas) await env.DB.prepare('UPDATE procesos SET matriz_ia=? WHERE id=?').bind(JSON.stringify(ia), p.id).run();
  return { n, matriz: m, matriz_ia: ia };
}

// Tarea programada (cada 15 minutos): la IA estructura los procesos con respuestas nuevas y completa la matriz.
// Espera 10 minutos sin cambios (la persona puede seguir respondiendo) y hace como máximo 6 por pasada (~1 min cada
// uno, dentro de los 15 minutos que Cloudflare da a una tarea programada). Un proceso que falla no se reintenta hasta
// que llegue una respuesta nueva. Solo en campañas con ia_auto = 1 y nunca en filas validadas.
const AUTO_ESPERA_MIN = 10, AUTO_MAX = 6;
export async function completarPendientes(env, ctx) {
  const hasta = new Date(Date.now() - AUTO_ESPERA_MIN * 60000).toISOString();
  // «Última novedad» = lo más reciente entre las respuestas con texto y la información previa de documentos (precarga aprobada).
  const pend = (await env.DB.prepare(`SELECT * FROM (
      SELECT p.id,
        MAX(COALESCE((SELECT MAX(r.actualizado) FROM respuestas r WHERE r.proceso_id = p.id AND trim(r.texto) <> ''), ''),
            COALESCE((SELECT MAX(pc.actualizado) FROM precarga pc WHERE pc.proceso_id = p.id AND trim(pc.texto) <> ''), '')) AS ultima,
        (SELECT e.generado FROM estructurado e WHERE e.proceso_id = p.id) AS generado,
        json_extract(p.matriz_ia, '$._fallo') AS fallo
      FROM procesos p
      JOIN campanas c ON c.id = p.campana_id AND c.ia_auto = 1
      WHERE p.validacion <> 'validado' AND p.fuera_alcance = 0)
      WHERE ultima <> '' AND ultima <= ? AND (generado IS NULL OR ultima > generado) AND (fallo IS NULL OR ultima > fallo)
      ORDER BY ultima LIMIT ?`).bind(hasta, AUTO_MAX).all()).results;
  let ok = 0;
  for (const x of pend) {
    try { await estructurarProceso(env, x.id, ctx, 'automatico'); ok++; }
    catch (err) {
      log('auto_error', { proceso: x.id, error: String((err && err.message) || err).slice(0, 200) });
      await env.DB.prepare(`UPDATE procesos SET matriz_ia=json_set(matriz_ia, '$._fallo', ?) WHERE id=?`).bind(ahora(), x.id).run();
    }
  }
  if (pend.length) log('auto', { pendientes: pend.length, estructurados: ok });
}

async function rutaEstandares(env, b) {
  const r = await env.DB.prepare('UPDATE campanas SET estandares=? WHERE id=?').bind(txt(b.estandares, 1500), b.campana_id).run();
  if (!r.meta || !r.meta.changes) throw new HttpError(404, 'Campaña no encontrada');
  return { ok: true };
}

// Prueba de la clasificación de estándares: recibe una frase y devuelve lo que la IA pondría en cada categoría. Usa las mismas
// reglas y el mismo glosario que la revisión y la estructuración; la corre worker/test/estandares.mjs --real.
const ESTANDARES_SCHEMA = {
  type: 'object',
  properties: { tdp: { type: 'array', items: { type: 'string' } }, tmc: { type: 'array', items: { type: 'string' } },
    otros: { type: 'array', items: { type: 'string' } }, normativa: { type: 'array', items: { type: 'string' } } },
  required: ['tdp', 'tmc', 'otros', 'normativa'],
  additionalProperties: false
};
async function rutaEstandaresProbar(env, b, ctx) {
  const camp = await env.DB.prepare('SELECT estandares FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const frase = txt(b.frase, 1500);
  if (!frase) throw new HttpError(400, 'Falta la frase');
  const cfg = iaDe(env, 'revision'), t0 = Date.now();
  const msg = await clienteClaude(env).beta.messages.stream({
    model: cfg.modelo,
    max_tokens: 2000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: cfg.esfuerzo, format: { type: 'json_schema', schema: ESTANDARES_SCHEMA } },
    system: `Lees lo que una persona contó sobre cómo funciona un proceso de trabajo (transcripción de voz) y extraes los estándares y normas que nombra.
${REGLAS_ESTANDARES}
Devuelve cuatro listas: "tdp", "tmc", "otros" y "normativa" (leyes y reglamentos peruanos que nombra). Lista vacía si no nombra ninguno de esa categoría.`,
    messages: [{ role: 'user', content: 'GLOSARIO DE ESTÁNDARES DE LA CAMPAÑA: ' + estandaresDe(camp) + '\n\nRESPUESTA:\n' + frase }]
  }).finalMessage();
  registrarIA(ctx, 'revision', msg, cfg, t0);
  let s = {};
  try { s = JSON.parse((msg.content.find(c => c.type === 'text') || {}).text || '{}'); } catch (x) { throw new HttpError(502, 'Formato inesperado de la IA'); }
  return { ok: true, tdp: s.tdp || [], tmc: s.tmc || [], otros: s.otros || [], normativa: s.normativa || [] };
}

async function rutaCampanaIA(env, b) {
  const v = b.ia_auto ? 1 : 0;
  const r = await env.DB.prepare('UPDATE campanas SET ia_auto=? WHERE id=?').bind(v, b.campana_id).run();
  if (!r.meta || !r.meta.changes) throw new HttpError(404, 'Campaña no encontrada');
  log('ia_auto', { campana: b.campana_id, ia_auto: v });
  return { ok: true, ia_auto: v };
}

// ---------------------------------------------------------------- checklist por bloque, logo y asignaciones
const PUNTO_TXT = {};
BLOQUES.forEach(b => b.puntos.forEach(([k, t]) => { PUNTO_TXT[k] = t; }));
const ESTADOS_PUNTO = ['cubierto', 'falta', 'no_aplica'];
// Huella del texto revisado: si no cambió, no se vuelve a llamar a la IA.
const huella = async s => aBase64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 24);

function schemaVerificar(bloque) {
  return {
    type: 'object',
    properties: {
      puntos: { type: 'array', items: { type: 'object', properties: {
        id: { type: 'string', enum: bloque.puntos.map(x => x[0]) },
        estado: { type: 'string', enum: ESTADOS_PUNTO },
        evidencia: { type: 'string' }
      }, required: ['id', 'estado', 'evidencia'], additionalProperties: false } },
      sugerencia: { type: 'string' },
      sistemas: { type: 'array', items: { type: 'string' } }
    },
    required: ['puntos', 'sugerencia', 'sistemas'],
    additionalProperties: false
  };
}

const VERIFICAR_PROMPT = `Revisas la respuesta de un colaborador a un bloque de una encuesta de relevamiento de procesos. La respuesta suele ser una transcripción de voz: puede tener muletillas y errores de reconocimiento.
Para cada punto del checklist decide:
- "cubierto": la respuesta da información concreta sobre ese punto, aunque sea breve. En "evidencia" cita hasta 12 palabras de la respuesta.
- "no_aplica": la persona dijo claramente que eso no existe en su proceso ("no trabajamos con terceros", "no tenemos indicadores", "no manejamos datos de personas"). Cuenta como respondido. Los puntos que dependen de él también son "no_aplica" (si no manejan datos de personas, tampoco hay finalidad de su tratamiento; si no se relacionan con terceros, tampoco hay finalidad con terceros). Si dijeron que no dependen de la aprobación de nadie fuera de su área, las aprobaciones son "no_aplica". En "evidencia" cita la frase.
- "falta": no lo mencionó, o lo dijo tan vago que no sirve para un inventario de procesos ("usamos varios sistemas" sin nombrarlos). "evidencia" queda vacía.
Los sistemas marcados en la lista cuentan para el punto de qué sistemas usan, pero no para qué se usa cada uno.
"sugerencia": una sola frase amable, en segunda persona (tú), que pida solo lo que falta, con un ejemplo corto si ayuda. Si no falta nada, cadena vacía. Si la entrada trae «PUNTOS YA CUBIERTOS POR EL EQUIPO U OTRAS PERSONAS», no los pidas en la sugerencia (la persona puede ampliarlos, pero no es obligatorio); márcalos igual según lo que diga la respuesta.
"sistemas": los sistemas, aplicaciones o herramientas informáticas que la respuesta dice que se usan en el proceso (un ERP, un Excel, un aplicativo del área, el correo, un portal, y también plataformas de otras empresas de las que dependen: Toyota Brasil, Kinto, el portal de SUNAT). Solo los que se nombran o se identifican con claridad en la respuesta: no incluyas equipos físicos, no deduzcas por el tipo de proceso y no repitas. Si el nombre dicho coincide con uno del CATÁLOGO de la campaña, escribe el nombre EXACTO del catálogo (corrige los errores de transcripción: «es a pe» es SAP, «quinto» o «kinto» es Kinto); si no está en el catálogo, escríbelo corto, tal como lo dijo. Si no menciona ninguno, lista vacía.
Actividades: el punto de actividades es "cubierto" solo si la persona cuenta pasos concretos y dice cada cuánto se hacen (frecuencia); si falta la frecuencia, es "falta" y la sugerencia la pide. Manual o por sistema se valida en su propio punto.
Estándares: hay dos puntos. "estandar_tdp" es "cubierto" cuando la persona nombra un estándar, política, procedimiento o instructivo OFICIAL de TDP, o dice claramente que no hay; no cuenta un diagrama de un proveedor sin estandarización. "estandar_global" es "cubierto" cuando nombra un estándar o lineamiento global de TMC (Toyota Motor Corporation) o de Mitsui & Company, o dice claramente que no hay; Mitsui Automotriz (MASA) es un concesionario y no cuenta. Cada uno es "falta" si solo habla de estándares en general sin nombrar ninguno.
${REGLAS_ESTANDARES}
No inventes información ni opines sobre el proceso.`;

// Une los sistemas que la IA detectó en el texto con los que la persona marcó. Los que la persona desmarcó después de una
// detección (_sistemas_rechazados) no se vuelven a marcar. Los que no están en el catálogo se agregan a la campaña como «detectado».
const nombreBase = s => normal(String(s).replace(/\s*\([^)]*\)/g, ''));
async function unirSistemas(env, e, p, bloque, previo, actuales, crudos, catalogo) {
  const rechazados = new Set((Array.isArray(previo._sistemas_rechazados) ? previo._sistemas_rechazados : []).map(normal));
  const enCatalogo = d => catalogo.find(n => normal(n) === normal(d)) || catalogo.find(n => nombreBase(n) === nombreBase(d)) || '';
  const detectados = [], nuevos = [], vistos = new Set();
  (Array.isArray(crudos) ? crudos : []).slice(0, 15).forEach(c => {
    const d = txt(c, 120); if (!d) return;
    const cat = enCatalogo(d), nombre = cat || d, k = normal(nombre);
    if (!k || vistos.has(k)) return;
    vistos.add(k);
    detectados.push(nombre);
    if (!cat && !rechazados.has(k)) nuevos.push(nombre);
  });
  const final = actuales.slice();
  detectados.forEach(n => { if (!rechazados.has(normal(n)) && !final.some(x => normal(x) === normal(n))) final.push(n); });
  if (nuevos.length) await env.DB.batch(nuevos.map(n => env.DB.prepare("INSERT INTO sistemas (id, campana_id, nombre, tipo) VALUES (?,?,?,'detectado')").bind(uid(), e.campana_id, n)));
  if (final.length !== actuales.length) await env.DB.prepare('UPDATE respuestas SET sistemas=? WHERE encuestado_id=? AND proceso_id=? AND pregunta=?')
    .bind(JSON.stringify(final.slice(0, 60)), e.id, p.id, bloque.id).run();
  return { final: final.slice(0, 60), detectados, nuevos };
}

async function guardarChecklist(env, e, p, bloqueId, c) {
  await env.DB.prepare(`INSERT INTO respuestas (encuestado_id, proceso_id, pregunta, texto, sistemas, checklist, actualizado) VALUES (?,?,?,'','[]',?,?)
    ON CONFLICT(encuestado_id, proceso_id, pregunta) DO UPDATE SET checklist=excluded.checklist`)
    .bind(e.id, p.id, bloqueId, JSON.stringify(c), ahora()).run();
}

// La IA marca qué puntos del bloque cubrió la respuesta y sugiere qué falta. Lo que la persona marcó a mano se respeta.
async function rutaVerificar(env, b, ctx) {
  const e = await encuestadoPorToken(env, b.k);
  const p = await procesoPermitido(env, e, b.proceso_id);
  const bloque = BLOQUES.find(x => x.id === b.pregunta);
  if (!bloque) throw new HttpError(400, 'Bloque inválido');
  if (bloque.tipo === 'estructurada') throw new HttpError(400, MSG_ESTRUCTURADA);
  const r = await env.DB.prepare('SELECT texto, sistemas, checklist FROM respuestas WHERE encuestado_id=? AND proceso_id=? AND pregunta=?')
    .bind(e.id, p.id, bloque.id).first();
  const previo = leerMatriz(r && r.checklist);
  const texto = String((r && r.texto) || '').trim();
  let sistemas = [];
  try { sistemas = JSON.parse((r && r.sistemas) || '[]'); } catch (x) { /* sin sistemas */ }
  // La huella incluye los puntos del bloque: si cambia el checklist, la respuesta se vuelve a revisar.
  // La precarga del equipo no descuenta puntos: la IA revisa lo que la persona respondió contra todo el checklist.
  const otrosCubren = new Set();
  (await env.DB.prepare('SELECT checklist FROM respuestas WHERE proceso_id=? AND pregunta=? AND encuestado_id<>?').bind(p.id, bloque.id, e.id).all()).results.forEach(r => {
    const ck = leerMatriz(r.checklist);
    bloque.puntos.forEach(([id]) => { if (ck[id] && ck[id].estado === 'cubierto') otrosCubren.add(id); });
  });
  const yaCubiertos = [...otrosCubren].sort();
  const firmaDe = lista => huella(texto + '|' + lista.join(',') + '|' + bloque.puntos.map(x => x[0]).join(',') + '|eq:' + yaCubiertos.join(','));
  const firma = await firmaDe(sistemas);
  if (previo._huella === firma) return { ok: true, checklist: previo, sistemas, sistemas_nuevos: [] };
  const nuevo = { _huella: firma, _sugerencia: '' };
  if (previo._sistemas_rechazados) nuevo._sistemas_rechazados = previo._sistemas_rechazados;
  if (previo._sistemas_ia) nuevo._sistemas_ia = previo._sistemas_ia;
  if (previo._vigentes) nuevo._vigentes = previo._vigentes;   // «Sigue vigente» sobre la precarga: la revisión no lo borra
  let nuevosSis = [];
  const manual = id => previo[id] && previo[id].fuente === 'persona';
  let sistemasFinal = sistemas;
  if (!texto && !sistemas.length) {
    bloque.puntos.forEach(([id]) => { nuevo[id] = manual(id) ? previo[id] : { estado: 'falta', fuente: 'ia', evidencia: '' }; });
  } else {
    let msg;
    const cfg = iaDe(env, 'revision'), t0 = Date.now();
    // Solo el bloque con la lista de sistemas lleva el catálogo: ahí se detectan los sistemas que menciona la persona.
    const catalogo = bloque.sistemas ? (await env.DB.prepare('SELECT nombre FROM sistemas WHERE campana_id=? ORDER BY nombre LIMIT 300').bind(e.campana_id).all()).results.map(x => x.nombre) : [];
    const glosarioEst = bloque.puntos.some(x => x[0] === 'estandar_tdp' || x[0] === 'estandar_global') ? estandaresDe(await env.DB.prepare('SELECT estandares FROM campanas WHERE id=?').bind(e.campana_id).first()) : '';
    try {
      msg = await clienteClaude(env).beta.messages.stream({
        model: cfg.modelo,
        max_tokens: 4000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: cfg.esfuerzo, format: { type: 'json_schema', schema: schemaVerificar(bloque) } },
        system: VERIFICAR_PROMPT,
        messages: [{ role: 'user', content: [
          `PROCESO: ${p.subproceso || p.proceso || p.macroproceso}`,
          `BLOQUE: ${bloque.t}`,
          'CHECKLIST:', ...bloque.puntos.map(([id, t]) => `- ${id}: ${t}`),
          '', 'RESPUESTA:', texto || '(sin texto)',
          sistemas.length ? '\nSISTEMAS MARCADOS EN LA LISTA: ' + sistemas.join(', ') : '',
          yaCubiertos.length ? '\nPUNTOS YA CUBIERTOS POR OTRAS PERSONAS (no los pidas): ' + yaCubiertos.join(', ') : '',
          glosarioEst ? '\nGLOSARIO DE ESTÁNDARES DE LA CAMPAÑA: ' + glosarioEst : '',
          bloque.sistemas ? '\nCATÁLOGO DE SISTEMAS DE LA CAMPAÑA: ' + (catalogo.length ? catalogo.join('; ') : '(vacío)') : '(Este bloque no detecta sistemas: devuelve "sistemas" vacío.)'
        ].join('\n') }]
      }).finalMessage();
    } catch (err) {
      log('verificar_error', { campana: e.campana_id, bloque: bloque.id, error: String((err && err.message) || err).slice(0, 200) });
      throw new HttpError(502, 'No pudimos revisar tu respuesta en este momento. Ya quedó guardada: marca a mano los puntos que mencionaste.');
    }
    registrarIA(ctx, 'revision', msg, cfg, t0);
    let s = {};
    try { s = JSON.parse((msg.content.find(c => c.type === 'text') || {}).text || '{}'); }
    catch (x) { throw new HttpError(502, 'La revisión automática devolvió un formato inesperado. Reintenta.'); }
    const porId = {};
    (s.puntos || []).forEach(x => { if (x && x.id) porId[x.id] = x; });
    bloque.puntos.forEach(([id]) => {
      if (manual(id)) { nuevo[id] = previo[id]; return; }
      const x = porId[id] || {};
      nuevo[id] = { estado: ESTADOS_PUNTO.includes(x.estado) ? x.estado : 'falta', fuente: 'ia', evidencia: txt(x.evidencia, 200) };
    });
    nuevo._sugerencia = txt(s.sugerencia, 400);
    if (bloque.sistemas) {
      const u = await unirSistemas(env, e, p, bloque, previo, sistemas, s.sistemas, catalogo);
      sistemasFinal = u.final; nuevosSis = u.nuevos;
      nuevo._sistemas_ia = [...new Set([...(previo._sistemas_ia || []), ...u.detectados])].slice(0, 60);
      // La huella se calcula con la lista ya unida: la siguiente revisión no se repite por los sistemas recién marcados.
      nuevo._huella = await firmaDe(sistemasFinal);
    }
  }
  await guardarChecklist(env, e, p, bloque.id, nuevo);
  log('verificar', { campana: e.campana_id, bloque: bloque.id, faltan: bloque.puntos.filter(([id]) => nuevo[id].estado === 'falta').length,
    sis_detectados: sistemasFinal.length - sistemas.length, sis_nuevos: nuevosSis.length });
  return { ok: true, checklist: nuevo, sistemas: sistemasFinal, sistemas_nuevos: nuevosSis };
}

// Imagen subida en un bloque (un flujo, un procedimiento, un formato, una pantalla, una pizarra): la IA la lee y
// devuelve en texto lo útil para el bloque. La imagen no se guarda; el texto se agrega a la respuesta y la persona lo revisa.
import { textoDeDocx } from './docx.js';
const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const IMAGEN_SCHEMA = {
  type: 'object',
  properties: { relevante: { type: 'boolean' }, texto: { type: 'string' }, motivo: { type: 'string' } },
  required: ['relevante', 'texto', 'motivo'],
  additionalProperties: false
};
const IMAGEN_PROMPT = `Recibes una imagen, un PDF (de varias páginas: léelas todas) o el texto de un documento de Word (solo texto: las imágenes del documento no se leen) que un colaborador subió al responder un bloque de una encuesta de relevamiento de procesos: puede ser un diagrama de flujo, un procedimiento, un formato, una pantalla de un sistema, un correo o una pizarra.
Extrae solo la información útil para ese bloque y su checklist: pasos, áreas y cargos que participan, aprobaciones (de quién, de qué área y en qué paso), sistemas y para qué se usan, terceros, datos personales que se manejan, normas, estándares, documentos, frecuencias e indicadores que se vean.
Escribe en español, en texto corrido y breve (máximo 200 palabras), como si el colaborador lo contara. No inventes lo que no se ve.
Nunca copies datos personales concretos (nombres de personas, DNI, teléfonos, correos, direcciones, montos de clientes): usa cargos y categorías.
Si la imagen no tiene información de un proceso de trabajo, "relevante" es false, "texto" queda vacío y en "motivo" dices en una frase qué se ve.`;

const TRANSCRIBIR_PROMPT = `Recibes un archivo (imagen, PDF o texto de un Word) que un colaborador subió para que se transcriba. Transcribe fielmente el texto que contiene, en orden y sin resumir ni interpretar. Máximo 800 palabras: si es más largo, transcribe lo que describe el proceso de trabajo y dilo en "motivo".
Nunca copies datos personales concretos (nombres de personas, DNI, teléfonos, correos, direcciones): escribe [dato personal] en su lugar.
Si el archivo no tiene texto, "relevante" es false, "texto" queda vacío y en "motivo" dices en una frase qué se ve.`;
const DOCUMENTACION_PROMPT = `Recibes un archivo (imagen, PDF o texto de un Word) que un colaborador subió como documentación de su proceso. Describe en una o dos frases (máximo 60 palabras) qué documento es: su tipo (procedimiento, instructivo, formato, flujo, reporte, informe, comprobante…), su título o nombre si se ve y para qué sirve. No resumas su contenido ni copies datos personales.
Si el archivo no parece un documento de trabajo, "relevante" es false, "texto" queda vacío y en "motivo" dices en una frase qué se ve.`;
const TODO_PROMPT = `Recibes un archivo (imagen, PDF o texto de un Word) que un colaborador subió para completar TODO el formulario de un proceso. El formulario tiene 3 bloques, cada uno con su checklist. Para cada bloque escribe, en español y en texto corrido (máximo 250 palabras por bloque), solo lo que el archivo dice sobre los puntos de ESE bloque, como lo contaría el colaborador: pasos, áreas y cargos, aprobaciones, sistemas, terceros, datos personales, estándares, documentos, frecuencias e indicadores. No inventes: si el archivo no dice nada de un bloque, déjalo como cadena vacía.
Nunca copies datos personales concretos (nombres de personas, DNI, teléfonos, correos, direcciones, montos de clientes): usa cargos y categorías.
Si el archivo no tiene información de un proceso de trabajo, "relevante" es false, los bloques quedan vacíos y en "motivo" dices en una frase qué se ve.`;
const TODO_SCHEMA = {
  type: 'object',
  properties: { relevante: { type: 'boolean' }, motivo: { type: 'string' }, b1: { type: 'string' }, b2: { type: 'string' }, b3: { type: 'string' } },
  required: ['relevante', 'motivo', 'b1', 'b2', 'b3'],
  additionalProperties: false
};
const FINALIDADES = ['bloque', 'todo', 'transcribir', 'documentacion'];

// Archivo (imagen, PDF o Word) validado antes de mandarlo a la IA. Un archivo ilegible o de otro formato se rechaza con un mensaje claro.
// Sirve tanto para lo que se sube en la solicitud como para lo que ya está guardado en R2 (documentos cargados en bloque).
async function validarArchivo(tipo, buf, permitidos, msgTipo) {
  if (!permitidos.includes(tipo)) throw new HttpError(415, msgTipo);
  const esPdf = tipo === 'application/pdf', esDocx = tipo === MIME_DOCX;
  const que = esDocx ? 'el documento' : esPdf ? 'el PDF' : 'la imagen';
  if (!buf.byteLength) throw new HttpError(400, 'Archivo vacío');
  let doc = null;
  if (esDocx) {
    // Word: la IA no lee .docx directamente; se extrae su texto aquí (el archivo no se guarda).
    if (buf.byteLength > MAX_PDF) throw new HttpError(413, 'El documento pesa demasiado (máximo 10 MB)');
    try { doc = await textoDeDocx(buf); }
    catch (x) { throw new HttpError(415, 'No pudimos abrir ese Word. Guárdalo como .docx o como PDF y súbelo de nuevo.'); }
    if (!doc.texto) throw new HttpError(422, 'No encontramos texto en ese documento Word. Si es un dibujo o una imagen, súbelo aparte como imagen o PDF.');
  } else if (esPdf) {
    if (buf.byteLength > MAX_PDF) throw new HttpError(413, 'El PDF pesa demasiado (máximo 10 MB)');
    if (new TextDecoder('latin1').decode(new Uint8Array(buf, 0, 5)) !== '%PDF-') throw new HttpError(415, 'Ese archivo no es un PDF válido');
    const paginas = (new TextDecoder('latin1').decode(new Uint8Array(buf)).match(/\/Type\s*\/Page(?![A-Za-z])/g) || []).length;
    if (paginas > MAX_PDF_PAGINAS) throw new HttpError(413, `El PDF tiene ${paginas} páginas (máximo ${MAX_PDF_PAGINAS}): sube solo las páginas del proceso`);
  } else {
    if (buf.byteLength > MAX_IMAGEN) throw new HttpError(413, 'La imagen pesa demasiado (máximo 6 MB)');
    const c = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    const jpg = c[0] === 0xff && c[1] === 0xd8 && c[2] === 0xff, png = c[0] === 0x89 && c[1] === 0x50 && c[2] === 0x4e && c[3] === 0x47;
    if ((tipo === 'image/jpeg' && !jpg) || (tipo === 'image/png' && !png)) throw new HttpError(415, 'Ese archivo no es una imagen válida o está dañado');
  }
  return { tipo, esPdf, esDocx, que, buf, doc };
}
async function leerArchivoSubido(req, permitidos, msgTipo) {
  const tipo = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!permitidos.includes(tipo)) throw new HttpError(415, msgTipo);
  return validarArchivo(tipo, await req.arrayBuffer(), permitidos, msgTipo);
}
function bloqueDeArchivo(a) {
  if (a.esDocx) return { type: 'text', text: 'DOCUMENTO DE WORD (texto extraído; las imágenes del documento no se leen):\n' + a.doc.texto + (a.doc.recortado ? '\n[…el documento sigue; se recortó]' : '') };
  return { type: a.esPdf ? 'document' : 'image', source: { type: 'base64', media_type: a.tipo, data: aBase64(a.buf) } };
}

// Voz o archivo → opciones de la pregunta de información confidencial. La IA solo PROPONE: no se guarda nada aquí; la persona revisa las
// opciones marcadas y las confirma (POST /r/respuesta). El audio ya llega transcrito (/r/transcribir) y el archivo no se conserva.
async function interpretarConfidencial(env, ctx, e, p, contenido, que) {
  const cfg = iaDe(env, 'imagen'), t0 = Date.now();
  let msg;
  try {
    msg = await clienteClaude(env).beta.messages.stream({
      model: cfg.modelo,
      max_tokens: 1500,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: cfg.esfuerzo, format: { type: 'json_schema', schema: ESQUEMA_IA } },
      system: PROMPT_IA,
      messages: [{ role: 'user', content: [contenido, { type: 'text', text: `PROCESO: ${p.subproceso || p.proceso || p.macroproceso}` }] }]
    }).finalMessage();
  } catch (err) {
    log('confidencial_error', { campana: e.campana_id, error: String((err && err.message) || err).slice(0, 200) });
    throw new HttpError(502, `No pudimos interpretar ${que} en este momento. Intenta de nuevo en un minuto o marca las opciones a mano.`);
  }
  registrarIA(ctx, 'confidencial', msg, cfg, t0);
  if (msg.stop_reason === 'refusal') throw new HttpError(422, 'No pudimos procesar eso. Marca las opciones a mano.');
  if (msg.stop_reason === 'max_tokens') throw new HttpError(502, 'La lectura quedó incompleta. Reintenta.');
  let s = {};
  try { s = JSON.parse((msg.content.find(c => c.type === 'text') || {}).text || '{}'); }
  catch (x) { throw new HttpError(502, 'La lectura devolvió un formato inesperado. Reintenta.'); }
  const r = desdeSalidaIA(s);
  log('confidencial', { campana: e.campana_id, respondio: !!r.datos.confidencial, completo: r.completo });
  return { ok: true, datos: r.datos, completo: r.completo, faltan: r.faltan, motivo: r.motivo };
}

// POST /r/confidencial  {k, proceso_id, texto}   texto = lo que la persona dijo (transcripción de su voz) o escribió
async function rutaConfidencial(env, b, ctx) {
  const e = await encuestadoPorToken(env, b.k);
  const p = await procesoPermitido(env, e, b.proceso_id);
  const texto = txt(b.texto, MAX_TEXTO);
  if (!texto) throw new HttpError(400, 'No hay nada que interpretar');
  return interpretarConfidencial(env, ctx, e, p, { type: 'text', text: 'LO QUE LA PERSONA DIJO:\n' + texto }, 'lo que dijiste');
}
async function rutaImagenConfidencial(env, req, e, p, ctx) {
  const a = await leerArchivoSubido(req, ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', MIME_DOCX],
    'Sube una imagen JPG, PNG o WEBP, un PDF o un documento Word (.docx)');
  return interpretarConfidencial(env, ctx, e, p, bloqueDeArchivo(a), a.que);
}

async function rutaImagen(env, req, url, ctx) {
  const e = await encuestadoPorToken(env, url.searchParams.get('k'));
  const p = await procesoPermitido(env, e, url.searchParams.get('proceso_id'));
  const bloque = BLOQUES.find(x => x.id === url.searchParams.get('pregunta'));
  if (!bloque) throw new HttpError(400, 'Bloque inválido');
  if (bloque.tipo === 'estructurada') {
    if (url.searchParams.get('finalidad') !== 'confidencial') throw new HttpError(400, MSG_ESTRUCTURADA);
    return rutaImagenConfidencial(env, req, e, p, ctx);
  }
  if (url.searchParams.get('finalidad') === 'confidencial') throw new HttpError(400, 'Esa finalidad es solo de la pregunta de información confidencial');
  const finalidad = FINALIDADES.includes(url.searchParams.get('finalidad')) ? url.searchParams.get('finalidad') : 'bloque';
  const { tipo, esPdf, esDocx, que, buf, doc } = await leerArchivoSubido(req, ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', MIME_DOCX],
    'Sube una imagen JPG, PNG o WEBP, un PDF o un documento Word (.docx)');
  let msg;
  const cfg = iaDe(env, 'imagen'), t0 = Date.now();
  try {
    msg = await clienteClaude(env).beta.messages.stream({
      model: cfg.modelo,
      max_tokens: finalidad === 'todo' ? 8000 : 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: cfg.esfuerzo, format: { type: 'json_schema', schema: finalidad === 'todo' ? TODO_SCHEMA : IMAGEN_SCHEMA } },
      system: { bloque: IMAGEN_PROMPT, todo: TODO_PROMPT, transcribir: TRANSCRIBIR_PROMPT, documentacion: DOCUMENTACION_PROMPT }[finalidad],
      messages: [{ role: 'user', content: [
        bloqueDeArchivo({ esDocx, esPdf, tipo, buf, doc }),
        { type: 'text', text: (finalidad === 'todo'
          ? [`PROCESO: ${p.subproceso || p.proceso || p.macroproceso}`, ...BLOQUES_TEXTO.flatMap(b => ['', `BLOQUE ${b.id}: ${b.t}`, 'CHECKLIST:', ...b.puntos.map(([, t]) => '- ' + t)])]
          : finalidad === 'bloque'
            ? [`PROCESO: ${p.subproceso || p.proceso || p.macroproceso}`, `BLOQUE: ${bloque.t}`, 'CHECKLIST:', ...bloque.puntos.map(([, t]) => '- ' + t)]
            : [`PROCESO: ${p.subproceso || p.proceso || p.macroproceso}`]).join('\n') }
      ] }]
    }).finalMessage();
  } catch (err) {
    log('imagen_error', { campana: e.campana_id, bloque: bloque.id, tipo, finalidad, error: String((err && err.message) || err).slice(0, 200) });
    throw new HttpError(502, `No pudimos leer ${que} en este momento. Intenta de nuevo en un minuto o cuéntalo con tu voz.`);
  }
  registrarIA(ctx, 'imagen', msg, cfg, t0);
  if (msg.stop_reason === 'refusal') throw new HttpError(422, 'No pudimos procesar ese archivo. Cuéntalo con tu voz o por escrito.');
  if (msg.stop_reason === 'max_tokens') throw new HttpError(502, 'La lectura del archivo quedó incompleta. Reintenta.');
  let s = {};
  try { s = JSON.parse((msg.content.find(c => c.type === 'text') || {}).text || '{}'); }
  catch (x) { throw new HttpError(502, 'La lectura de la imagen devolvió un formato inesperado. Reintenta.'); }
  log('imagen', { campana: e.campana_id, bloque: bloque.id, finalidad, relevante: !!s.relevante, bytes: buf.byteLength });
  if (finalidad === 'todo') {
    const bloques = {};
    BLOQUES_TEXTO.forEach(b => { bloques[b.id] = s.relevante ? txt(s[b.id], 3000) : ''; });
    return { ok: true, bloques, texto: Object.values(bloques).filter(Boolean).join(' '), motivo: s.relevante ? '' : txt(s.motivo, 300) };
  }
  return { ok: true, texto: s.relevante ? txt(s.texto, finalidad === 'transcribir' ? 6000 : 3000) : '', motivo: s.relevante ? '' : txt(s.motivo, 300) };
}

// ---------------------------------------------------------------- precarga del checklist desde documentos (consola)
// El equipo sube documentos del proceso; la IA extrae solo lo que dicen de forma explícita y el equipo revisa y guarda.
// Los puntos guardados salen en la encuesta como «cubiertos por el administrador». Los que tienen campo en la matriz (PUNTO_CAMPO)
// también la alimentan, y la encuesta los muestra desde la matriz (sesión → valores) como descripción de solo lectura; la tabla precarga no se envía.
const TIPOS_PRECARGA = ['image/jpeg', 'image/png', 'application/pdf', MIME_DOCX];
const TODOS_PUNTOS = BLOQUES_TEXTO.flatMap(b => b.puntos.map(([id]) => id));
const BLOQUE_DE_PUNTO = {};
BLOQUES_TEXTO.forEach(b => b.puntos.forEach(([id]) => { BLOQUE_DE_PUNTO[id] = b.id; }));
const PRECARGA_SCHEMA = {
  type: 'object',
  properties: {
    relevante: { type: 'boolean' }, motivo: { type: 'string' },
    puntos: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string', enum: TODOS_PUNTOS }, encontrado: { type: 'boolean' }, texto: { type: 'string' }, cita: { type: 'string' }
    }, required: ['id', 'encontrado', 'texto', 'cita'], additionalProperties: false } }
  },
  required: ['relevante', 'motivo', 'puntos'],
  additionalProperties: false
};
const PRECARGA_PROMPT = `Recibes un documento de un proceso de trabajo (imagen, PDF de varias páginas o el texto de un Word; en el Word las imágenes no se leen) que el equipo consultor cargó para PRE-LLENAR el checklist de relevamiento de ese proceso. Política de cero alucinación:
- Para cada punto del checklist marca "encontrado": true SOLO si el documento dice de forma explícita y no ambigua algo que responde ese punto. Si no hay evidencia textual o visual directa, "encontrado": false y "texto" y "cita" quedan vacíos.
- No infieras por el tipo de proceso, no completes con conocimiento general, no supongas y no inventes cargos, sistemas, frecuencias, estándares ni cifras. No uses lo que dice un punto para llenar otro.
- "texto": lo que el documento dice sobre ese punto, con sus mismas palabras o parafraseado muy de cerca, en español, máximo 60 palabras.
- "cita": fragmento literal breve del documento (máximo 25 palabras) que sustenta el texto; es obligatorio cuando "encontrado" es true. En un diagrama o imagen, transcribe el rótulo o texto visible.
- Actividades: "encontrado" solo si hay pasos concretos y su frecuencia (cada cuánto se hacen); sin frecuencia explícita, es false.
- Si el documento dice claramente que algo no existe ("no se usan terceros", "no hay indicadores"), es "encontrado" con ese texto.
- Nunca copies datos personales concretos (nombres de personas, DNI, teléfonos, correos, direcciones, montos de clientes): usa cargos y categorías.
- Estándares: ${REGLAS_ESTANDARES}
Si el documento no tiene información de un proceso de trabajo, "relevante" es false, todos los puntos quedan "encontrado": false y en "motivo" dices en una frase qué se ve.
Devuelve un elemento por cada punto del checklist, sin omitir ninguno.`;

// Lee un archivo con la IA y devuelve, por punto del checklist, lo que el documento dice de forma explícita (con su cita).
// Lo usan la ficha del proceso (archivo subido en la solicitud) y la confirmación de un documento cargado en bloque (archivo en R2).
async function extraerPrecarga(env, ctx, a, p) {
  const camp = await env.DB.prepare('SELECT estandares FROM campanas WHERE id=?').bind(p.campana_id).first();
  const cfg = iaDe(env, 'estructurar'), t0 = Date.now();
  let msg;
  try {
    msg = await clienteClaude(env).beta.messages.stream({
      model: cfg.modelo,
      max_tokens: 6000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: cfg.esfuerzo, format: { type: 'json_schema', schema: PRECARGA_SCHEMA } },
      system: PRECARGA_PROMPT,
      messages: [{ role: 'user', content: [
        bloqueDeArchivo(a),
        { type: 'text', text: [`PROCESO: ${p.subproceso || p.proceso || p.macroproceso}`,
          ...BLOQUES_TEXTO.flatMap(b => ['', `BLOQUE ${b.id}: ${b.t}`, 'CHECKLIST:', ...b.puntos.map(([id, t]) => `- ${id}: ${t}`)]),
          '', 'GLOSARIO DE ESTÁNDARES DE LA CAMPAÑA: ' + estandaresDe(camp)].join('\n') }
      ] }]
    }).finalMessage();
  } catch (err) {
    log('precarga_error', { campana: p.campana_id, tipo: a.tipo, error: String((err && err.message) || err).slice(0, 200) });
    throw new HttpError(502, mensajeErrorIA(err, `No pudimos leer ${a.que} en este momento. Intenta de nuevo en un minuto.`));
  }
  registrarIA(ctx, 'precarga', msg, cfg, t0);
  if (msg.stop_reason === 'refusal') throw new HttpError(422, 'La IA no pudo procesar ese archivo.');
  if (msg.stop_reason === 'max_tokens') throw new HttpError(502, 'La lectura del archivo quedó incompleta. Reintenta.');
  let r = {};
  try { r = JSON.parse((msg.content.find(c => c.type === 'text') || {}).text || '{}'); }
  catch (x) { throw new HttpError(502, 'La lectura devolvió un formato inesperado. Reintenta.'); }
  // Cero alucinación: sin cita no hay evidencia directa; en un Word, la cita debe estar en el texto del documento.
  const limpio = x => normal(x).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const base = a.esDocx ? limpio(a.doc.texto) : '';
  const puntos = [], descartados = [], vistos = new Set();
  (r.relevante ? r.puntos || [] : []).forEach(x => {
    if (!x || !TODOS_PUNTOS.includes(x.id) || vistos.has(x.id)) return;
    vistos.add(x.id);
    const texto = txt(x.texto, 600), cita = txt(x.cita, 300);
    if (!x.encontrado || !texto) return;
    if (!cita) { descartados.push(x.id); return; }
    if (a.esDocx) {
      const c = limpio(cita), pal = c.split(' ').filter(w => w.length >= 3);
      if (!base.includes(c) && (!pal.length || pal.filter(w => base.includes(w)).length / pal.length < 0.85)) { descartados.push(x.id); return; }
    }
    puntos.push({ id: x.id, bloque: BLOQUE_DE_PUNTO[x.id], texto, cita });
  });
  log('precarga_extraer', { campana: p.campana_id, tipo: a.tipo, bytes: a.buf.byteLength, puntos: puntos.length, descartados: descartados.length });
  return { puntos, descartados: descartados.length, motivo: r.relevante ? '' : txt(r.motivo, 300) };
}

// Documento ya guardado en R2 (carga masiva): se valida como el que se sube en la ficha del proceso y se lee con la misma IA.
async function extraerDeDocumento(env, ctx, archivo, p) {
  const a = await validarArchivo(archivo.tipo, archivo.buf, TIPOS_PRECARGA, 'Formato no permitido: JPG, PNG, PDF o Word (.docx).');
  return extraerPrecarga(env, ctx, a, p);
}

async function rutaPrecargaExtraer(env, req, url, ctx) {
  const p = await env.DB.prepare('SELECT * FROM procesos WHERE id=?').bind(txt(url.searchParams.get('proceso_id'), 60)).first();
  if (!p) throw new HttpError(404, 'Proceso no encontrado');
  const nombre = txt(url.searchParams.get('nombre'), 150) || 'documento';
  const a = await leerArchivoSubido(req, TIPOS_PRECARGA, 'Formato no permitido: sube un archivo JPG, PNG, PDF o Word (.docx).');
  const r = await extraerPrecarga(env, ctx, a, p);
  return { ok: true, archivo: nombre, puntos: r.puntos, descartados: r.descartados, motivo: r.motivo };
}

// Guarda la precarga de un proceso y la refleja en la matriz (única fuente) cuando el campo lo permite.
// Devuelve qué puntos llegaron a la matriz y cuáles quedaron bloqueados (el campo ya lo escribió una persona o la fila está validada).
// Un punto vaciado limpia también la matriz si la descripción venía de la precarga. Lo usan la ficha del proceso y la aprobación de borradores.
async function aplicarPrecarga(env, p, puntos, actor) {
  const t = ahora(), st = [], escritos = [], bloqueados = [];
  const m = leerMatriz(p.matriz), ia = leerMatriz(p.matriz_ia), antes = Object.assign({}, m), origenes = {};
  const lista = Array.isArray(puntos) ? puntos.slice(0, 40) : [];
  lista.forEach(x => {
    const id = txt(x && x.punto, 40), campo = PUNTO_CAMPO[id], texto = txt(x && x.texto, MAX_PRECARGA);
    if (!campo) return;
    const libre = puedeAutomatico(p, m, ia, campo);
    // Cada campo guarda por separado el aporte de los documentos y el de la IA: aquí solo se cambia el de los documentos.
    const partes = libre ? partesDe(m[campo], ia[campo]) : { pre: '', ia: '' };
    if (!texto) {
      // Vaciar el punto retira solo el aporte de los documentos: lo que escribió una persona o armó la IA se conserva.
      if (libre && ia[campo] && partes.pre) {
        const resto = partes.ia;
        if (resto) { m[campo] = resto; ia[campo] = { estado: ia[campo].estado === 'precarga' ? 'dicho' : ia[campo].estado, en: t, pre: '', ia: resto }; }
        else { delete m[campo]; delete ia[campo]; }
        origenes[campo] = 'precarga'; escritos.push({ punto: id, campo, vaciado: true });
      }
      return;
    }
    if (!libre) { bloqueados.push({ punto: id, campo }); return; }
    const junto = componer(texto, partes.ia).slice(0, 4000);
    if (m[campo] === junto && partes.pre === texto) return;
    m[campo] = junto; ia[campo] = { estado: partes.ia ? (ia[campo] && ia[campo].estado !== 'precarga' ? ia[campo].estado : 'dicho') : 'precarga', en: t, pre: texto, ia: partes.ia };
    origenes[campo] = Array.isArray(x.archivos) && x.archivos.length ? 'documento' : 'precarga';
    escritos.push({ punto: id, campo });
  });
  const cambios = Object.keys(origenes);
  if (cambios.length) {
    st.push(env.DB.prepare('UPDATE procesos SET matriz=?, matriz_ia=?, actualizado_en=? WHERE id=?').bind(JSON.stringify(m), JSON.stringify(ia), t, p.id));
    cambios.forEach(k => st.push(...sentenciasHistorial(env, p, antes, { [k]: m[k] || '' }, actor || ACTOR_CONSOLA, origenes[k])));
  }
  lista.forEach(x => {
    const id = txt(x && x.punto, 40);
    if (!TODOS_PUNTOS.includes(id)) return;
    const texto = txt(x.texto, MAX_PRECARGA);
    if (!texto) { st.push(env.DB.prepare('DELETE FROM precarga WHERE proceso_id=? AND punto=?').bind(p.id, id)); return; }
    const archivos = (Array.isArray(x.archivos) ? x.archivos : []).map(n => txt(n, 150)).filter(Boolean).slice(0, 10);
    st.push(env.DB.prepare(`INSERT INTO precarga (proceso_id, bloque, punto, texto, archivos, creado, actualizado) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(proceso_id, punto) DO UPDATE SET texto=excluded.texto, archivos=excluded.archivos,
        actualizado=CASE WHEN precarga.texto <> excluded.texto THEN excluded.actualizado ELSE precarga.actualizado END`)
      .bind(p.id, BLOQUE_DE_PUNTO[id], id, texto, JSON.stringify(archivos), t, t));
  });
  if (!st.length) throw new HttpError(400, 'No hay nada que guardar');
  await env.DB.batch(st);
  return { escritos, bloqueados };
}

const MAX_PRECARGA = 3000;   // lo que admite un punto de la precarga (igual que MAX_TEXTO en complemento.js y MAX_PUNTO en admin.html)
async function rutaPrecarga(env, b) {
  const p = await env.DB.prepare('SELECT id, campana_id, matriz, matriz_ia, validacion FROM procesos WHERE id=?').bind(txt(b.proceso_id, 60)).first();
  if (!p) throw new HttpError(404, 'Proceso no encontrado');
  // Cada punto puede traer `base`: el texto que la persona veía al abrir la ficha. Si coincide con lo guardado, su edición manda (reemplaza o vacía);
  // si lo guardado cambió mientras tanto (vista desactualizada), lo suyo se SUMA y nada se borra. Sin `base` (clientes antiguos) se guarda tal cual.
  const vigentes = {};
  (await env.DB.prepare('SELECT punto, texto, archivos FROM precarga WHERE proceso_id=?').bind(p.id).all()).results.forEach(x => { vigentes[x.punto] = { texto: x.texto, archivos: JSON.parse(x.archivos || '[]') }; });
  const aviso = { complementados: [], conservados: [], sin_aplicar: [] }, lista = [];
  (Array.isArray(b.puntos) ? b.puntos : []).slice(0, 40).forEach(x => {
    const id = txt(x && x.punto, 40), texto = txt(x && x.texto, MAX_PRECARGA), v = vigentes[id];
    if (typeof (x && x.base) !== 'string' || !TODOS_PUNTOS.includes(id)) { lista.push(x); return; }
    const alDia = !v || txt(x.base, MAX_PRECARGA) === v.texto;
    if (alDia) { lista.push(x); return; }
    if (!texto) { aviso.conservados.push(id); return; }
    const c = complementar(v.texto, texto, id);
    if (c.relacion === 'contradice' && !b.forzar) { aviso.sin_aplicar.push({ punto: id, motivo: 'contradice' }); return; }
    if (c.texto.length > MAX_PRECARGA) { aviso.sin_aplicar.push({ punto: id, motivo: 'largo' }); return; }
    if (c.texto === v.texto) { aviso.conservados.push(id); return; }
    aviso.complementados.push(id);
    lista.push({ punto: id, texto: c.texto, archivos: [...new Set([...v.archivos, ...(Array.isArray(x.archivos) ? x.archivos : [])])].slice(0, 10) });
  });
  const r = lista.length ? await aplicarPrecarga(env, p, lista) : { escritos: [], bloqueados: [] };
  const filas = (await env.DB.prepare('SELECT proceso_id, bloque, punto, texto, archivos, actualizado FROM precarga WHERE proceso_id=?').bind(p.id).all()).results;
  filas.forEach(x => { x.archivos = JSON.parse(x.archivos || '[]'); });
  log('precarga', { campana: p.campana_id, puntos: filas.length, escritos: r.escritos.length, bloqueados: r.bloqueados.length, complementados: aviso.complementados.length, conservados: aviso.conservados.length });
  return { ok: true, precarga: filas, escritos: r.escritos, bloqueados: r.bloqueados, ...aviso };
}

// ---------------------------------------------------------------- clasificación de documentos en procesos (HU02)
// La IA lee el documento y propone, con un nivel de confianza, a qué procesos de la campaña corresponde. El administrador revisa y confirma.
const CLASIFICAR_PROMPT = `Recibes un documento (imagen, PDF o el texto de un Word) y la lista de procesos de una consultoría de relevamiento. Identifica de qué procesos trata: conceptos, actividades, procedimientos, roles y terminología que coincidan con alguno de la lista.
- Propón solo procesos de la lista, usando su id exacto. Si el documento no trata de ninguno, devuelve una lista vacía.
- "confianza" va de 0 a 1: alta (≥ 0,8) cuando el documento describe el proceso de forma explícita; media cuando solo lo menciona o lo toca parcialmente; baja cuando la coincidencia es dudosa. No inflar la confianza.
- Máximo 5 procesos, del más al menos probable. "motivo": una frase con lo que en el documento sustenta la coincidencia.
- La lista ya está acotada a la sección (o gerencia) donde la persona dijo que está el documento: elige solo de ella y, si nada encaja, devuelve una lista vacía.
- No inventes procesos ni infieras por conocimiento general; si el documento es ilegible o no tiene información de procesos, lista vacía.`;

// ¿Hay una IA configurada (clave propia o intermediario de ProcessIQ)? Sin ella el análisis automático al cargar no se lanza.
const iaLista = env => !!((env.ANTHROPIC_API_KEY || '').trim() || (env.PROCESSIQ && (env.INTERNAL_CODE || '').trim()));

async function analizarDocumentoIA(env, ctx, archivo, catalogo, gerencia, seccion) {
  const esDocx = archivo.tipo === MIME_DOCX, esPdf = archivo.tipo === 'application/pdf';
  const doc = esDocx ? await textoDeDocx(archivo.buf).catch(() => null) : null;
  if (esDocx && !(doc && doc.texto)) throw new HttpError(422, 'No pudimos leer el texto de ese Word.');
  const lista = catalogo.map(p => `- ${p.id} | ${p.gerencia} / ${p.seccion} | ${[p.macroproceso, p.proceso, p.subproceso].filter(Boolean).join(' > ')}`).join('\n');
  const cfg = iaDe(env, 'estructurar'), t0 = Date.now();
  let msg;
  try {
    msg = await clienteClaude(env).beta.messages.stream({
      model: cfg.modelo,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: cfg.esfuerzo, format: { type: 'json_schema', schema: ESQUEMA_CLASIFICAR } },
      system: CLASIFICAR_PROMPT,
      messages: [{ role: 'user', content: [
        bloqueDeArchivo({ esDocx, esPdf, doc, tipo: archivo.tipo, buf: archivo.buf }),
        { type: 'text', text: `UBICACIÓN INDICADA: gerencia ${gerencia}${seccion ? ' · sección ' + seccion : ''}\n\nPROCESOS CANDIDATOS (id | área | ruta):\n${lista}` }
      ] }]
    }).finalMessage();
  } catch (err) {
    log('documento_ia_error', { error: String((err && err.message) || err).slice(0, 200) });
    throw new HttpError(502, mensajeErrorIA(err, 'No pudimos analizar el documento en este momento. Intenta de nuevo en un minuto.'));
  }
  registrarIA(ctx, 'clasificar_documento', msg, cfg, t0);
  if (msg.stop_reason === 'refusal') throw new HttpError(422, 'La IA no pudo procesar ese archivo.');
  if (msg.stop_reason === 'max_tokens') throw new HttpError(502, 'El análisis quedó incompleto. Reintenta.');
  try { return (JSON.parse((msg.content.find(c => c.type === 'text') || {}).text || '{}').procesos) || []; }
  catch (x) { throw new HttpError(502, 'El análisis devolvió un formato inesperado. Reintenta.'); }
}

// La persona marca un punto como "lo mencioné" (cubierto) o "no aplica"; estado vacío deshace su marca.
async function rutaPunto(env, b, ctx) {
  const e = await encuestadoPorToken(env, b.k);
  const p = await procesoPermitido(env, e, b.proceso_id);
  const bloque = BLOQUES.find(x => x.id === b.pregunta);
  if (!bloque || !bloque.puntos.some(x => x[0] === b.punto)) throw new HttpError(400, 'Punto inválido');
  if (bloque.tipo === 'estructurada') throw new HttpError(400, MSG_ESTRUCTURADA);
  if (!['cubierto', 'no_aplica', ''].includes(b.estado)) throw new HttpError(400, 'Estado inválido');
  if (b.estado === 'no_aplica' && !bloque.puntos.find(x => x[0] === b.punto)[2]) throw new HttpError(400, 'Este punto existe en todo proceso: cuéntalo en tu respuesta.');
  const r = await env.DB.prepare('SELECT checklist FROM respuestas WHERE encuestado_id=? AND proceso_id=? AND pregunta=?').bind(e.id, p.id, bloque.id).first();
  const c = leerMatriz(r && r.checklist);
  if (b.estado) c[b.punto] = { estado: b.estado, fuente: 'persona', evidencia: '' };
  else {
    delete c[b.punto]; delete c._huella;
    // Si esa marca era la confirmación de que la descripción sigue vigente, también se revoca (queda en el historial).
    const campo = PUNTO_CAMPO[b.punto], ev = campo ? ((await ultimosEventos(env, { proceso_id: p.id }))[p.id] || {})[campo] : null;
    if (ev && ev.tipo === 'validacion') {
      const valor = leerMatriz(p.matriz)[campo] || '';
      await env.DB.batch(sentenciasHistorial(env, p, { [campo]: valor }, { [campo]: valor }, actorEncuestado(e), 'encuesta', 'revocacion'));
    }
  }   // sin huella, la próxima revisión vuelve a mirar el punto
  await guardarChecklist(env, e, p, bloque.id, c);
  await marcarEnCurso(env, e);
  if (b.estado === 'cubierto') registrarEventos(env, ctx, [eventoPrimeraRespuesta(e, p.id, bloque.id)]);
  return { ok: true, checklist: c };
}

// La persona confirma que la información previa de un punto sigue vigente. NO marca el check del punto: el check solo lo activa
// lo que la persona responde. Sobre una precarga del equipo, la confirmación queda en su checklist (_vigentes) y no toca la matriz;
// sobre un texto de la matriz, valida el campo (historial). Si algo cambió, la persona lo cuenta en su respuesta y la IA lo actualiza.
async function rutaCampo(env, b, ctx) {
  const e = await encuestadoPorToken(env, b.k);
  const p = await procesoPermitido(env, e, b.proceso_id);
  if (b.texto !== undefined) throw new HttpError(400, 'Esta descripción no se edita: cuenta lo que cambió en tu respuesta y se actualiza sola.');
  const punto = txt(b.punto, 40), bloqueId = BLOQUE_DE_PUNTO[punto];
  if (!TODOS_PUNTOS.includes(punto) || !bloqueId) throw new HttpError(400, 'Punto inválido');
  const pre = await env.DB.prepare('SELECT texto FROM precarga WHERE proceso_id=? AND punto=?').bind(p.id, punto).first();
  if (pre && String(pre.texto || '').trim()) {
    const prev = await env.DB.prepare('SELECT checklist FROM respuestas WHERE encuestado_id=? AND proceso_id=? AND pregunta=?').bind(e.id, p.id, bloqueId).first();
    const c = leerMatriz(prev && prev.checklist);
    c._vigentes = Object.assign({}, c._vigentes, { [punto]: ahora() });
    await guardarChecklist(env, e, p, bloqueId, c);
    await marcarEnCurso(env, e);
    registrarEventos(env, ctx, [eventoPrimeraRespuesta(e, p.id, bloqueId)]);
    return { ok: true, vigente: true, checklist: c };
  }
  if (!PUNTO_CAMPO[punto]) throw new HttpError(400, 'Este punto no tiene información previa que confirmar');
  await validarCampoDeEncuesta(env, e, p, punto);
  await marcarEnCurso(env, e);
  const ev = (await ultimosEventos(env, { proceso_id: p.id }))[p.id];
  return { ok: true, valor: valoresDeProceso(p, leerMatriz(p.matriz), ev)[punto] || null };
}

// Logo del cliente que se muestra en la encuesta (junto a la marca MBC). Vacío lo quita.
async function rutaLogo(env, b) {
  const logo = String(b.logo || '');
  if (logo && !/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(logo)) throw new HttpError(400, 'El logo debe ser una imagen PNG, JPG, WEBP o SVG');
  if (logo.length > 420000) throw new HttpError(413, 'El logo pesa demasiado (máximo 300 KB)');   // 300 KB en base64
  const r = await env.DB.prepare('UPDATE campanas SET logo=? WHERE id=?').bind(logo, b.campana_id).run();
  if (!r.meta || !r.meta.changes) throw new HttpError(404, 'Campaña no encontrada');
  log('logo', { campana: b.campana_id, bytes: logo.length });
  return { ok: true };
}

// Lista de procesos de una persona, armada por el equipo consultor. Quitar solo aplica a procesos que aún no respondió.
async function rutaAsignar(env, b) {
  const e = await env.DB.prepare('SELECT * FROM encuestados WHERE id=?').bind(b.encuestado_id).first();
  if (!e) throw new HttpError(404, 'Persona no encontrada');
  const lista = a => [...new Set((Array.isArray(a) ? a : []).map(x => txt(x, 60)).filter(Boolean))].slice(0, 300);
  const agregar = lista(b.agregar), quitar = lista(b.quitar), restaurar = lista(b.restaurar), desasignar = lista(b.desasignar);
  const agregados = agregar.length ? (await asignarProcesos(env, e, agregar, 'consultor')).length : 0;
  let quitados = 0, conRespuesta = 0;
  // Lo que el equipo asigna pasa a ser «asignado por el equipo» aunque la persona ya lo tuviera por su nombre o lo hubiera elegido.
  if (agregar.length) {
    const st = agregar.map(pid => env.DB.prepare("UPDATE asignaciones SET origen='consultor' WHERE encuestado_id=? AND proceso_id=? AND origen IN ('inventario','encuestado')").bind(e.id, pid));
    for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  }
  // Desasignar quita solo la asignación del equipo: los procesos de su sección siguen en su lista.
  if (desasignar.length) {
    const st = desasignar.map(pid => env.DB.prepare("DELETE FROM asignaciones WHERE encuestado_id=? AND proceso_id=? AND origen='consultor'").bind(e.id, pid));
    for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  }
  if (restaurar.length) {
    const st = restaurar.map(pid => env.DB.prepare("DELETE FROM asignaciones WHERE encuestado_id=? AND proceso_id=? AND origen='excluido'").bind(e.id, pid));
    for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  }
  if (quitar.length) {
    const resp = await env.DB.prepare(`SELECT DISTINCT proceso_id FROM respuestas WHERE encuestado_id=? AND (trim(texto)<>'' OR sistemas<>'[]')`).bind(e.id).all();
    const respondidos = new Set(resp.results.map(x => x.proceso_id));
    const filas = new Map();
    for (let i = 0; i < quitar.length; i += 30) {
      const tanda = quitar.slice(i, i + 30);
      (await env.DB.prepare(`SELECT id, gerencia, seccion, fuente, creado_por FROM procesos WHERE campana_id=? AND id IN (${tanda.map(() => '?').join(',')})`)
        .bind(e.campana_id, ...tanda).all()).results.forEach(p => filas.set(p.id, p));
    }
    const st = [];
    quitar.forEach(pid => {
      if (respondidos.has(pid)) { conRespuesta++; return; }
      const p = filas.get(pid);
      if (!p) return;
      // Uno de su sección aparece solo: para quitarlo se deja anotado como excluido (se puede restaurar).
      if (deSuSeccion(p, e)) {
        st.push(env.DB.prepare(`INSERT INTO asignaciones (encuestado_id, proceso_id, creado, origen) VALUES (?,?,?,'excluido')
          ON CONFLICT(encuestado_id, proceso_id) DO UPDATE SET origen='excluido'`).bind(e.id, pid, ahora()));
      } else {
        st.push(env.DB.prepare('DELETE FROM asignaciones WHERE encuestado_id=? AND proceso_id=?').bind(e.id, pid));
      }
      st.push(env.DB.prepare('DELETE FROM revisiones WHERE encuestado_id=? AND proceso_id=?').bind(e.id, pid));
      st.push(env.DB.prepare('DELETE FROM respuestas WHERE encuestado_id=? AND proceso_id=?').bind(e.id, pid));
      quitados++;
    });
    for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  }
  log('asignar', { campana: e.campana_id, agregados, quitados, restaurados: restaurar.length, desasignados: desasignar.length, con_respuesta: conRespuesta });
  return { ok: true, agregados, quitados, restaurados: restaurar.length, desasignados: desasignar.length, con_respuesta: conRespuesta };
}

// Asigna a cada persona cargada los procesos donde figura con su nombre en el inventario anterior.
async function rutaAsignarInventario(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const [procs, enc] = await Promise.all([
    env.DB.prepare(`SELECT id, personas FROM procesos WHERE campana_id=? AND personas<>'' AND fuera_alcance=0`).bind(camp.id).all(),
    env.DB.prepare('SELECT id, nombre FROM encuestados WHERE campana_id=?').bind(camp.id).all()
  ]);
  const t = ahora(), st = [];
  let personas = 0;
  enc.results.forEach(e => {
    const suyos = procs.results.filter(p => p.personas.split('\n').some(l => mismoNombre(l, e.nombre)));
    if (!suyos.length) return;
    personas++;
    suyos.forEach(p => st.push(env.DB.prepare('INSERT OR IGNORE INTO asignaciones (encuestado_id, proceso_id, creado, origen) VALUES (?,?,?,?)')
      .bind(e.id, p.id, t, 'inventario')));
  });
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  log('asignar_inventario', { campana: camp.id, personas, vinculos: st.length });
  return { ok: true, personas, vinculos: st.length, total_personas: enc.results.length };
}

// ---------------------------------------------------------------- responsables, ventanas, invitación y acceso del cliente
// Alta rápida de responsables (PIC) de una sección, sin enlace personal: entran por el enlace de la sección eligiendo su nombre.
async function rutaEncuestadoAlta(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const lista = Array.isArray(b.personas) ? b.personas.slice(0, 200) : [];
  if (!lista.length) throw new HttpError(400, 'Indica al menos una persona');
  const areas = await areasDeCampana(env, camp.id);
  const canonica = (g, s) => {
    const a = areas.find(x => mismaArea(x.gerencia, g));
    return a ? [a.gerencia, a.secciones.find(x => mismaArea(x, s)) || s] : [g, s];
  };
  const ya = (await env.DB.prepare('SELECT nombre, lower(correo) AS correo, gerencia, seccion FROM encuestados WHERE campana_id=?').bind(camp.id).all()).results;
  const correos = new Set(ya.map(x => x.correo).filter(Boolean));
  const t = ahora(), st = [], creados = [], existentes = [], nuevos = [];
  for (const x of lista) {
    const nombre = txt(x && x.nombre, 150), correo = txt(x && x.correo, 150).toLowerCase();
    const [gerencia, seccion] = canonica(txt(x && x.gerencia, 150), txt(x && x.seccion, 150));
    if (nombre.length < 3 || !gerencia || !seccion) continue;
    if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new HttpError(400, 'El correo de ' + nombre + ' no es válido.');
    const repetida = correo ? correos.has(correo)
      : ya.some(y => mismaArea(y.gerencia, gerencia) && mismaArea(y.seccion, seccion) && normal(y.nombre) === normal(nombre));
    if (repetida) { existentes.push(nombre); continue; }
    if (correo) correos.add(correo);
    ya.push({ nombre, correo, gerencia, seccion });
    const nuevoId = uid();
    st.push(env.DB.prepare('INSERT INTO encuestados (id, campana_id, token, nombre, correo, gerencia, seccion, rol, creado) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(nuevoId, camp.id, tokenNuevo(), nombre, correo, gerencia, seccion, txt(x.rol, 60), t));
    creados.push(nombre); nuevos.push({ id: nuevoId, gerencia, seccion });
  }
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  log('encuestado_alta', { campana: camp.id, creados: creados.length, existentes: existentes.length });
  return { ok: true, creados: creados.length, existentes, nuevos };
}

async function rutaVentana(env, b) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const gerencia = txt(b.gerencia, 150), seccion = txt(b.seccion, 150);
  if (!gerencia || !seccion) throw new HttpError(400, 'Indica la gerencia y la sección');
  const fecha = x => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) && !isNaN(Date.parse(x))) ? x : '';
  const abre = fecha(b.abre), cierra = fecha(b.cierra), mensaje = txt(b.mensaje, 300);
  if (b.abre && !abre) throw new HttpError(400, 'La fecha de apertura no es válida');
  if (b.cierra && !cierra) throw new HttpError(400, 'La fecha de plazo no es válida');
  if (abre && cierra && cierra < abre) throw new HttpError(400, 'El plazo no puede ser anterior a la apertura');
  const previos = (await env.DB.prepare('SELECT gerencia, seccion FROM ventanas WHERE campana_id=?').bind(camp.id).all()).results
    .filter(v => mismaArea(v.gerencia, gerencia) && mismaArea(v.seccion, seccion));
  const st = previos.map(v => env.DB.prepare('DELETE FROM ventanas WHERE campana_id=? AND gerencia=? AND seccion=?').bind(camp.id, v.gerencia, v.seccion));
  if (abre || cierra || mensaje) st.push(env.DB.prepare('INSERT INTO ventanas (campana_id, gerencia, seccion, abre, cierra, mensaje) VALUES (?,?,?,?,?,?)').bind(camp.id, gerencia, seccion, abre, cierra, mensaje));
  if (st.length) await env.DB.batch(st);
  log('ventana', { campana: camp.id, abre: !!abre, cierra: !!cierra });
  return { ok: true, ventana: { gerencia, seccion, abre, cierra, mensaje } };
}

async function rutaInvitacion(env, b) {
  const r = await env.DB.prepare('UPDATE campanas SET invitacion=? WHERE id=?').bind(txt(b.invitacion, 4000), b.campana_id).run();
  if (!r.meta || !r.meta.changes) throw new HttpError(404, 'Campaña no encontrada');
  return { ok: true };
}

// Acceso de la administradora del cliente: un código propio por campaña (solo lectura). Renovarlo o desactivarlo lo invalida al instante.
async function rutaClienteAcceso(env, b) {
  const camp = await env.DB.prepare('SELECT id, nombre, cliente, codigo_cliente, cliente_activo, cliente_ultimo, cliente_alias FROM campanas WHERE id=?').bind(b.campana_id).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  const accion = String(b.accion || '');
  if (!['generar', 'renovar', 'desactivar', 'definir'].includes(accion)) throw new HttpError(400, 'Acción inválida');
  let codigo = camp.codigo_cliente || '', activo = camp.cliente_activo ? 1 : 0, alias = camp.cliente_alias || '';
  // Nombre de la dirección (cosmético): solo letras minúsculas, números y guiones. Vacío = dirección genérica.
  if (b.alias !== undefined) {
    alias = String(b.alias || '').trim().toLowerCase();
    if (alias && !/^[a-z0-9-]{2,30}$/.test(alias)) throw new HttpError(400, 'El nombre de la dirección debe tener de 2 a 30 caracteres: solo letras minúsculas, números y guiones.');
  }
  if (accion === 'desactivar') activo = 0;
  else if (accion === 'definir') {
    // La clave la elige el consultor: debe ser difícil de adivinar y única entre campañas (es lo que identifica la campaña).
    const k = String(b.codigo || '').trim();
    if (k.length < 8 || k.length > 40) throw new HttpError(400, 'La clave debe tener de 8 a 40 caracteres.');
    if (!/^[A-Za-z0-9._\-!@#$%&*+=]+$/.test(k)) throw new HttpError(400, 'La clave solo puede llevar letras, números y estos signos: . _ - ! @ # $ % & * + =');
    if (!/[A-Za-z]/.test(k) || !/\d/.test(k)) throw new HttpError(400, 'La clave debe combinar letras y números.');
    const sin = x => normal(x).replace(/[^a-z0-9]/g, '');
    const n = sin(k);
    if (/^(.)\1+$/.test(n) || /(password|contrasena|123456|qwerty|abcdef)/.test(n)) throw new HttpError(400, 'Esa clave es demasiado fácil de adivinar: elige otra.');
    if ((sin(camp.cliente).length > 3 && n.includes(sin(camp.cliente))) || (sin(camp.nombre).length > 3 && n.includes(sin(camp.nombre)))) throw new HttpError(400, 'La clave no debe contener el nombre del cliente ni de la campaña.');
    if (igualSeguro(k, (env.ADMIN_CODE || '').trim())) throw new HttpError(400, 'Esa clave no se puede usar.');
    const otra = await env.DB.prepare('SELECT id FROM campanas WHERE codigo_cliente=? AND id<>?').bind(k, camp.id).first();
    if (otra) throw new HttpError(409, 'Esa clave ya está en uso en otra campaña: elige otra.');
    if (await env.DB.prepare('SELECT id FROM supervisores WHERE clave_hash=?').bind(await hashClaveSup(k)).first()) throw new HttpError(409, 'Esa clave ya está en uso: elige otra.');
    codigo = k; activo = 1;
  } else { if (accion === 'renovar' || !codigo) codigo = tokenNuevo().slice(0, 14); activo = 1; }
  await env.DB.prepare('UPDATE campanas SET codigo_cliente=?, cliente_activo=?, cliente_alias=? WHERE id=?').bind(codigo, activo, alias, camp.id).run();
  log('cliente_acceso', { campana: camp.id, accion });
  return { ok: true, codigo, activo, alias, ultimo: camp.cliente_ultimo || '' };
}


// Quién entra con la clave del encabezado: el administrador del cliente (clave de la campaña) o un Supervisor (clave propia).
// Las claves incorrectas se cuentan por IP: pasado el límite se bloquea unos minutos.
async function actorCliente(env, req) {
  const ip = (req.headers.get('cf-connecting-ip') || 'sin-ip').slice(0, 60), k = (req.headers.get('x-client-code') || '').trim();
  const ventana = Math.floor(Date.now() / 600000), limite = Number(env.LIMITE_INTENTOS) || 15;
  const fila = await env.DB.prepare('SELECT n FROM login_intentos WHERE ip=? AND ventana=?').bind(ip, ventana).first();
  if (fila && fila.n >= limite) throw new HttpError(429, 'Demasiados intentos con una clave incorrecta. Espera unos minutos y vuelve a intentar.');
  let camp = null, sup = null;
  if (k.length >= 8) {
    camp = await env.DB.prepare('SELECT * FROM campanas WHERE codigo_cliente=? AND cliente_activo=1').bind(k).first();
    if (camp && !igualSeguro(k, camp.codigo_cliente)) camp = null;
    if (!camp) {
      sup = await env.DB.prepare('SELECT s.* FROM supervisores s JOIN campanas c ON c.id=s.campana_id WHERE s.clave_hash=? AND s.activo=1 AND c.cliente_activo=1').bind(await hashClaveSup(k)).first();
      if (sup) camp = await env.DB.prepare('SELECT * FROM campanas WHERE id=?').bind(sup.campana_id).first();
    }
  }
  if (!camp) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO login_intentos (ip, ventana, n) VALUES (?,?,1) ON CONFLICT(ip, ventana) DO UPDATE SET n=n+1').bind(ip, ventana),
      env.DB.prepare('DELETE FROM login_intentos WHERE ventana < ?').bind(ventana - 6)
    ]);
    throw new HttpError(401, 'Código de acceso incorrecto o desactivado');
  }
  return sup ? { camp, rol: 'supervisor', sup, nombre: sup.nombre } : { camp, rol: 'cliente', sup: null, nombre: 'Administrador del cliente' };
}
function soloAdminCliente(actor) {
  if (actor.rol !== 'cliente') throw new HttpError(403, 'Esta acción es solo del administrador del cliente.');
}


// Personas que el Supervisor ve: las de sus secciones, las que tienen asignado un proceso suyo o ya trabajan en uno. null = todas.
async function personasVisibles(env, camp, amb) {
  if (amb.secs === null) return null;
  const q = sql => env.DB.prepare(sql).bind(camp.id).all().then(r => r.results);
  const [enc, asig, revs] = await Promise.all([
    q('SELECT id, gerencia, seccion FROM encuestados WHERE campana_id=?'),
    q('SELECT a.encuestado_id, a.proceso_id FROM asignaciones a JOIN encuestados e ON e.id=a.encuestado_id WHERE e.campana_id=?'),
    q('SELECT r.encuestado_id, r.proceso_id FROM revisiones r JOIN encuestados e ON e.id=r.encuestado_id WHERE e.campana_id=?')
  ]);
  const vis = new Set(enc.filter(e => enSecs(amb, e.gerencia, e.seccion)).map(e => e.id));
  asig.concat(revs).forEach(x => { if (amb.procs.has(x.proceso_id)) vis.add(x.encuestado_id); });
  return vis;
}

async function registrarDelegaciones(env, camp, actor, encId, pids) {
  if (!pids.length) return 0;
  const ya = new Set();
  for (let i = 0; i < pids.length; i += 30) {
    const tanda = pids.slice(i, i + 30);
    (await env.DB.prepare(`SELECT proceso_id FROM delegaciones WHERE encuestado_id=? AND activa=1 AND proceso_id IN (${tanda.map(() => '?').join(',')})`).bind(encId, ...tanda).all())
      .results.forEach(r => ya.add(r.proceso_id));
  }
  const t = ahora(), st = pids.filter(pid => !ya.has(pid)).map(pid => env.DB.prepare('INSERT INTO delegaciones (id, campana_id, encuestado_id, proceso_id, actor_tipo, actor_id, actor_nombre, creado) VALUES (?,?,?,?,?,?,?,?)')
    .bind(uid(), camp.id, encId, pid, actor.rol, actor.sup ? actor.sup.id : '', actor.nombre, t));
  for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  return st.length;
}


// Volcado para el panel del cliente: avance, personas y procesos. NUNCA incluye lo que respondieron las personas (ni transcripciones),
// el análisis de la IA, la matriz, el texto de la precarga, los correos ni los enlaces personales. Los textos se reemplazan por una marca
// («•») para que el panel sepa si hay respuesta sin ver su contenido. Un Supervisor recibe solo lo que cae en su alcance.
async function rutaClienteCampana(env, actor, recarga, ctx) {
  const camp = actor.camp;
  const q = sql => env.DB.prepare(sql).bind(camp.id).all().then(r => r.results);
  let [encuestados, procesos, revisiones, respuestas, asignaciones, precarga, ventanas] = await Promise.all([
    q('SELECT id, nombre, rol, gerencia, seccion, estado, actualizado, origen, creado FROM encuestados WHERE campana_id=? ORDER BY gerencia, seccion, nombre'),
    q('SELECT id, codigo, gerencia, seccion, macroproceso, proceso, subproceso, fuente, creado_por, fuera_alcance, validacion, validado_por, validado_en FROM procesos WHERE campana_id=? ORDER BY gerencia, seccion, orden, macroproceso, proceso, subproceso'),
    q('SELECT r.encuestado_id, r.proceso_id, r.estado FROM revisiones r JOIN encuestados e ON e.id=r.encuestado_id WHERE e.campana_id=?'),
    q('SELECT r.encuestado_id, r.proceso_id, r.pregunta, r.texto, r.sistemas, r.checklist, r.actualizado FROM respuestas r JOIN encuestados e ON e.id=r.encuestado_id WHERE e.campana_id=?'),
    q('SELECT a.encuestado_id, a.proceso_id, a.origen FROM asignaciones a JOIN encuestados e ON e.id=a.encuestado_id WHERE e.campana_id=?'),
    q('SELECT pc.proceso_id, pc.bloque, pc.punto FROM precarga pc JOIN procesos p ON p.id=pc.proceso_id WHERE p.campana_id=?'),
    q('SELECT gerencia, seccion, abre, cierra, mensaje FROM ventanas WHERE campana_id=?')
  ]);
  // Esqueleto (hoja «Gerencias» de la plantilla): secciones que aún no tienen procesos ni personas también se ven en el panel.
  let estructura = await leerEstructura(env, camp.id);
  if (actor.rol === 'supervisor') {
    const amb = await ambitoDe(env, actor), vis = await personasVisibles(env, camp, amb);
    const veo = x => amb.procs.has(x.proceso_id) && vis.has(x.encuestado_id);
    procesos = procesos.filter(x => amb.procs.has(x.id));
    encuestados = encuestados.filter(x => vis.has(x.id));
    revisiones = revisiones.filter(veo); respuestas = respuestas.filter(veo); asignaciones = asignaciones.filter(veo);
    precarga = precarga.filter(x => amb.procs.has(x.proceso_id));
    ventanas = ventanas.filter(v => enSecs(amb, v.gerencia, v.seccion) || (!v.seccion && amb.filas.some(p => mismaArea(p.gerencia, v.gerencia))));
    estructura = estructura.filter(f => f.seccion && enSecs(amb, f.gerencia, f.seccion));
  }
  const limpias = respuestas.map(r => {
    const ck = leerMatriz(r.checklist), sano = {};
    Object.keys(ck).forEach(k => { if (k[0] !== '_' && ck[k]) sano[k] = { estado: ck[k].estado, fuente: ck[k].fuente }; });   // sin la evidencia (cita de la persona)
    return { encuestado_id: r.encuestado_id, proceso_id: r.proceso_id, pregunta: r.pregunta, actualizado: r.actualizado,
      texto: String(r.texto || '').trim() ? '•' : '', sistemas: (r.sistemas && r.sistemas !== '[]') ? ['•'] : [], checklist: sano };
  });
  if (!recarga) {   // volver a pedir el volcado tras agregar o asignar no es un ingreso nuevo
    if (actor.rol === 'supervisor') {
      await env.DB.prepare('UPDATE supervisores SET ultimo=? WHERE id=?').bind(ahora(), actor.sup.id).run();
      registrarEventos(env, ctx, eventosGerenteIngreso(camp.id, actor));   // embudo paso 2: abrió (una vez) y entró (cada ingreso; las recargas no cuentan)
    }
    else await env.DB.prepare('UPDATE campanas SET cliente_ultimo=? WHERE id=?').bind(ahora(), camp.id).run();
    log('cliente_ingreso', { campana: camp.id, rol: actor.rol });
  }
  return { ok: true, rol: actor.rol, yo: { nombre: actor.nombre },
    supervisores: actor.rol === 'cliente' ? await listaSupervisores(env, camp.id) : undefined,
    campana: { id: camp.id, nombre: camp.nombre, cliente: camp.cliente, logo: camp.logo || '', creada: camp.creada,
      codigo_publico: camp.codigo_publico || '', abierta: camp.abierta ? 1 : 0, invitacion: camp.invitacion || '' },
    encuestados, procesos, revisiones, respuestas: limpias, asignaciones, precarga, ventanas, estructura, estructurado: [], sistemas: [], bloques: BLOQUES, generado: ahora() };
}

// Funnel de trazabilidad del llenado (botón de Matriz y validación y su Excel). Solo administración MBC: el panel del cliente no lo trae.
async function rutaAdminFunnel(env, url) {
  const camp = await env.DB.prepare('SELECT id, nombre FROM campanas WHERE id=?').bind(txt(url.searchParams.get('campana_id'), 60)).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  return calcularFunnel(env, camp, BLOQUES);
}

// Datos del reporte de avance por gerencia (botón «Reporte por gerencia» de Matriz y validación). Solo administración MBC.
// Reasignación de procesos y gestión de gerencias (HU 15/12/2026). Solo /a/* (administrador MBC): ni la encuesta ni el panel del cliente llegan aquí (CA-28).
async function campanaReasignacion(env, id) {
  const camp = await env.DB.prepare('SELECT id, nombre FROM campanas WHERE id=?').bind(txt(id, 60)).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  return camp;
}
async function rutaReasignacion(env, ruta, url, b) {
  const camp = await campanaReasignacion(env, b ? b.campana_id : url.searchParams.get('campana_id'));
  switch (ruta) {
    case 'GET /a/reasignacion/catalogo': return REASIG.catalogo(env, camp, BLOQUES);
    case 'GET /a/reasignacion/vista-previa': return REASIG.vistaPrevia(env, camp, BLOQUES);
    case 'POST /a/reasignacion/aplicar': return REASIG.aplicar(env, camp, BLOQUES);
    case 'GET /a/reasignacion/stoppers': return { ok: true, stoppers: await REASIG.listarStoppers(env, camp.id, url.searchParams.get('estado')) };
    case 'POST /a/reasignacion/stoppers/resolver': return REASIG.resolverStoppers(env, camp, BLOQUES, b);
    case 'POST /a/reasignacion/mover': return REASIG.moverProcesos(env, camp, BLOQUES, b);
    case 'POST /a/reasignacion/liberar': return REASIG.liberarProcesos(env, camp, b);
    case 'POST /a/reasignacion/deshacer': return REASIG.deshacer(env, camp, b);
    case 'POST /a/reasignacion/renombrar': return REASIG.renombrar(env, camp, BLOQUES, b);
    case 'GET /a/reasignacion/bitacora': return REASIG.bitacora(env, camp, BLOQUES, Object.fromEntries(url.searchParams));
  }
  throw new HttpError(404, 'Ruta no encontrada');
}

async function rutaAdminReporteGerencias(env, url) {
  const camp = await env.DB.prepare('SELECT id, nombre FROM campanas WHERE id=?').bind(txt(url.searchParams.get('campana_id'), 60)).first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  return calcularReporteGerencias(env, camp, BLOQUES);
}

// ---------------------------------------------------------------- escritura acotada del panel del cliente
// Administrador del cliente: agregar responsables a una sección que YA existe, asignar («delegar») procesos, pedir enlaces y activar el enlace abierto.
// Supervisor: lo mismo, pero solo dentro de su alcance, sin el enlace abierto y sin gestionar supervisores. Nadie ve respuestas ni toca matriz,
// validación, fechas o accesos. Toda delegación y toda acción relevante queda registrada con quién la hizo.
async function rutaClientePersonas(env, actor, b, ctx) {
  const camp = actor.camp, amb = await ambitoDe(env, actor);
  const lista = (Array.isArray(b.personas) ? b.personas : []).slice(0, 50);
  if (!lista.length) throw new HttpError(400, 'Indica al menos una persona');
  const areas = await areasDeCampana(env, camp.id);
  lista.forEach(x => {
    const g = txt(x && x.gerencia, 150), sec = txt(x && x.seccion, 150), a = areas.find(y => mismaArea(y.gerencia, g));
    if (!a || !a.secciones.some(z => mismaArea(z, sec))) throw new HttpError(400, 'La sección indicada no existe en el mapa de procesos.');
    if (!enSecs(amb, g, sec)) throw new HttpError(403, 'Esa sección no está dentro de tu alcance.');
  });
  await guardarCambio(env, actor, BLOQUES, 2, false, false);   // con la aprobación final dada no se agregan personas
  const r = await rutaEncuestadoAlta(env, { campana_id: camp.id, personas: lista });
  let asignados = 0;
  // Responsable de la sección: queda asignado a todos los procesos vigentes de esa sección (los que estén en su alcance).
  if (b.asignar_seccion && r.nuevos.length) {
    const procs = (await env.DB.prepare('SELECT id, gerencia, seccion FROM procesos WHERE campana_id=? AND fuera_alcance=0').bind(camp.id).all()).results;
    for (const n of r.nuevos) {
      const ids = procs.filter(p => amb.procs.has(p.id) && mismaArea(p.gerencia, n.gerencia) && mismaArea(p.seccion, n.seccion)).map(p => p.id);
      if (!ids.length) continue;
      const hechos = await asignarProcesos(env, { id: n.id, campana_id: camp.id }, ids, 'consultor');
      asignados += hechos.length;
      await registrarDelegaciones(env, camp, actor, n.id, hechos.map(p => p.id));
      if (hechos.length) registrarEventos(env, ctx, [eventoDelegados(camp.id, actor, n, hechos.length)]);
    }
  }
  registrarEventos(env, ctx, eventosPersonasAgregadas(camp.id, actor, r.nuevos));
  if (r.creados) await registrarAccion(env, camp.id, actor, 'personas_agregadas', { personas: r.creados, asignados });
  log('cliente_personas', { campana: camp.id, rol: actor.rol, creados: r.creados, asignados });
  return { ok: true, creados: r.creados, existentes: r.existentes, asignados, nuevos: r.nuevos.map(n => n.id) };
}

async function rutaClienteAsignar(env, actor, b, ctx) {
  const camp = actor.camp, amb = await ambitoDe(env, actor), vis = await personasVisibles(env, camp, amb);
  const e = await env.DB.prepare('SELECT id, nombre, gerencia, seccion FROM encuestados WHERE id=? AND campana_id=?').bind(txt(b.encuestado_id, 60), camp.id).first();
  if (!e || (vis && !vis.has(e.id))) throw new HttpError(404, 'Persona no encontrada');
  const lista = a => [...new Set((Array.isArray(a) ? a : []).map(x => txt(x, 60)).filter(Boolean))].slice(0, 300);
  const agregar = lista(b.agregar), desasignar = lista(b.desasignar);
  if (actor.rol === 'supervisor' && agregar.concat(desasignar).some(id => !amb.procs.has(id))) throw new HttpError(403, 'Ese proceso no está habilitado para ti.');
  const asignadosDe = async () => new Set((await env.DB.prepare("SELECT proceso_id FROM asignaciones WHERE encuestado_id=? AND origen='consultor'").bind(e.id).all()).results.map(r => r.proceso_id));
  await guardarCambio(env, actor, BLOQUES, 2, b.forzar === true, desasignar.length > 0);   // quitar responsables puede invalidar los pasos siguientes
  const antes = await asignadosDe();
  // Solo agregar o desasignar lo que el equipo asigna: quitar/restaurar borran respuestas y quedan para el consultor.
  const r = await rutaAsignar(env, { encuestado_id: e.id, agregar, desasignar });
  const despues = await asignadosDe();
  const nuevos = agregar.filter(id => despues.has(id) && !antes.has(id));
  const quitadas = desasignar.filter(id => antes.has(id) && !despues.has(id));
  await registrarDelegaciones(env, camp, actor, e.id, nuevos);
  if (quitadas.length) {
    const t = ahora();
    const st = quitadas.map(pid => env.DB.prepare("UPDATE delegaciones SET activa=0, quitada=?, quitada_por=? WHERE encuestado_id=? AND proceso_id=? AND activa=1").bind(t, actor.nombre, e.id, pid));
    for (let i = 0; i < st.length; i += 90) await env.DB.batch(st.slice(i, i + 90));
  }
  if (nuevos.length) registrarEventos(env, ctx, [eventoDelegados(camp.id, actor, e, nuevos.length)]);
  if (nuevos.length) await registrarAccion(env, camp.id, actor, 'delegar', { persona: e.nombre, persona_id: e.id, procesos: nuevos.length });
  if (quitadas.length) await registrarAccion(env, camp.id, actor, 'quitar_delegacion', { persona: e.nombre, persona_id: e.id, procesos: quitadas.length });
  log('cliente_asignar', { campana: camp.id, rol: actor.rol, agregados: r.agregados, desasignados: r.desasignados });
  return { ok: true, agregados: r.agregados, desasignados: r.desasignados, nuevos, quitadas };
}

async function rutaClienteEnlaces(env, actor, b, ctx) {
  const camp = actor.camp, vis = await personasVisibles(env, camp, await ambitoDe(env, actor));
  const ids = [...new Set((Array.isArray(b.encuestado_ids) ? b.encuestado_ids : []).map(x => txt(x, 60)).filter(Boolean))].slice(0, 300);
  const enlaces = [], destinos = [];
  for (let i = 0; i < ids.length; i += 30) {
    const tanda = ids.slice(i, i + 30);
    (await env.DB.prepare(`SELECT id, nombre, correo, gerencia, seccion FROM encuestados WHERE campana_id=? AND id IN (${tanda.map(() => '?').join(',')})`).bind(camp.id, ...tanda).all())
      .results.forEach(r => { if (!vis || vis.has(r.id)) { enlaces.push({ id: r.id, nombre: r.nombre, correo: r.correo || '' }); destinos.push(r); } });   // sin token: se entra por el enlace de la sección con nombre y PIN
  }
  const para = b.para === 'correo' ? 'correo' : 'enlace';
  if (enlaces.length) await registrarAccion(env, camp.id, actor, para === 'correo' ? 'correo_generado' : 'enlace_copiado', { personas: enlaces.length });
  registrarEventos(env, ctx, eventosEnlaceCompartido(camp.id, actor, destinos, para));   // embudo: un evento por persona destinataria
  log('cliente_enlaces', { campana: camp.id, rol: actor.rol, enlaces: enlaces.length });
  return { ok: true, enlaces };
}

async function rutaClienteEnlaceAbierto(env, actor) {
  soloAdminCliente(actor);
  const r = await rutaEnlace(env, { campana_id: actor.camp.id, abierta: true });   // solo activar: no regenera el código ni cambia el dominio
  await registrarAccion(env, actor.camp.id, actor, 'enlace_abierto_activado', {});
  return { ok: true, codigo_publico: r.codigo_publico, abierta: r.abierta };
}



// ---- Trazabilidad: lo que hicieron los Supervisores (y el administrador del cliente), visible para el administrador y para el consultor.
async function trazabilidad(env, campId) {
  const [delegaciones, acciones, supervisores] = await Promise.all([
    env.DB.prepare(`SELECT d.id, d.creado, d.actor_tipo, d.actor_id, d.actor_nombre, d.activa, d.quitada, d.quitada_por, d.encuestado_id, d.proceso_id,
        e.nombre AS persona, e.gerencia, e.seccion, p.codigo, p.macroproceso, p.proceso, p.subproceso
      FROM delegaciones d LEFT JOIN encuestados e ON e.id=d.encuestado_id LEFT JOIN procesos p ON p.id=d.proceso_id
      WHERE d.campana_id=? ORDER BY d.creado DESC LIMIT 2000`).bind(campId).all().then(r => r.results),
    env.DB.prepare('SELECT id, actor_tipo, actor_id, actor_nombre, accion, detalle, creado FROM acciones WHERE campana_id=? ORDER BY creado DESC LIMIT 300').bind(campId).all().then(r => r.results),
    listaSupervisores(env, campId)
  ]);
  return { ok: true, delegaciones, acciones, supervisores };
}
async function rutaTrazabilidadAdmin(env, url) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(url.searchParams.get('id') || '').first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  return trazabilidad(env, camp.id);
}

async function rutaFlujoAdminCampana(env, url) {
  const camp = await env.DB.prepare('SELECT id FROM campanas WHERE id=?').bind(url.searchParams.get('id') || '').first();
  if (!camp) throw new HttpError(404, 'Campaña no encontrada');
  return rutaFlujoAdmin(env, camp, BLOQUES);
}

function estadoServicio(env) {
  const ia = (env.ANTHROPIC_API_KEY || '').trim() ? 'clave propia' : (env.PROCESSIQ && (env.INTERNAL_CODE || '').trim() ? 'via processiq-api' : 'sin configurar');
  const modelos = { estructurar: iaDe(env, 'estructurar'), revision: iaDe(env, 'revision'), imagen: iaDe(env, 'imagen') };
  return { ok: true, servicio: 'voz-relevamiento-api', ia, modelos, admin: !!(env.ADMIN_CODE || '').trim() };
}

// ---------------------------------------------------------------- router
export default {
  // Tarea programada (wrangler.toml [triggers]): la IA completa la matriz con las respuestas nuevas.
  async scheduled(event, env, ctx) {
    // Tres tareas independientes: si una falla, las otras corren igual; el primer error se relanza al final para que la corrida figure como fallida.
    let fallo = null;
    const tarea = async f => { try { await f(); } catch (err) { log('cron_error', { error: String((err && err.message) || err).slice(0, 200) }); fallo = fallo || err; } };
    await tarea(() => vencerExtracciones(env));
    await tarea(() => completarPendientes(env, ctx));
    await tarea(() => extraerPendientes(env, ctx, { extraerPrecarga: extraerDeDocumento }));
    await tarea(() => fotoDiaria(env, BLOQUES));   // foto diaria del avance (desde las 23:00 de Lima, una vez al día)
    if (fallo) throw fallo;
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const h = cors(req, env);
    const ruta = req.method + ' ' + url.pathname;
    if (req.method === 'OPTIONS') {
      if (!h['Access-Control-Allow-Origin']) log('cors_rechazado', { ruta, origen: req.headers.get('Origin') || '' });
      return new Response(null, { status: h['Access-Control-Allow-Origin'] ? 204 : 403, headers: h });
    }
    try {
      // Público: solo dice que el servicio responde. El detalle (IA, modelos) está en GET /a/health, con código de administración.
      if (ruta === 'GET /health') return json({ ok: true, servicio: 'voz-relevamiento-api' }, 200, h);
      if (!h['Access-Control-Allow-Origin']) throw new HttpError(403, 'Origen no permitido');

      if (ruta === 'GET /r/sesion') return json(await rutaSesion(env, url), 200, h);
      if (ruta === 'GET /r/abierta') return json(await rutaAbierta(env, url, ctx), 200, h);
      if (ruta === 'GET /r/buscar') return json(await rutaBuscar(env, url), 200, h);
      if (ruta === 'POST /r/transcribir') return json(await rutaTranscribir(env, req, url), 200, h);
      if (ruta === 'POST /r/imagen') return json(await rutaImagen(env, req, url, ctx), 200, h);
      if (url.pathname.startsWith('/r/') && req.method === 'POST') {
        const b = await cuerpo(req);
        b._ip = req.headers.get('cf-connecting-ip') || '';   // lo fija el servidor: el cliente no puede falsearlo
        if (url.pathname === '/r/registro') return json(await rutaRegistro(env, b, ctx), 200, h);
        if (url.pathname === '/r/identificar') return json(await rutaIdentificar(env, b, ctx), 200, h);
        if (url.pathname === '/r/elegir') return json(await rutaElegir(env, b), 200, h);
        if (url.pathname === '/r/soltar') return json(await rutaSoltar(env, b), 200, h);
        if (url.pathname === '/r/revision') return json(await rutaRevision(env, b), 200, h);
        if (url.pathname === '/r/proceso') return json(await rutaProcesoNuevo(env, b), 200, h);
        if (url.pathname === '/r/respuesta') return json(await rutaRespuesta(env, b, ctx), 200, h);
        if (url.pathname === '/r/verificar') return json(await rutaVerificar(env, b, ctx), 200, h);
        if (url.pathname === '/r/punto') return json(await rutaPunto(env, b, ctx), 200, h);
        if (url.pathname === '/r/campo') return json(await rutaCampo(env, b, ctx), 200, h);
        if (url.pathname === '/r/confidencial') return json(await rutaConfidencial(env, b, ctx), 200, h);
        if (url.pathname === '/r/enviar') return json(await rutaEnviar(env, b, ctx), 200, h);
      }

      // Panel del cliente (solo lectura, solo su campaña): su propio código; nunca da acceso a /a/.
      if (url.pathname.startsWith('/c/') && req.method === 'GET') {
        const actor = await actorCliente(env, req);
        if (url.pathname === '/c/campana') return json(await rutaClienteCampana(env, actor, url.searchParams.get('recarga') === '1', ctx), 200, h);
        if (url.pathname === '/c/flujo') return json(await rutaFlujo(env, actor, BLOQUES), 200, h);
        if (url.pathname === '/c/flujo/catalogo') return json(await rutaFlujoCatalogo(env, actor, url, BLOQUES), 200, h);
        if (url.pathname === '/c/trazabilidad') { soloAdminCliente(actor); return json(await trazabilidad(env, actor.camp.id), 200, h); }
      }
      if (url.pathname.startsWith('/c/') && req.method === 'POST') {
        const actor = await actorCliente(env, req);
        const b = await cuerpo(req);
        if (url.pathname === '/c/flujo/confirmar') return json(await rutaFlujoConfirmar(env, actor, b, BLOQUES), 200, h);
        if (url.pathname === '/c/flujo/retroceder') return json(await rutaFlujoRetroceder(env, actor, BLOQUES), 200, h);
        if (url.pathname === '/c/flujo/proceso') return json(await rutaFlujoProceso(env, actor, b, BLOQUES), 200, h);
        if (url.pathname === '/c/personas') return json(await rutaClientePersonas(env, actor, b, ctx), 200, h);
        if (url.pathname === '/c/asignar') return json(await rutaClienteAsignar(env, actor, b, ctx), 200, h);
        if (url.pathname === '/c/enlaces') return json(await rutaClienteEnlaces(env, actor, b, ctx), 200, h);
        if (url.pathname === '/c/enlace-abierto') return json(await rutaClienteEnlaceAbierto(env, actor), 200, h);
        if (url.pathname === '/c/supervisores') { soloAdminCliente(actor); return json(await gestionarSupervisores(env, actor.camp, actor, b, ctx), 200, h); }
      }

      if (url.pathname.startsWith('/a/')) {
        await exigirAdmin(req, env);
        if (ruta === 'GET /a/health') return json(estadoServicio(env), 200, h);
        if (ruta === 'GET /a/campanas') return json(await rutaCampanas(env), 200, h);
        if (ruta === 'GET /a/campana') return json(await rutaCampana(env, url), 200, h);
        if (ruta === 'GET /a/campana/flujo') return json(await rutaFlujoAdminCampana(env, url), 200, h);
        if (ruta === 'GET /a/campana/trazabilidad') return json(await rutaTrazabilidadAdmin(env, url), 200, h);
        if (ruta === 'GET /a/campana/borrados') return json(await rutaBorradosForzados(env, url), 200, h);
        if (ruta === 'GET /a/campana/historial') return json(await rutaHistorialMatriz(env, url), 200, h);
        if (ruta === 'GET /a/embudo/funnel') return json(await rutaAdminFunnel(env, url), 200, h);
        if (ruta.startsWith('GET /a/reasignacion/')) return json(await rutaReasignacion(env, ruta, url, null), 200, h);
        if (ruta === 'GET /a/embudo/reporte-gerencias') return json(await rutaAdminReporteGerencias(env, url), 200, { ...h, 'Cache-Control': 'no-store' });   // el reporte es una foto del momento: ni el navegador ni el borde de Cloudflare deben guardarla
        if (ruta === 'GET /a/embudo/export') return await exportarEmbudo(env, url, BLOQUES, h);
        if (ruta === 'GET /a/documentos') return json(await rutaDocumentos(env, url), 200, h);
        if (ruta === 'GET /a/documentos/archivo') return await rutaDocumentoArchivo(env, url, h);
        if (ruta === 'GET /a/documentos/historial') return json(await rutaDocumentoHistorial(env, url), 200, h);
        if (ruta === 'POST /a/documentos') return json(await rutaDocumentoSubir(env, req, url, { leerArchivo: leerArchivoSubido, analizarIA: analizarDocumentoIA, iaLista }, ctx), 200, h);
        if (ruta === 'POST /a/precarga/extraer') return json(await rutaPrecargaExtraer(env, req, url, ctx), 200, h);
        if (req.method === 'POST') {
          const b = await cuerpo(req);
          if (url.pathname.startsWith('/a/reasignacion/')) return json(await rutaReasignacion(env, ruta, url, b), 200, h);
          if (url.pathname === '/a/flujo/reabrir') return json(await rutaFlujoReabrir(env, b), 200, h);
          if (url.pathname === '/a/campana') return json(await rutaCampanaNueva(env, b), 200, h);
          if (url.pathname === '/a/campana/glosario') return json(await rutaGlosario(env, b), 200, h);
          if (url.pathname === '/a/campana/sistemas') return json(await rutaSistemas(env, b), 200, h);
          if (url.pathname === '/a/campana/logo') return json(await rutaLogo(env, b), 200, h);
          if (url.pathname === '/a/campana/ia') return json(await rutaCampanaIA(env, b), 200, h);
          if (url.pathname === '/a/campana/estandares') return json(await rutaEstandares(env, b), 200, h);
          if (url.pathname === '/a/estandares/probar') return json(await rutaEstandaresProbar(env, b, ctx), 200, h);
          if (url.pathname === '/a/documentos/gerencia') return json(await rutaDocumentoGerencia(env, b), 200, h);
          if (url.pathname === '/a/documentos/borrar') return json(await rutaDocumentoBorrar(env, b), 200, h);
          if (url.pathname === '/a/documentos/analizar') return json(await rutaDocumentoAnalizar(env, b, ctx, { analizarIA: analizarDocumentoIA }), 200, h);
          if (url.pathname === '/a/documentos/procesos') return json(await rutaDocumentoProcesos(env, b, ctx, { extraerPrecarga: extraerDeDocumento }), 200, h);
          if (url.pathname === '/a/documentos/extraer') return json(await rutaDocumentoExtraer(env, b, ctx, { extraerPrecarga: extraerDeDocumento }), 200, h);
          if (url.pathname === '/a/precarga/borrador') return json(await rutaPrecargaBorrador(env, b, { aplicarPrecarga }), 200, h);
          if (url.pathname === '/a/campana/umbral') return json(await rutaUmbral(env, b), 200, h);
          if (url.pathname === '/a/precarga') return json(await rutaPrecarga(env, b), 200, h);
          if (url.pathname === '/a/encuestado') return json(await rutaEncuestadoAlta(env, b), 200, h);
          if (url.pathname === '/a/persona/perfil') return json(await rutaPersonaPerfil(env, b, ctx), 200, h);
          if (url.pathname === '/a/usuario') return json(await rutaUsuario(env, b, ctx), 200, h);
          if (url.pathname === '/a/personas/claves') return json(await rutaClavesPerfiles(env, b, ctx), 200, h);
          if (url.pathname === '/a/ventana') return json(await rutaVentana(env, b), 200, h);
          if (url.pathname === '/a/campana/invitacion') return json(await rutaInvitacion(env, b), 200, h);
          if (url.pathname === '/a/campana/cliente') return json(await rutaClienteAcceso(env, b), 200, h);
          if (url.pathname === '/a/asignar') return json(await rutaAsignar(env, b), 200, h);
          if (url.pathname === '/a/asignar-por-inventario') return json(await rutaAsignarInventario(env, b), 200, h);
          if (url.pathname === '/a/enlace') return json(await rutaEnlace(env, b), 200, h);
          if (url.pathname === '/a/importar') return json(await rutaImportar(env, b, ctx), 200, h);
          if (url.pathname === '/a/proceso') return json(await rutaProcesoAdmin(env, b), 200, h);
          if (url.pathname === '/a/proceso/borrar') return json(await rutaProcesoBorrar(env, b), 200, h);
          if (url.pathname === '/a/proceso/mover') return json(await rutaProcesoMover(env, b), 200, h);
          if (url.pathname === '/a/proceso/borrar-grupo') return json(await rutaProcesoBorrarGrupo(env, b), 200, h);
          if (url.pathname === '/a/estructura/crear') return json(await rutaEstructuraCrear(env, b), 200, h);
          if (url.pathname === '/a/estructura/eliminar') return json(await rutaEstructuraEliminar(env, b), 200, h);
          if (url.pathname === '/a/proceso/renombrar') return json(await rutaProcesoRenombrar(env, b), 200, h);
          if (url.pathname === '/a/entrevista') return json(await rutaEntrevista(env, b), 200, h);
          if (url.pathname === '/a/fuera-alcance') return json(await rutaFueraAlcance(env, b), 200, h);
          if (url.pathname === '/a/matriz') return json(await rutaMatriz(env, b), 200, h);
          if (url.pathname === '/a/validacion') return json(await rutaValidacion(env, b), 200, h);
          if (url.pathname === '/a/encuestado/borrar') return json(await rutaEncuestadoBorrar(env, b), 200, h);
          if (url.pathname === '/a/encuestado/pin') return json(await rutaEncuestadoPin(env, b), 200, h);
          if (url.pathname === '/a/campana/renovar-accesos') return json(await rutaRenovarAccesos(env, b), 200, h);
          if (url.pathname === '/a/respuesta/borrar') return json(await rutaRespuestaBorrar(env, b), 200, h);
          if (url.pathname === '/a/estructurar') return json(await rutaEstructurar(env, b, ctx), 200, h);
          if (url.pathname === '/a/embudo/backfill') return json(await backfillEmbudo(env, b.campana_id, BLOQUES), 200, h);
          if (url.pathname === '/a/embudo/marcar-enviado') return json(await rutaMarcarEnviado(env, b, ctx), 200, h);
          if (url.pathname === '/a/borrar-campana') return json(await rutaBorrarCampana(env, b), 200, h);
        }
      }
      throw new HttpError(404, 'Ruta no encontrada');
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (!(err instanceof HttpError)) console.error(err);
      // Cada rechazo queda en Workers Logs con lo necesario para diagnosticar (sin datos personales):
      // así se ve si un enlace llega con token inválido, desde un origen no permitido o con una campaña cerrada.
      log('error', { ruta, status, error: err instanceof HttpError ? err.message : String(err && err.message || err),
        origen: req.headers.get('Origin') || '', k: mascara(url.searchParams.get('k')), c: mascara(url.searchParams.get('c')) });
      return json(Object.assign({ ok: false, error: err instanceof HttpError ? err.message : 'Error interno' }, err instanceof HttpError ? err.extra : {}), status, h);
    }
  }
};
