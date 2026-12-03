# Reporte de avance por gerencia (v4)

Botón **Reporte por gerencia (Excel)** en Matriz y validación, junto a «Exportar trazabilidad». No reemplaza al de trazabilidad (v2.0). Solo administración MBC.

## Cómo funciona
1. `GET /a/embudo/reporte-gerencias?campana_id=` (`worker/src/reporte-gerencias.js`) devuelve tres listas: `procesos`, `usuarios` y `observados`, más `leyenda_puntos` y `excluidos`. Nunca trae textos de respuestas, PIN, claves ni correos.
2. La consola (`reporte-gerencias-consola.js`) descarga ExcelJS la primera vez que se pulsa el botón y arma el libro: Resumen · 18 hojas de gerencia · Usuarios · Procesos observados · Cruce y notas. Las gerencias con procesos vigentes que no estén en la lista de 18 reciben una hoja al final.
3. El libro usa fórmulas de Excel y queda marcado para recalcular al abrirlo. Nombre: `Reporte_Avance_Inventario_Procesos_TDP_<AAAA-MM-DD>_v4.xlsx`.

## Reglas de los datos
- **Estado del proceso** = cobertura (`cobertura.js`): Completado = `respondido`, En curso = `en_curso`, Sin iniciar = `sin_cobertura`. «Llenado por entrevista» = MBC marcó `procesos.entrevista='realizada'` y ningún usuario lo completó (si lo completaron, cuenta Completado).
- Fuera de las tablas: procesos fuera de alcance, `no_vigente` (solo hay marcas «ya no se hace») y los marcadores «Procesos de la sección … (por relevar)» del consultor (`esPorRelevar`). Estos últimos tampoco cuentan en observados ni en los conteos por usuario.
- **Origen**: `fuente` → inventario = «Inventario anterior», nuevo = «Agregado en la encuesta», consultor = «Agregado por el consultor».
- **Asignado / «participo»** = la persona dijo que el proceso sigue vigente (`vigente` o `cambio`) o lo eligió con el buscador. Un proceso es «asignado por los usuarios» si fue agregado en la encuesta o alguien lo eligió (columna oculta Q de cada hoja de gerencia).
- **Usuarios del proceso**: completados = todas las personas que respondieron (por orden de respuesta); pendientes = quienes respondieron, o «Asignado a …» (quienes lo eligieron), o «Sin responsable registrado».
- **Puntos por resolver** (solo En curso): códigos `P<pregunta>.<punto>` (P1.4 = punto 4 de la pregunta 1) de lo que nadie ha cubierto (`cobertura.faltantes`). P1 = proceso, P2 = sistemas y terceros, P3 = confidencialidad, P4 = datos personales y documentación.
- **Observados**: `no_existe` = «Ya no se hace»; `no_participo` = «Existe, pero no participo». Una fila por proceso y tipo.
- **Buscador de sección** (`H5`): solo recalcula las tarjetas de la hoja; el Resumen lee los totales sin filtro (columnas ocultas J:N).

## Diferencias con la HU y el ejemplo (decididas)
- «Asignados por los usuarios» incluye a los elegidos como «participo»; por eso la cifra de control «65 / 61» de la HU (solo agregados) ya no aplica.
- Sin enlace de retorno en Procesos observados (la HU solo permite 1 hipervínculo nuevo); la tabla empieza en B4, como dice la HU.
- Valores que el ejemplo traía pegados (E, G, M, P de totales, estados) van como fórmula.

## Pendiente de validar [A VALIDAR]
- Nombres reales de las gerencias en la campaña: si alguno difiere de la lista, se crea una hoja extra y se avisa en «Cruce y notas».
- Lista de procesos «llenados por entrevista» contra la que maneja el equipo.
- «% avance» de asignados: cuenta como completado el proceso respondido por cualquier persona.
- Cifras de control (370 / 143 / 23 / 204) contra la base real: no se han contrastado.
- Los hipervínculos internos los escribe ExcelJS; no se abrió el libro en Excel real.
