-- Migración 028 (2026-12-16): reasignación automática de procesos y gestión de gerencias (HU del 15/12/2026).
-- Agrega columnas a procesos y tablas nuevas; no borra ni cambia datos existentes (la gerencia/sección de origen se copia de la actual).
-- Aplicar UNA vez, con punto de restauración previo, ANTES de publicar el Worker:
--   npx wrangler d1 time-travel info voz-relevamiento
--   npx wrangler d1 execute voz-relevamiento --remote --file=migracion-028.sql
ALTER TABLE procesos ADD COLUMN gerencia_origen TEXT NOT NULL DEFAULT '';   -- gerencia del inventario anterior (no se modifica nunca)
ALTER TABLE procesos ADD COLUMN seccion_origen TEXT NOT NULL DEFAULT '';
ALTER TABLE procesos ADD COLUMN fijado INTEGER NOT NULL DEFAULT 0;          -- 1 = movido a mano: la reasignación automática no lo toca
ALTER TABLE procesos ADD COLUMN fijado_con TEXT NOT NULL DEFAULT '';        -- JSON: ids de quienes ya habían completado al fijarlo (una respuesta nueva de otra gerencia abre ST-05)
UPDATE procesos SET gerencia_origen=gerencia, seccion_origen=seccion WHERE gerencia_origen='';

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
