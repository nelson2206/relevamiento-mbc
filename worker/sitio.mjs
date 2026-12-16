// Copia la encuesta, la consola, sus scripts y los íconos de la raíz del repo a publico/ para servirlos desde el Worker
// en https://relevamiento.mbc-latam.com. Se ejecuta solo antes de cada deploy:  npm run deploy
import { cpSync, mkdirSync, rmSync } from 'node:fs';
rmSync('publico', { recursive: true, force: true });
mkdirSync('publico', { recursive: true });
for (const f of ['index.html', 'admin.html', 'red.js', 'flujo-admin.js', 'flujo-gerente.js', 'usuarios-consola.js', 'documentos-consola.js', 'reporte-gerencias-consola.js', 'reasignacion-consola.js']) cpSync(`../${f}`, `publico/${f}`);
for (const f of ['favicon.png', 'apple-touch-icon.png', 'icon-512.png', 'og-image.png']) cpSync(`../${f}`, `publico/${f}`);   // los íconos viven en la raíz de este repo
console.log('publico/ listo');
