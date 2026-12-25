module.exports = {
  apps: [
    {
      name: 'wantap',
      script: 'server.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_restarts: 15,
      restart_delay: 3000,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: process.env.PORT || 3000,
        HEADLESS: process.env.HEADLESS || 'true',
        PUPPETEER_HEADLESS: process.env.PUPPETEER_HEADLESS || 'true',
        CHROME_NO_SANDBOX: process.env.CHROME_NO_SANDBOX || 'true',
      },
      out_file: './logs/wantap-out.log',
      error_file: './logs/wantap-error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
