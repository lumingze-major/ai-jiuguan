module.exports = {
  apps: [{
    name: 'ai-jiuguan',
    script: './dist/index.js',
    cwd: __dirname,
    env: {
      NODE_ENV: 'production',
    },
    watch: false,
    max_memory_restart: '500M',
    error_file: './logs/error.log',
    out_file: './logs/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    merge_logs: true,
  }]
}
