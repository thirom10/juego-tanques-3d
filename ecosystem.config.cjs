// Configuración de pm2: `pm2 start ecosystem.config.cjs`
module.exports = {
  apps: [{
    name: 'tanques-3d',
    script: 'server/index.js',
    env: { PORT: 3000, NODE_ENV: 'production' },
    max_memory_restart: '300M',
  }],
};
