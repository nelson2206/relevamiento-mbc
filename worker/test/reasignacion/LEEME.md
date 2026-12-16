# Ambiente de pruebas de la reasignación de procesos

Campaña **ficticia** «Demo reasignación» (45 procesos, 5 gerencias, 12 personas, un gerente con alcance sobre dos gerencias). No toca producción ni usa datos de ningún cliente. Cada proceso de los 14 casos prueba una regla de la HU; el relleno (6 procesos base por gerencia) da sentido a los % de avance.

## Los 14 casos
| Caso | Qué demuestra | Resultado |
|---|---|---|
| RE-01 | Completado por usuario de otra gerencia | Migra a Compras › Abastecimiento |
| RE-02 | Idem, con quienes respondieron sin completar de otras gerencias (información extra) | Migra a Finanzas › Tesorería |
| RE-03 | «En curso» con respuestas de otra gerencia | No migra |
| RE-04 | Completado por alguien de su misma gerencia (otra sección) | No se mueve |
| RE-05 | Completado por MBC (entrevista realizada) y por otra gerencia | Se queda |
| RE-06 | Sin respuestas | Se queda (Sin cambio / Pendiente) |
| RE-07 | Lo completaron dos personas de la misma gerencia y sección | Migra sin stopper |
| ST-01a | Gerencias distintas, empate | Stopper; sugiere la de quien respondió primero (Compras) |
| ST-01b | Gerencias distintas, mayoría | Stopper; sugiere Finanzas › Tesorería |
| ST-02 | Misma gerencia destino, secciones distintas | Stopper |
| ST-03 | Gerencia de destino fuera del catálogo (Innovación) | Stopper |
| ST-04 | Ya existe el mismo proceso en la gerencia destino («Conciliación bancaria») | Stopper |
| ST-05 | Proceso fijado a mano al que llega un completo de otra gerencia | Stopper |
| ST-07 | Completado entre dos personas, ninguna lo completó sola (extensión de la HU) | Stopper |

Total esperado en la vista previa: **3 migraciones y 7 stoppers**; los totales (45 vigentes) deben cuadrar antes y después. No reproduce las cifras reales del corte 15/12 (407 / 220 / 187): [A VALIDAR].

## 1. Verificación automática, sin servidor
```
cd worker
node --test test/unit/reasignacion-demo.test.mjs      # la campaña demo contra los BLOQUES reales, por las rutas del administrador
npm run test:unit                                      # todo lo demás
```

## 2. Probarlo a mano (servidor y consola locales)
```
cd worker/test/reporte && npm install                 # una sola vez (solo para las capturas y pruebas de navegador)
cd worker
npx wrangler d1 execute voz-relevamiento -c wrangler.local.toml --local --file=migracion-028.sql   # solo si tu base local es anterior a la 028
node test/reasignacion/cargar-local.mjs               # carga (o recarga) la campaña demo
npm run dev                                           # worker en http://127.0.0.1:8787
cd ..  &&  python -m http.server 8080 --bind 127.0.0.1   # consola en http://localhost:8080/admin.html
```
Entra con el código de `worker/.dev.vars` → abre «Demo reasignación» → pestaña **Reasignación**. Recorrido sugerido: **Ver vista previa** → **Aplicar reasignación** → **Bandeja de stoppers** (resolver ST-01a aceptando el sugerido; ST-03 eligiendo otra gerencia) → **Mover procesos…** (prueba mover a otra sección y a otra gerencia, con sección nueva) → **Gerencias y secciones** (renombrar «Gerencia de Compras») → **Bitácora** (deshacer un movimiento) → Matriz y validación → **Reporte por gerencia (Excel)** (advierte los stoppers abiertos; columnas R a T y hoja «Bitácora de migraciones»).
Para volver al estado inicial: `node test/reasignacion/cargar-local.mjs`.

## 3. Mockup para compartir
`docs/mockup-reasignacion.html`: un solo archivo con la tabla de casos, 7 capturas reales de la pantalla y las columnas nuevas del reporte. Se regenera con `node capturas.mjs` (con el ambiente de la sección 2 levantado; al terminar recarga la campaña).
