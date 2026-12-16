-- Voz MBC · Relevamiento de procesos — base D1 (voz-relevamiento)
-- Base nueva: npx wrangler d1 execute voz-relevamiento --remote --file=schema.sql   (trae TODO el estado actual, hasta la migración 022:
--   NO apliques después las migraciones 002 a 022, que solo sirven para actualizar una base que ya existía).
-- Base existente: aplicar, en orden, las migraciones posteriores a la última que ya tiene (migracion-NNN.sql).
-- El audio NUNCA se guarda: solo el texto que el encuestado revisa y confirma.

CREATE TABLE IF NOT EXISTS campanas (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  cliente TEXT NOT NULL,
  glosario TEXT NOT NULL DEFAULT '',   -- términos para mejorar la transcripción (siglas, sistemas, marcas)
  creada TEXT NOT NULL,
  codigo_publico TEXT,                 -- código del enlace abierto (?c=)
  abierta INTEGER NOT NULL DEFAULT 0,  -- 1 = el enlace abierto acepta registros
  dominio TEXT NOT NULL DEFAULT '',    -- dominio de correo exigido al registrarse (opcional)
  logo TEXT NOT NULL DEFAULT '',       -- logo del cliente (data URI) que se muestra en la encuesta
  ia_auto INTEGER NOT NULL DEFAULT 1,  -- 1 = la tarea programada completa la matriz con la IA
  umbral_confianza REAL NOT NULL DEFAULT 0.7,  -- bajo este valor, la clasificación de un documento se resalta como de baja confianza (migracion-019.sql)
  estandares TEXT NOT NULL DEFAULT '',  -- glosario de estándares (TPS, Toyota Way, ISO…); vacío = el glosario base del Worker
  codigo_cliente TEXT,                  -- código de acceso de la administradora del cliente (migracion-011.sql)
  cliente_activo INTEGER NOT NULL DEFAULT 0,
  cliente_ultimo TEXT,                  -- último ingreso del cliente
  invitacion TEXT NOT NULL DEFAULT '',  -- texto de invitación de la campaña (vacío = texto base)
  cliente_alias TEXT NOT NULL DEFAULT '' -- nombre de la dirección del panel del cliente (migracion-012.sql)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_camp_codigo ON campanas(codigo_publico);

CREATE TABLE IF NOT EXISTS encuestados (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  correo TEXT NOT NULL DEFAULT '',
  gerencia TEXT NOT NULL,
  seccion TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT '',        -- líder / soporte
  estado TEXT NOT NULL DEFAULT 'pendiente',  -- pendiente / en_curso / enviado
  actualizado TEXT,
  origen TEXT NOT NULL DEFAULT 'carga',      -- carga (Excel) / abierto (se registró solo)
  creado TEXT,                               -- cuándo se cargó o registró (para medir inactividad)
  pin_hash TEXT NOT NULL DEFAULT '',         -- PIN de 4 dígitos: huella PBKDF2 con sal propia
  pin_sal TEXT NOT NULL DEFAULT '',
  pin_fallos INTEGER NOT NULL DEFAULT 0,
  pin_bloqueo TEXT NOT NULL DEFAULT '',      -- ISO: sin intentos hasta esa hora
  ultimo_acceso TEXT
);
CREATE INDEX IF NOT EXISTS ix_enc_campana ON encuestados(campana_id);
CREATE INDEX IF NOT EXISTS ix_enc_correo ON encuestados(campana_id, correo);

CREATE TABLE IF NOT EXISTS procesos (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  codigo TEXT NOT NULL DEFAULT '',
  gerencia TEXT NOT NULL,
  seccion TEXT NOT NULL,
  macroproceso TEXT NOT NULL DEFAULT '',
  proceso TEXT NOT NULL DEFAULT '',
  subproceso TEXT NOT NULL DEFAULT '',
  descripcion TEXT NOT NULL DEFAULT '',
  fuente TEXT NOT NULL DEFAULT 'inventario',   -- inventario / nuevo (encuestado) / consultor
  creado_por TEXT,                              -- encuestado que lo agregó (si es nuevo)
  orden INTEGER NOT NULL DEFAULT 0,
  matriz TEXT NOT NULL DEFAULT '{}',            -- fila de la matriz (JSON): columnas del inventario del cliente + contrato
  validacion TEXT NOT NULL DEFAULT '',          -- '' / actualizado / validado
  validado_por TEXT NOT NULL DEFAULT '',        -- cargo de quien validó
  validado_en TEXT,
  actualizado_en TEXT,
  entrevista TEXT NOT NULL DEFAULT '',          -- '' (pendiente) / agendada / realizada
  entrevista_fecha TEXT,                        -- AAAA-MM-DD
  entrevistado TEXT NOT NULL DEFAULT '',        -- cargo o persona entrevistada
  fuera_alcance INTEGER NOT NULL DEFAULT 0,     -- 1 = no se levanta en la encuesta (p. ej. compra de bienes y servicios)
  personas TEXT NOT NULL DEFAULT '',            -- nombres del inventario anterior, uno por línea (buscador por persona)
  matriz_ia TEXT NOT NULL DEFAULT '{}',         -- campos de la matriz que llenó la IA: {campo: {estado, en}}
  quitado_por TEXT NOT NULL DEFAULT '',         -- quién quitó el proceso de la lista (migracion-014.sql)
  gerencia_origen TEXT NOT NULL DEFAULT '',     -- gerencia del inventario anterior, nunca se modifica (migracion-028.sql)
  seccion_origen TEXT NOT NULL DEFAULT '',
  fijado INTEGER NOT NULL DEFAULT 0,            -- 1 = movido a mano: la reasignación automática no lo toca
  fijado_con TEXT NOT NULL DEFAULT ''           -- JSON: ids de quienes ya habían completado al fijarlo (una respuesta nueva de otra gerencia abre ST-05)
);
CREATE INDEX IF NOT EXISTS ix_proc_campana ON procesos(campana_id, gerencia, seccion);

-- Lo que cada encuestado dice del proceso precargado: sigue vigente, cambió o ya no se hace.
CREATE TABLE IF NOT EXISTS revisiones (
  encuestado_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  estado TEXT NOT NULL,          -- vigente / cambio / no_participo / no_existe
  comentario TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL,
  PRIMARY KEY (encuestado_id, proceso_id)
);

-- Procesos que una persona eligió con el buscador (pueden ser de cualquier gerencia).
CREATE TABLE IF NOT EXISTS asignaciones (
  encuestado_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  creado TEXT NOT NULL,
  origen TEXT NOT NULL DEFAULT 'encuestado',   -- encuestado (lo eligió) / consultor / inventario (por su nombre)
  PRIMARY KEY (encuestado_id, proceso_id)
);
CREATE INDEX IF NOT EXISTS ix_asig_proceso ON asignaciones(proceso_id);

CREATE TABLE IF NOT EXISTS respuestas (
  encuestado_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  pregunta TEXT NOT NULL,        -- q1..q6 (formato anterior) o el id de un bloque de BLOQUES (b1, b2, bconf, b3)
  texto TEXT NOT NULL DEFAULT '',
  sistemas TEXT NOT NULL DEFAULT '[]',   -- JSON: sistemas del catálogo marcados (q3 o bloque 2)
  checklist TEXT NOT NULL DEFAULT '{}',  -- JSON por punto del bloque: {estado: cubierto/falta/no_aplica, fuente: ia/persona, evidencia}
  datos TEXT NOT NULL DEFAULT '{}',      -- JSON de una pregunta estructurada (bconf: información altamente confidencial; migracion-022.sql)
  actualizado TEXT NOT NULL,
  PRIMARY KEY (encuestado_id, proceso_id, pregunta)
);
CREATE INDEX IF NOT EXISTS ix_resp_proceso ON respuestas(proceso_id);

CREATE TABLE IF NOT EXISTS sistemas (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_sis_campana ON sistemas(campana_id);

-- Resultado de la estructuración con IA, una fila por proceso (se sobrescribe al regenerar).
CREATE TABLE IF NOT EXISTS estructurado (
  proceso_id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  datos TEXT NOT NULL,           -- JSON con campos {valor, estado, evidencia} y preguntas de validación
  modelo TEXT NOT NULL,
  generado TEXT NOT NULL
);

-- Precarga del checklist desde documentos cargados en la consola (2026-10-13). El texto es interno: la encuesta solo recibe qué puntos están cubiertos.
CREATE TABLE IF NOT EXISTS precarga (
  proceso_id TEXT NOT NULL,
  bloque TEXT NOT NULL,
  punto TEXT NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  archivos TEXT NOT NULL DEFAULT '[]',
  creado TEXT NOT NULL,
  actualizado TEXT NOT NULL,
  PRIMARY KEY (proceso_id, punto)
);
CREATE INDEX IF NOT EXISTS ix_precarga_proceso ON precarga(proceso_id);

-- Enlaces por sección (2026-10-16): disponibilidad por fecha de cada sección, texto de invitación y acceso del cliente (solo lectura).
-- (campanas.codigo_cliente / cliente_activo / cliente_ultimo / invitacion: migracion-011.sql, ya incluidas arriba.)
CREATE TABLE IF NOT EXISTS ventanas (
  campana_id TEXT NOT NULL,
  gerencia TEXT NOT NULL,
  seccion TEXT NOT NULL,
  abre TEXT NOT NULL DEFAULT '',
  cierra TEXT NOT NULL DEFAULT '',
  mensaje TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (campana_id, gerencia, seccion)
);

-- Perfil Supervisor, delegaciones, acciones y límite de intentos (migracion-013.sql)
CREATE TABLE IF NOT EXISTS supervisores (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  nombre TEXT NOT NULL,
  correo TEXT NOT NULL DEFAULT '',
  clave_hash TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  alcance TEXT NOT NULL DEFAULT '{"todo":false}',
  creado TEXT NOT NULL,
  ultimo TEXT NOT NULL DEFAULT '',
  perfil TEXT NOT NULL DEFAULT 'gerente',   -- supervisor (su sección) / gerente (su gerencia, con validación final)
  encuestado_id TEXT NOT NULL DEFAULT ''    -- persona a la que se le dio el perfil desde la consola ('' = lo creó el cliente)
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_sup_clave ON supervisores(clave_hash);
CREATE INDEX IF NOT EXISTS ix_sup_camp ON supervisores(campana_id);
CREATE INDEX IF NOT EXISTS ix_sup_enc ON supervisores(encuestado_id);

CREATE TABLE IF NOT EXISTS delegaciones (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  encuestado_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  actor_tipo TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  actor_nombre TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1,
  quitada TEXT NOT NULL DEFAULT '',
  quitada_por TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_del_camp ON delegaciones(campana_id, activa);
CREATE INDEX IF NOT EXISTS ix_del_enc ON delegaciones(encuestado_id, proceso_id);

CREATE TABLE IF NOT EXISTS acciones (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  actor_tipo TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  actor_nombre TEXT NOT NULL DEFAULT '',
  accion TEXT NOT NULL,
  detalle TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_acc_camp ON acciones(campana_id, creado);

CREATE TABLE IF NOT EXISTS login_intentos (
  ip TEXT NOT NULL,
  ventana INTEGER NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, ventana)
);

-- Flujo guiado del Supervisor (migracion-014.sql)
CREATE TABLE IF NOT EXISTS flujo_pasos (
  campana_id TEXT NOT NULL,
  supervisor_id TEXT NOT NULL,
  paso INTEGER NOT NULL,
  confirmado_en TEXT NOT NULL,
  PRIMARY KEY (supervisor_id, paso)
);
CREATE INDEX IF NOT EXISTS ix_flujo_camp ON flujo_pasos(campana_id);
CREATE TABLE IF NOT EXISTS aprobaciones (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  supervisor_id TEXT NOT NULL,
  gerente TEXT NOT NULL DEFAULT '',
  gerencias TEXT NOT NULL DEFAULT '[]',
  procesos INTEGER NOT NULL DEFAULT 0,
  aprobado_en TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1,
  reabierta_en TEXT NOT NULL DEFAULT '',
  reabierta_por TEXT NOT NULL DEFAULT '',
  motivo TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_aprob_camp ON aprobaciones(campana_id, activa);
CREATE INDEX IF NOT EXISTS ix_aprob_sup ON aprobaciones(supervisor_id, activa);

-- Esqueleto Área > Gerencia > Sección (migracion-015.sql)
CREATE TABLE IF NOT EXISTS estructura (
  campana_id TEXT NOT NULL,
  clave TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT '',
  gerencia TEXT NOT NULL,
  seccion TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (campana_id, clave)
);

-- Documentos y su clasificación en procesos (migracion-019.sql); el archivo va a R2 (binding DOCS).
CREATE TABLE IF NOT EXISTS documentos (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT '',            -- extensión: pdf, docx, jpg, png...
  gerencia TEXT NOT NULL,                   -- metadato obligatorio; el administrador puede cambiarlo después
  seccion TEXT NOT NULL DEFAULT '',         -- sección de la gerencia a la que pertenece; '' = toda la gerencia (la IA clasifica solo dentro de ella)
  hash TEXT NOT NULL DEFAULT '',            -- SHA-256 del archivo: evita cargar dos veces el mismo documento en una campaña
  clave_r2 TEXT NOT NULL DEFAULT '',
  tamano INTEGER NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente (de clasificación) | clasificado
  estado_ia TEXT NOT NULL DEFAULT 'sin_analizar', -- sin_analizar | analizando | analizado | error
  confianza_min REAL,                       -- la menor confianza entre las sugerencias vigentes (para priorizar la revisión)
  cargado_por TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL,
  actualizado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_doc_camp ON documentos(campana_id, estado, creado);
CREATE INDEX IF NOT EXISTS ix_doc_ger ON documentos(campana_id, gerencia);
CREATE INDEX IF NOT EXISTS ix_doc_hash ON documentos(campana_id, hash);

-- Historial de asociaciones documento-proceso: no se sobrescribe, lo quitado queda con vigente = 0.
CREATE TABLE IF NOT EXISTS documento_procesos (
  id TEXT PRIMARY KEY,
  documento_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  origen TEXT NOT NULL,                     -- ia | manual
  confianza REAL,                           -- 0 a 1; solo si origen = ia
  confirmado INTEGER NOT NULL DEFAULT 0,
  vigente INTEGER NOT NULL DEFAULT 1,
  actor TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_docproc_doc ON documento_procesos(documento_id, vigente);
CREATE INDEX IF NOT EXISTS ix_docproc_proc ON documento_procesos(proceso_id, vigente, confirmado);

-- Historial de cambios de la matriz (HU03, migración 020): quién cambió qué campo, cuándo y desde dónde.
CREATE TABLE IF NOT EXISTS matriz_historial (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  campo TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'cambio',
  anterior TEXT NOT NULL DEFAULT '',
  nuevo TEXT NOT NULL DEFAULT '',
  origen TEXT NOT NULL,
  actor_rol TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL DEFAULT '',
  actor_nombre TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_mh_proc ON matriz_historial(proceso_id, campo, creado);
CREATE INDEX IF NOT EXISTS ix_mh_camp ON matriz_historial(campana_id, creado);

-- Borradores de precarga extraídos de un documento al confirmar su proceso (migracion-021.sql). Hasta que el administrador los aprueba
-- no llegan a precarga, a la matriz ni a la encuesta.
CREATE TABLE IF NOT EXISTS precarga_borrador (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  documento_id TEXT NOT NULL,
  punto TEXT NOT NULL,
  bloque TEXT NOT NULL DEFAULT '',
  texto TEXT NOT NULL DEFAULT '',
  cita TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'borrador',
  editado INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL,
  actualizado TEXT NOT NULL,
  resuelto_por TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pb_par_punto ON precarga_borrador(documento_id, proceso_id, punto);
CREATE INDEX IF NOT EXISTS ix_pb_proc ON precarga_borrador(proceso_id, estado);
CREATE TABLE IF NOT EXISTS documento_extracciones (
  documento_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente',   -- pendiente | leyendo | procesando | generado | error
  mensaje TEXT NOT NULL DEFAULT '',
  puntos INTEGER NOT NULL DEFAULT 0,
  descartados INTEGER NOT NULL DEFAULT 0,
  motivo TEXT NOT NULL DEFAULT '',
  actualizado TEXT NOT NULL,
  PRIMARY KEY (documento_id, proceso_id)
);
CREATE TABLE IF NOT EXISTS documento_extraccion_historial (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  documento_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  origen TEXT NOT NULL,
  solicitado_por TEXT NOT NULL DEFAULT '',
  inicio TEXT NOT NULL,
  fin TEXT NOT NULL DEFAULT '',
  resultado TEXT NOT NULL DEFAULT 'en_curso',
  mensaje TEXT NOT NULL DEFAULT '',
  puntos INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_dxh_doc ON documento_extraccion_historial(documento_id, proceso_id, inicio);

-- Tope diario de dictado por voz (migracion-025.sql).
CREATE TABLE IF NOT EXISTS uso_ia (
  dia TEXT PRIMARY KEY,              -- AAAA-MM-DD en UTC
  segundos REAL NOT NULL DEFAULT 0,  -- audio enviado a Whisper (cada intento cuenta, también los reintentos)
  llamadas INTEGER NOT NULL DEFAULT 0
);

-- Embudo de puntos de contacto (migracion-026.sql). avance_diario se llena desde el Paquete 2.
CREATE TABLE IF NOT EXISTS eventos (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  tipo TEXT NOT NULL,                       -- catálogo cerrado en src/embudo.js (EVENTOS)
  actor_tipo TEXT NOT NULL DEFAULT '',      -- gerente | supervisor | cliente | persona | admin | anonimo | sistema
  actor_id TEXT NOT NULL DEFAULT '',        -- supervisores.id, encuestados.id o ''
  persona_id TEXT NOT NULL DEFAULT '',      -- persona sobre la que trata el evento (encuestados.id)
  gerencia TEXT NOT NULL DEFAULT '',        -- copia del momento
  seccion TEXT NOT NULL DEFAULT '',
  proceso_id TEXT NOT NULL DEFAULT '',
  canal TEXT NOT NULL DEFAULT '',           -- correo | enlace | invitacion | outlook | copiar | whatsapp | otro
  visitante TEXT NOT NULL DEFAULT '',       -- UUID aleatorio del navegador: solo une una apertura anónima con la persona que luego se identifica
  reconstruido INTEGER NOT NULL DEFAULT 0,  -- 1 = creado por el backfill desde datos anteriores (aproximado)
  clave TEXT,                               -- idempotencia: NULL = evento que se repite
  detalle TEXT NOT NULL DEFAULT '{}',       -- JSON con lista blanca de claves; nunca textos, PIN, claves, tokens ni correos
  creado TEXT NOT NULL                      -- ISO UTC, igual que el resto de tablas
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ev_clave ON eventos(clave);   -- los NULL no chocan entre sí
CREATE INDEX IF NOT EXISTS ix_ev_tipo ON eventos(campana_id, tipo, creado);
CREATE INDEX IF NOT EXISTS ix_ev_persona ON eventos(campana_id, persona_id, tipo, creado);
CREATE INDEX IF NOT EXISTS ix_ev_visitante ON eventos(visitante, tipo, creado) WHERE visitante <> '';

CREATE TABLE IF NOT EXISTS avance_diario (
  campana_id TEXT NOT NULL,
  dia TEXT NOT NULL,                        -- AAAA-MM-DD en hora de Lima (UTC-5, sin horario de verano)
  gerencia TEXT NOT NULL,
  seccion TEXT NOT NULL,
  procesos_vigentes INTEGER NOT NULL DEFAULT 0,      -- procesos con fuera_alcance=0
  procesos_sin_cobertura INTEGER NOT NULL DEFAULT 0, -- estado de cobertura.js
  procesos_en_curso INTEGER NOT NULL DEFAULT 0,
  procesos_respondidos INTEGER NOT NULL DEFAULT 0,
  procesos_no_vigentes INTEGER NOT NULL DEFAULT 0,
  procesos_validados INTEGER NOT NULL DEFAULT 0,     -- procesos.validacion='validado' (lo marca MBC)
  puntos_cubiertos INTEGER NOT NULL DEFAULT 0,       -- suma de cobertura(pid).puntos
  puntos_total INTEGER NOT NULL DEFAULT 0,           -- suma de cobertura(pid).total
  personas INTEGER NOT NULL DEFAULT 0,
  personas_con_acceso INTEGER NOT NULL DEFAULT 0,    -- pin_hash <> ''
  personas_con_respuesta INTEGER NOT NULL DEFAULT 0, -- con al menos una respuesta con contenido
  reconstruido INTEGER NOT NULL DEFAULT 0,           -- 1 = foto inicial tomada al desplegar, no al cierre del día
  generado TEXT NOT NULL,
  PRIMARY KEY (campana_id, dia, gerencia, seccion)
);

-- Borrados forzados del Constructor (migracion-027.sql)
CREATE TABLE IF NOT EXISTS borrados_forzados (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  proceso_id TEXT NOT NULL,
  gerencia TEXT NOT NULL DEFAULT '',
  seccion TEXT NOT NULL DEFAULT '',
  macroproceso TEXT NOT NULL DEFAULT '',
  proceso TEXT NOT NULL DEFAULT '',
  subproceso TEXT NOT NULL DEFAULT '',
  alcance TEXT NOT NULL DEFAULT 'proceso',   -- proceso | grupo (macroproceso o proceso borrado con sus subprocesos)
  motivos TEXT NOT NULL DEFAULT '',          -- validado, precarga, matriz (lo que se perdió)
  nombre_confirmado TEXT NOT NULL DEFAULT '',-- lo que escribió la persona para confirmar
  validacion TEXT NOT NULL DEFAULT '',
  matriz TEXT NOT NULL DEFAULT '{}',         -- copia de la matriz al borrar (permite reconstruirla)
  precarga TEXT NOT NULL DEFAULT '[]',       -- copia de la precarga al borrar: [{punto, texto, archivos}]
  actor_nombre TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_bf_camp ON borrados_forzados(campana_id, creado);

-- Reasignación de procesos y gestión de gerencias (migracion-028.sql)
CREATE TABLE IF NOT EXISTS gerencias_hoja (
  campana_id TEXT NOT NULL,
  gerencia TEXT NOT NULL,
  nombre_hoja TEXT NOT NULL DEFAULT '',      -- nombre de la hoja del Excel (hasta 31 caracteres); '' = se deriva del nombre
  PRIMARY KEY (campana_id, gerencia)
);

CREATE TABLE IF NOT EXISTS stoppers (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  tipo TEXT NOT NULL,                        -- ST-01 … ST-06
  proceso_id TEXT NOT NULL,
  respondedores TEXT NOT NULL DEFAULT '[]',  -- [{id, nombre, gerencia, seccion}]
  destino_sugerido TEXT NOT NULL DEFAULT '', -- JSON {gerencia, seccion} o ''
  estado TEXT NOT NULL DEFAULT 'abierto',    -- abierto / resuelto
  detectado TEXT NOT NULL,
  resuelto TEXT,
  resolucion TEXT NOT NULL DEFAULT '',       -- aceptar_sugerido / otro_destino / mantener
  motivo TEXT NOT NULL DEFAULT '',
  actor_nombre TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_st_camp ON stoppers(campana_id, estado);

CREATE TABLE IF NOT EXISTS reasignacion_bitacora (
  id TEXT PRIMARY KEY,
  campana_id TEXT NOT NULL,
  lote_id TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL,                        -- auto / stopper / manual / deshacer / renombre
  proceso_id TEXT NOT NULL DEFAULT '',
  gerencia_origen TEXT NOT NULL DEFAULT '',  -- ubicación antes del evento
  seccion_origen TEXT NOT NULL DEFAULT '',
  gerencia_destino TEXT NOT NULL DEFAULT '',
  seccion_destino TEXT NOT NULL DEFAULT '',
  respondedores TEXT NOT NULL DEFAULT '',
  motivo TEXT NOT NULL DEFAULT '',
  actor_nombre TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL,
  deshecho INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_rb_camp ON reasignacion_bitacora(campana_id, creado);
