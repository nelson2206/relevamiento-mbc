# Ambiente de pruebas del reporte por gerencia

Campaña **ficticia** («Demo reporte por gerencia») que reproduce las cifras de control de la HU con datos inventados: 374 vigentes · 147 completados · 23 entrevistas · 204 pendientes (14 en curso, 190 sin iniciar) · 11 marcadores «por relevar»: 4 llenados por usuarios (cuentan) y 7 sin llenar (fuera de las cifras). Los 23 de entrevista son «completados por MBC» (cuentan como Completado: 166 completados en el reporte, 24 con MBC como realizador) · inventario anterior 285 (80 completados), agregados en la encuesta 65 (61), consultor 24 (6) · 18 gerencias · 55 personas (una en «BD DMS Proyect», sin hoja). Incluye casos límite: procesos fuera de alcance, «ya no se hace» sobre procesos que otra persona sí toma y sobre procesos que nadie toma, «existe, pero no participo», un proceso con entrevista y completado a la vez, y procesos respondidos por dos personas.

No toca producción. Los datos esperados se calculan en `semilla.mjs` al sembrar, no se leen del reporte.

## Preparación (una sola vez)
```
cd worker/test/reporte
npm install        # ExcelJS, HyperFormula y playwright-core, solo para estas pruebas (no entran al worker ni a la consola)
```

## 1. Verificación automática, sin servidor (la más rápida)
```
node verificar.mjs
```
Base en memoria → endpoint real → libro con ExcelJS → recálculo de las fórmulas → 40 controles (totales, Control Interno, suma por sección, independencia del Resumen, cuadre por origen, % por usuario, hipervínculos, paleta de colores, errores de fórmula, alcance). Sale con código 1 si falla alguno y deja el Excel en `salida/Reporte_demo_v4.xlsx` para abrirlo en Excel.

## 2. Prueba con servidor y navegador reales
```
cd worker
node test/reporte/cargar-local.mjs      # carga la campaña en la base local de wrangler (la recrea cada vez)
npm run dev                             # servidor del worker en http://127.0.0.1:8787
cd ..  &&  python -m http.server 8080 --bind 127.0.0.1     # consola en http://localhost:8080/admin.html
```
- A mano: entra a la consola con el código de administrador de `worker/.dev.vars` → abre «Demo reporte por gerencia» → pestaña **Matriz y validación** → **Reporte por gerencia (Excel)**.
- Automático: `cd worker/test/reporte && node navegador.mjs` (usa Chrome o Edge; abre la consola, pulsa el botón y revisa la descarga).

Cifras que debe mostrar el Resumen: 374 vigentes · 170 completados (24 por MBC: 23 + 1 completado por usuarios que también tiene la marca) · 204 pendientes. Control Interno: 21 / 12 / 9 / 57,1 %.

## 3. «Completar procesos» (pestaña Entrevistas)
- Automático: `node completar-procesos.mjs` (o `npm run completar`): abre la ventana, busca y marca 3 procesos, guarda, comprueba el reporte y el Excel (Completado con MBC) y desmarca uno. **Modifica la base local**: al terminar corre `node cargar-local.mjs`.
- A mano: Entrevistas → **Completar procesos** → escribe un código (p. ej. `DEM-366`) → marca → Guardar → Matriz y validación → **Reporte por gerencia (Excel)**: el proceso figura en Completados con «MBC» en la columna «Completado por».

## Qué revisar a mano en Excel (lo que no se automatiza)
- Que los hipervínculos del Resumen lleven a cada hoja y «Ver procesos observados →» a la hoja de observados.
- El buscador de sección (celda H5, en naranja) de una hoja: cambia solo las 5 o 6 tarjetas de arriba; el Resumen no se mueve.
- Que se vea bien: anchos, colores, panel congelado, textos largos con ajuste de línea.
- Que las vistas previas (correo, móvil, SharePoint) pueden verse vacías: el libro calcula al abrirlo en Excel.
