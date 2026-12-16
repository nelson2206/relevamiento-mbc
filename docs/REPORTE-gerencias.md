# Reporte de avance por gerencia (v4)

Botón **Reporte por gerencia (Excel)** en Matriz y validación, junto a «Exportar trazabilidad». No reemplaza al de trazabilidad (v2.0). Solo administración MBC.

## Cómo funciona
1. `GET /a/embudo/reporte-gerencias?campana_id=` (`worker/src/reporte-gerencias.js`) devuelve tres listas: `procesos`, `usuarios` y `observados`, más `leyenda_puntos` y `excluidos`. Nunca trae textos de respuestas, PIN, claves ni correos.
2. La consola (`reporte-gerencias-consola.js`) descarga ExcelJS la primera vez que se pulsa el botón y arma el libro: Resumen · 18 hojas de gerencia · Usuarios · Procesos observados · Cruce y notas. Las gerencias con procesos vigentes que no estén en la lista de 18 reciben una hoja al final.
3. El libro usa fórmulas de Excel y queda marcado para recalcular al abrirlo. Nombre: `Reporte_Avance_Inventario_Procesos_TDP_<AAAA-MM-DD>_v4.xlsx`.

## Reasignación y trazabilidad
Cada hoja de gerencia trae las columnas R a T (origen del inventario anterior, quién completó, quiénes respondieron desde otras gerencias), el libro trae la hoja «Bitácora de migraciones» y el Resumen cuenta los stoppers abiertos. Reglas completas en `docs/REASIGNACION.md`.

## Reglas de los datos
- **Estado del proceso** = cobertura (`cobertura.js`): Completado = `respondido`, En curso = `en_curso`, Sin iniciar = `sin_cobertura`. **Completado por MBC** = el equipo marcó la entrevista como realizada (`procesos.entrevista='realizada'`, pestaña Entrevistas → «Completar procesos»): cuenta como **Completado** y en las columnas de usuarios figura **MBC** como realizador (si además respondieron usuarios: «MBC; nombres»). No significa validado ni información nueva, y **solo cambia este reporte**: la cobertura, el panel del cliente, la trazabilidad y las cifras por usuario siguen igual. Ya no existe la categoría «Llenado por entrevista» ni la tabla aparte.
- Fuera de las tablas: procesos fuera de alcance, `no_vigente` (solo hay marcas «ya no se hace») y los marcadores «Procesos de la sección … (por relevar)» del consultor (`esPorRelevar`). Estos últimos tampoco cuentan en observados ni en los conteos por usuario.
- **Origen**: `fuente` → inventario = «Inventario anterior», nuevo = «Agregado en la encuesta», consultor = «Agregado por el consultor».
- **Asignado / «participo»** = la persona dijo que el proceso sigue vigente (`vigente` o `cambio`) o lo eligió con el buscador. Un proceso es «asignado por los usuarios» si fue agregado en la encuesta o alguien lo eligió (columna oculta Q de cada hoja de gerencia).
- **Usuarios del proceso**: completados = todas las personas que respondieron (por orden de respuesta); pendientes = quienes respondieron, o «Asignado a …» (quienes lo eligieron), o «Sin responsable registrado».
- **Puntos por resolver** (solo En curso): códigos `P<pregunta>.<punto>` (P1.4 = punto 4 de la pregunta 1) de lo que nadie ha cubierto (`cobertura.faltantes`). P1 = proceso, P2 = sistemas y terceros, P3 = confidencialidad, P4 = datos personales y documentación.
- **Observados**: `no_existe` = «Ya no se hace»; `no_participo` = «Existe, pero no participo». Una fila por proceso y tipo.
- **Buscador de sección** (`H5`): solo recalcula las tarjetas de la hoja; el Resumen lee los totales sin filtro (columnas ocultas J:N).

## Completar procesos (pestaña Entrevistas)
Botón **Completar procesos**: ventana con buscador (código, gerencia, sección, proceso o subproceso) y la lista de coincidencias, cada una con casilla. Se marcan uno o varios (la selección se conserva entre búsquedas) y **Guardar** aplica todo junto. Marcar = entrevista «Realizada» con fecha de hoy (la misma marca de la lista de Entrevistas, que sigue funcionando igual); desmarcar la quita (y borra su fecha y entrevistado). Un proceso ya completado por usuarios se puede marcar y aparece como «MBC; nombres».

## Diferencias con la HU y el ejemplo (decididas)
- Los completados por MBC suman a «Completados» (y al % de avance) y la tarjeta/columna «Completados por MBC» muestra cuántos son; sustituye a «Llenados por entrevistas». El parámetro SÍ/NO de `C11` ya no existe (no hay nada que sumar aparte) y las cifras de control cambian: completados = usuarios + MBC.
- «Asignados por los usuarios» incluye a los elegidos como «participo»; por eso la cifra de control «65 / 61» de la HU (solo agregados) ya no aplica.
- Sin enlace de retorno en Procesos observados (la HU solo permite 1 hipervínculo nuevo); la tabla empieza en B4, como dice la HU.
- Valores que el ejemplo traía pegados (E, G, M, P de totales, estados) van como fórmula.

## Pendiente de validar [A VALIDAR]
- Nombres reales de las gerencias en la campaña: si alguno difiere de la lista, se crea una hoja extra y se avisa en «Cruce y notas».
- Lista de procesos completados por MBC (entrevistas realizadas) contra la que maneja el equipo.
- «% avance» de asignados: cuenta como completado el proceso respondido por cualquier persona.
- Cifras de control (370 / 143 / 23 / 204) contra la base real: no se han contrastado.
- Los hipervínculos internos los escribe ExcelJS; no se abrió el libro en Excel real.
