# Reasignación automática de procesos y gestión de gerencias

Pestaña **Reasignación** de la consola (solo administración MBC, `/a/reasignacion/*`). Código: `worker/src/reasignacion.js` (decisión, pura), `worker/src/reasignacion-db.js` (lectura y escritura), `worker/src/procesos-vigentes.js` (base común con el reporte), `reasignacion-consola.js` (pantalla). Migración `worker/migracion-028.sql` (aplicar antes de desplegar, con punto de restauración).

## Reglas (confirmadas por el responsable el 16/12/2026)
- «Respondió» = **completó** el proceso (formulario completo de esa persona, `cobertura.persona().completo`). Los que respondieron sin completar solo se informan.
- Solo migra un proceso **completado por un usuario de otra gerencia**: pasa a la gerencia y sección de quien lo completó. **En curso** y **Sin iniciar** no migran (esto reemplaza lo que decía CA-05 de la HU).
- Misma gerencia (aunque sea otra sección): no se mueve. Completado por MBC: se queda.
- 2+ personas que completaron: gerencias distintas → ST-01 (con destino sugerido: mayoría; empate, quien respondió primero); misma gerencia y secciones distintas → ST-02; misma gerencia y sección → migra sin stopper.
- ST-03 destino fuera del catálogo · ST-04 el mismo proceso-subproceso ya existe en la gerencia destino · ST-05 alguien de otra gerencia completó DESPUÉS de fijar el proceso a mano · ST-06 los totales no cuadran (no se aplica el lote) · **ST-07** (extensión a la HU) completado entre varias personas sin que ninguna lo completara sola.
- Nada se aplica sin vista previa y confirmación. El destino sugerido nunca se aplica solo. Resolver un stopper o mover a mano **fija** el proceso (la reasignación automática no lo toca hasta «Liberar movimiento»).

## Datos
`procesos.gerencia/seccion` = ubicación actual (la que lee toda la herramienta). `gerencia_origen/seccion_origen` = inventario anterior (vacío = igual a la actual; se llena la primera vez que se mueve y no se vuelve a tocar). `fijado`, `fijado_con` (quiénes ya habían completado al fijar). Tablas: `stoppers`, `reasignacion_bitacora` (auto / stopper / manual / liberar / deshacer / renombre, con usuario y hora de Lima), `gerencias_hoja` (nombre de hoja de Excel, hasta 31 caracteres).
El usuario que figura en la bitácora es «Administrador MBC»: la consola entra con un solo código de administrador.

## Renombrar (CA-20 a CA-24)
Un solo lote actualiza el texto de gerencia o sección en procesos (también origen y matriz), personas, esqueleto (incluida su clave), ventanas, documentos, avance diario, eventos, borrados forzados, bitácora y los JSON de alcance de supervisores y de aprobaciones. No se migró a `gerencia_id` (el cruce sigue siendo por texto, pero atómico): CA-24 no se cumple al pie de la letra.

## Reporte Excel
Columnas R a T de cada hoja de gerencia (a la derecha de las auxiliares ocultas): «Gerencia de Origen (Inventario Anterior)» (migrados resaltados; stopper abierto indicado), «Completó (usuario o MBC)» y «Respondieron desde otras gerencias (información)». Hoja «Bitácora de migraciones». Contador de stoppers abiertos en el Resumen (F4). Nombre de hoja desde `gerencias_hoja`. Una gerencia sin procesos ni usuarios no tiene hoja. Al emitir con stoppers abiertos se pide confirmación (CA-13).

## Pruebas
`npm run test:unit` (reasignacion.test.mjs, reasignacion-db.test.mjs) · `node worker/test/reporte/verificar.mjs` · en navegador: `reasignacion-navegador.mjs` y `navegador.mjs` (ver LEEME.md; después correr `cargar-local.mjs`). En una base local ya creada hay que aplicar antes `migracion-028.sql`.

## Pendiente de validar [A VALIDAR]
- Las cifras del corte 15/12 (CA-09: 15 migraciones + 4 stoppers = 19; 407 / 220 / 187) se calcularon con la regla anterior; hay que recalcularlas con los datos reales.
- Que una recarga de Excel o del Constructor no pise la reubicación (no se revisó a fondo; el esqueleto respeta nombres existentes).
- El Excel no se abrió en Excel real; el aviso fuera de la consola (correo) no existe por diseño (CA-32).
- No se corrieron `test:flujo`, `test:usuarios`, `test:seguridad`, `test:perfiles` (necesitan el servidor local con sus datos).
