// Configuración de pm2: `pm2 start ecosystem.config.cjs`
module.exports = {
  apps: [{
    name: 'tanques-3d',
    script: 'server/index.js',
    env: {
      PORT: 3000,
      NODE_ENV: 'production',
      // Páginas que pueden conectarse, separadas por coma. Ej: 'https://thirom10.github.io'
      // Vacío = cualquiera. La página que sirve este mismo servidor siempre puede.
      ORIGENES: '',
    },
    max_memory_restart: '300M',
  }],
};
