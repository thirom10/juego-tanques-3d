# Tanques 3D

Juego de tanques multijugador para el navegador. Laberinto que cambia en cada ronda,
balas que rebotan en las paredes (también te pueden matar a vos), hasta 10 jugadores
por sala, cada uno desde su compu o celular.

- **Servidor:** Node.js + Express + Socket.IO. Es la autoridad: calcula movimiento,
  rebotes, impactos y rondas a 60 pasos por segundo y manda el estado 30 veces por segundo.
- **Cliente:** Three.js. Tanques low-poly armados con primitivas, sombras, explosiones.
  Interpola el estado para que se vea suave aunque haya algo de lag.
- **Controles:** teclado, gamepad y táctil.

## Cómo se juega

| | Moverse | Disparar |
|---|---|---|
| Teclado | W A S D o flechas | Espacio (o Enter) |
| Gamepad | Stick izquierdo o cruceta | A o gatillo derecho |
| Celular | Joystick abajo a la izquierda | Botón FUEGO |

Cada jugador tiene hasta 5 balas en el aire. Cuando queda un solo tanque vivo, se lleva
el punto y arranca otra ronda con un laberinto nuevo. Si entrás a mitad de una ronda,
jugás desde la siguiente.

## Subir el código a GitHub

La carpeta ya trae un commit hecho. Creá un repo privado vacío llamado `tanques-3d`
en https://github.com/new (sin README ni .gitignore) y desde la carpeta:

```powershell
git remote add origin git@github.com:TU_USUARIO/tanques-3d.git
git push -u origin main
```

## Probarlo en tu compu (Windows)

```powershell
git clone <url-del-repo> tanques-3d
cd tanques-3d
npm install
npm start
```

Abrí http://localhost:3000. Para simular varios jugadores, abrí otra pestaña con el
mismo link de sala (botón **Copiar link**).

## Subirlo a tu VPS

Necesitás Node.js 18 o más nuevo en el VPS.

### 1. Instalar Node (si no lo tenés)

```bash
ssh thiago@TU_VPS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v
```

### 2. Bajar el código

El repo es privado, así que en el VPS necesitás acceso a GitHub (una clave SSH
agregada a tu cuenta, o `gh auth login`):

```bash
cd /home/thiago
git clone git@github.com:TU_USUARIO/tanques-3d.git
cd tanques-3d
npm install --omit=dev
```

Si preferís no configurar GitHub en el VPS, desde tu Windows podés copiar la carpeta
sin `node_modules` con `scp -r` y correr `npm install --omit=dev` allá.

### 3. Probar que arranca

```bash
PORT=3000 node server/index.js
# Tiene que decir: Tanques 3D escuchando en http://0.0.0.0:3000
# Ctrl+C para cortar
```

### 4. Dejarlo corriendo con pm2

```bash
sudo npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup        # te imprime un comando con sudo: copialo y corrélo para que arranque solo al reiniciar
pm2 logs tanques-3d
```

Para cambiar el puerto, editá `PORT` en `ecosystem.config.cjs` y corré `pm2 restart tanques-3d`.

### 5. Abrir el puerto

```bash
sudo ufw allow 3000/tcp
```

Si tu proveedor tiene un firewall propio en el panel web (pasa en casi todos), abrí ahí
también el puerto 3000 TCP de entrada.

### 6. Revisar

Desde tu compu: `http://IP_DEL_VPS:3000/health` tiene que mostrar `{"ok":true,...}`.

## Cómo entran tus amigos

1. Entrá a `http://IP_DEL_VPS:3000`, poné tu nombre y tocá **Jugar** (deja el código vacío
   para crear una sala).
2. Tocá **Copiar link** arriba a la izquierda y mandalo por WhatsApp. El link es tipo
   `http://IP_DEL_VPS:3000/?sala=ABCD`.
3. Cada uno abre el link, pone su nombre y entra. Máximo 10 por sala.

## Actualizar

```bash
cd /home/thiago/tanques-3d
git pull
npm install --omit=dev
pm2 restart tanques-3d
```

## Opcional: dominio con HTTPS

Con `http://IP:3000` el juego anda, pero los navegadores solo dejan usar el **gamepad**
y el botón de copiar link en páginas seguras (HTTPS o localhost). Por http, el botón
de copiar te muestra el link para copiarlo a mano. Si querés gamepad online, poné un
dominio apuntando al VPS y un proxy con nginx + certbot:

```nginx
server {
  server_name tanques.tudominio.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
  }
}
```

Después `sudo certbot --nginx -d tanques.tudominio.com`.

## Pruebas

```bash
npm install
npm test
```

- `test/physics.test.js`: rebotes, que nada atraviese paredes en 40 laberintos, puntaje por ronda.
- `test/scene.smoke.js`: arma la escena 3D en Node con un renderer falso.
- `test/client.smoke.js`: corre el cliente real contra el servidor con un DOM falso y un rival.
- `test/bots.js`: 10 jugadores simulados en una sala durante 25 segundos, más un 11.º que tiene que quedar afuera.

## Estructura

```
server/index.js   servidor HTTP + Socket.IO, salas
server/game.js    física, balas, rondas (una instancia por sala)
server/maze.js    generador de laberintos
public/index.html lobby y HUD
public/js/main.js red, interpolación, HUD
public/js/scene.js escena Three.js: laberinto, tanques, efectos
public/js/input.js teclado, gamepad y táctil
```

## Ideas para después

- Power-ups (rayo, ametralladora, minas) que aparecen en el laberinto.
- Predicción local del propio tanque para que se sienta más rápido con mucho lag.
- Elegir color y forma del tanque.
- Sonidos.
