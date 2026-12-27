// Arma la carpeta dist/ con el front listo para GitHub Pages (o cualquier hosting estático):
// copia public/, Three.js y el cliente de Socket.IO, y escribe config.js con la
// dirección del servidor de partidas tomada de SERVIDOR_ONLINE.
//   SERVIDOR_ONLINE=https://tanques.tudominio.com npm run build:front
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const servidor = (process.env.SERVIDOR_ONLINE || '').trim().replace(/\/+$/, '');

fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), dist, { recursive: true });
const copy = (from, to) => {
  fs.mkdirSync(path.dirname(path.join(dist, to)), { recursive: true });
  fs.copyFileSync(path.join(root, from), path.join(dist, to));
};
copy('node_modules/three/build/three.module.js', 'vendor/three/three.module.js');
copy('node_modules/three/build/three.core.js', 'vendor/three/three.core.js');
copy('node_modules/socket.io/client-dist/socket.io.min.js', 'vendor/socket.io/socket.io.min.js');
fs.writeFileSync(path.join(dist, 'config.js'),
  `// Generado por scripts/build-front.js\nwindow.TANQUES_CONFIG = { servidor: ${JSON.stringify(servidor)} };\n`);
fs.writeFileSync(path.join(dist, '.nojekyll'), '');

if (!servidor) console.warn('Aviso: SERVIDOR_ONLINE está vacío; la página va a buscar el servidor en su mismo dominio.');
console.log(`Front listo en dist/ (servidor de partidas: ${servidor || 'el mismo dominio'})`);
