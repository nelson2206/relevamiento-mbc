// Carga la campaña ficticia «Demo reporte por gerencia» en la base LOCAL de wrangler, para probar el botón en el navegador (no toca producción).
//   node test/reporte/cargar-local.mjs                              → base local por defecto de `npm run dev`
//   node test/reporte/cargar-local.mjs --persist-to .wrangler/pruebas → si el servidor se levanta con --persist-to (misma carpeta)
// Vuelve a crear la campaña cada vez (la borra y la inserta de nuevo). Para ver el panel del cliente: clave DemoReporte2026.
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { construirSemilla, CAMPANA, CLAVE_CLIENTE } from './semilla.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');   // worker/
const i = process.argv.indexOf('--persist-to'), PERSIST = i > 0 ? process.argv[i + 1] : '';
const { sql, esperado } = construirSemilla();
const archivo = join(mkdtempSync(join(tmpdir(), 'semilla-reporte-')), 'semilla.sql');
writeFileSync(archivo, sql.join(';\n') + ';\n', 'utf8');
const wrangler = args => {
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'voz-relevamiento', '-c', 'wrangler.local.toml', '--local', ...(PERSIST ? ['--persist-to', PERSIST] : []), ...args], { cwd: raiz, shell: true, encoding: 'utf8' });
  if (r.status) { console.error(r.stdout + r.stderr); process.exit(1); }
};
wrangler(['--file=schema.sql']);
wrangler([`--file=${archivo}`]);
console.log(`Listo: campaña «Demo reporte por gerencia» (id ${CAMPANA}) en la base local: ${esperado.vigentes} procesos vigentes, ${esperado.usuarios} personas.\n  Clave del cliente: ${CLAVE_CLIENTE}\n  Resultado esperado del reporte: ${esperado.vigentes} vigentes · ${esperado.completados} completados · ${esperado.entrevistas} entrevistas · ${esperado.vigentes - esperado.completados - esperado.entrevistas} pendientes`);
