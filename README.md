# Tanques 3D

Juego de tanques multijugador para el navegador. Laberinto que cambia en cada ronda,
balas que rebotan en las paredes (también te pueden matar a vos), poderes que aparecen
por el mapa y hasta 10 jugadores por sala, cada uno desde su compu o celular.

- **Servidor (back):** Node.js + Express + Socket.IO. Es la autoridad: calcula movimiento,
  rebotes, impactos, poderes y rondas a 60 pasos por segundo y manda el estado 30 veces por segundo.
- **Cliente (front):** Three.js, sin build. Tanques low-poly, sombras, explosiones, láser.
  Puede servirlo el mismo servidor o GitHub Pages.
- **Controles:** teclado, gamepad y táctil.

## Cómo se juega

| | Moverse | Disparar / usar poder |
|---|---|---|
| Teclado | W A S D o flechas | Espacio (o Enter) |
| Gamepad | Stick izquierdo o cruceta | A o gatillo derecho |
| Celular | Joystick abajo a la izquierda | Botón FUEGO |

Cada jugador tiene hasta 5 balas normales en el aire, y cada bala dura 5 segundos.
Cuando queda un solo tanque vivo, se lleva el punto y arranca otra ronda con un laberinto
nuevo. Si entrás a mitad de una ronda, jugás desde la siguiente.

### Poderes

Aparecen cajas con una letra en lugares al azar del laberinto, la primera a los pocos
segundos de cada ronda y después una cada 3 a 6 segundos. Hay como máximo 2 cajas a la
vez con 2 a 3 jugadores, 3 con 4 a 6 y 4 con 7 o más. Pasás por arriba y la agarrás.

- Llevás **un solo poder a la vez**: mientras lo tenés, no agarrás otra caja.
- Mientras lo llevás, el botón de disparo usa el poder en vez del cañón normal.
- Lo perdés si se te acaban los usos, si te matan, cuando termina la ronda o si pasan
  **20 segundos** sin usarlo.

| Caja | Poder | Límite | Cómo funciona |
|---|---|---|---|
| L | Láser | 1 tiro | Rayo instantáneo que rebota hasta 8 veces (70 unidades de largo). Después del primer rebote te puede pegar a vos. |
| T | Teledirigido | 1 misil | Misil que a los 0,4 s empieza a perseguir al rival más cercano siguiendo los pasillos. Dura 12 s. No te pega a vos el primer 1,2 s. |
| A | Ametralladora | 25 balas | Ráfaga mientras mantenés apretado. Balas chicas que duran 2,2 s. |
| G | Granada | 1 granada | La tirás y volvés a apretar para que estalle en 18 esquirlas. Si no, estalla sola a los 3,5 s. |
| M | Minas | 3 minas | Las dejás atrás del tanque. Se arman en 1,2 s y explotan si pasa cualquiera, vos incluido. Los demás casi no las ven una vez armadas. |

Arriba de la torreta del que lleva un poder se ve una luz con el color del poder.

### Tamaño del laberinto

Crece con la cantidad de jugadores: 2 jugadores 9x7 celdas, 4 jugadores 11x8,
6 jugadores 13x9, 8 jugadores 15x10, 10 jugadores 17x11. Casi no tiene callejones sin
salida (menos del 1% de las celdas en las pruebas), así que casi siempre hay por dónde
escaparse, y todas las celdas están conectadas.

Todos los números se cambian en `server/game.js` (`CONFIG`) y `server/powers.js` (`P`).

## Probarlo en tu compu (Windows)

```powershell
npm install
npm start
```

Abrí http://localhost:3000. Así el mismo servidor sirve el front y el back, no hace falta
configurar nada. Para simular varios jugadores, abrí otra pestaña con el mismo link de
sala (botón **Copiar link**).

## Front en GitHub Pages y back en el VPS

```
Navegador ──► https://TU_USUARIO.github.io/juego-tanques-3d/   (front, GitHub Pages)
    │
    └──► wss://tanques.TU_DOMINIO   (back: Node en tu VPS, detrás de Caddy o nginx con HTTPS)
```

GitHub Pages es https, así que el servidor del VPS también tiene que tener https.
Si no, el navegador bloquea la conexión.

### 1. El back en el VPS

```bash
ssh thiago@TU_VPS
cd /home/thiago
git clone git@github.com:TU_USUARIO/juego-tanques-3d.git
cd juego-tanques-3d
npm install --omit=dev
```

Editá `ecosystem.config.cjs` y poné en `ORIGENES` la dirección de tu página de Pages
(sin la parte del repo, solo `https://TU_USUARIO.github.io`). Así solo tu página puede
conectarse. Después:

