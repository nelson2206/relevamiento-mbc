// Carga la campaña «Demo reasignación» en la base LOCAL de wrangler (la recrea cada vez). No toca producción.
//   node cargar-local.mjs      (una base local anterior a la migración 028 necesita antes:  npx wrangler d1 execute voz-relevamiento -c wrangler.local.toml --local --file=migracion-028.sql)
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { construirSemilla, CAMPANA, CLAVE_CLIENTE } from './semilla.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');   // worker/
const { sql, esperado } = construirSemilla();
const archivo = join(mkdtempSync(join(tmpdir(), 'semilla-reasig-')), 'semilla.sql');
writeFileSync(archivo, sql.join(';\n') + ';\n', 'utf8');
const wrangler = args => {
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'voz-relevamiento', '-c', 'wrangler.local.toml', '--local', ...args], { cwd: raiz, shell: true, encoding: 'utf8' });
  if (r.status) { console.error(r.stdout + r.stderr); process.exit(1); }
};
wrangler(['--file=schema.sql']);
wrangler([`--file=${archivo}`]);
console.log(`Listo: campaña «Demo reasignación» (id ${CAMPANA}) en la base local: ${esperado.totalProcesos} procesos.\n  Clave del cliente: ${CLAVE_CLIENTE}\n  Esperado en la vista previa: ${esperado.migraciones.length} migraciones (${esperado.migraciones.map(x => x.cod).join(', ')}) y ${esperado.stoppers.length} stoppers (${esperado.stoppers.map(x => x.cod).join(', ')}).`);