```bash
sudo npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup        # te imprime un comando con sudo: corrélo para que arranque solo al reiniciar
```

Para tener https, poné un dominio apuntando al VPS (sirve un subdominio de duckdns, como
en se-pudrio-todo) y un proxy delante del puerto 3000.

Con **Caddy** (saca el certificado solo):

```
tanques.TU_DOMINIO {
  reverse_proxy 127.0.0.1:3000
}
```

Con **nginx** + certbot:

```nginx
server {
  server_name tanques.TU_DOMINIO;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
  }
}
```

y `sudo certbot --nginx -d tanques.TU_DOMINIO`.

Abrí los puertos 80 y 443 (`sudo ufw allow 80,443/tcp` y en el firewall del panel de tu
proveedor). El 3000 puede quedar cerrado hacia afuera. Revisá que
`https://tanques.TU_DOMINIO/health` muestre `{"ok":true,...}`.

### 2. El front en GitHub Pages

El repo trae `.github/workflows/pages.yml`, que en cada push a `main` corre las pruebas
rápidas, arma `dist/` y lo publica.

1. En el repo: **Settings > Secrets and variables > Actions > Variables > New repository
   variable**. Nombre `SERVIDOR_ONLINE`, valor `https://tanques.TU_DOMINIO` (la dirección
   del paso 1, sin barra al final).
2. **Settings > Pages > Build and deployment > Source:** elegí **GitHub Actions**.
3. Hacé un push a `main` (o corré el workflow a mano desde **Actions**).

GitHub Pages en un repo **privado** necesita GitHub Pro, Team o Enterprise. Con la
cuenta gratis, el repo tiene que ser público para usar Pages.

Para probar el build en tu compu:

```powershell
$env:SERVIDOR_ONLINE="https://tanques.TU_DOMINIO"; npm run build:front
```

### 3. Cómo entran tus amigos

1. Entrá a tu página de Pages, poné tu nombre y tocá **Jugar** (código vacío = sala nueva).
2. Tocá **Copiar link** y mandalo. El link es tipo
   `https://TU_USUARIO.github.io/juego-tanques-3d/?sala=ABCD`.
3. Cada uno abre el link, pone su nombre y entra. Máximo 10 por sala.

Con https también anda el gamepad (los navegadores no lo dejan usar en páginas http).

### Sin Pages

Si preferís todo en el VPS, no hace falta Pages: el servidor también sirve el front.
Con el proxy de arriba, tus amigos entran directo a `https://tanques.TU_DOMINIO`.
Dejá `ORIGENES` vacío o con esa misma dirección.

## Actualizar el VPS

```bash
cd /home/thiago/juego-tanques-3d
git pull
npm install --omit=dev
pm2 restart tanques-3d
```

## Pruebas

```bash
npm test          # todas (levantan servidores de prueba en puertos 3996 a 3999)
npm run test:rapido
```

- `test/physics.test.js`: rebotes, que nada atraviese paredes en 40 laberintos, puntaje por ronda.
- `test/powers.test.js`: cada poder con su límite, vencimiento a los 20 s, cajas con tope,
  misil que llega por los pasillos, tamaño del laberinto y callejones sin salida.
- `test/origenes.test.js`: con `ORIGENES` puesto, otras páginas no se pueden conectar.
- `test/scene.smoke.js`: arma la escena 3D en Node con un renderer falso, poderes incluidos.
- `test/client.smoke.js`: corre el cliente real contra el servidor, con la dirección de `config.js`.
- `test/bots.js`: 10 jugadores simulados en una sala, más un 11.º que tiene que quedar afuera.

## Estructura

```
server/index.js        servidor HTTP + Socket.IO, salas, ORIGENES
server/game.js         física, balas, poderes en juego, rondas (una instancia por sala)
server/powers.js       definición y límites de cada poder, láser
server/maze.js         generador de laberintos y búsqueda de caminos
public/index.html      lobby y HUD
public/config.js       dirección del servidor de partidas (vacío = mismo dominio)
public/js/main.js      red, interpolación, HUD
public/js/scene.js     escena Three.js: laberinto, tanques, poderes, efectos
public/js/input.js     teclado, gamepad y táctil
scripts/build-front.js arma dist/ para GitHub Pages
.github/workflows/pages.yml  publica dist/ en Pages
```

## Ideas para después

- Predicción local del propio tanque para que se sienta más rápido con mucho lag.
- Elegir color y forma del tanque.
- Sonidos.
