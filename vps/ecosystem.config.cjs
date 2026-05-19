module.exports = {
  apps: [{
    name: 'digisac-webhook',
    script: './dist/index.js',
    instances: 2,
    exec_mode: 'cluster',
    autorestart: true,
    watch: false,
    kill_timeout: 5000,
    max_memory_restart: '512M',
    env: {
      NODE_ENV: 'production',
      PORT: '3011',
      ENABLE_MONDAY_INTERACTION_CHECKS: 'true',
      MONDAY_INTERACTION_CHECK_CRON: '*/15 8-18 * * 1,3,5',
      MONDAY_INTERACTION_START_DATE: '2026-05-04',
      MONDAY_INTERACTION_CHECK_DRY_RUN: 'false',
      MONDAY_INTERACTION_GROUP_FILTER: '',
      ENABLE_AUTOMATION_HEALTH_ALERTS: 'true',
      AUTOMATION_HEALTH_ALERT_CRON: '*/15 * * * *',
      AUTOMATION_HEALTH_ALERT_GROUP_NAME: 'ELEVATE ECOM | ADSCALE -> Todo Mundo',
      AUTOMATION_HEALTH_ALERT_GROUP_PHONE: '120363393714918621-group',
      AUTOMATION_HEALTH_ALERT_SUPPORT_ACCOUNT: 'elevax',
      AUTOMATION_HEALTH_ALERT_MIN_SEVERITY: 'warning',
      AUTOMATION_HEALTH_ALERT_REPEAT_MINUTES: '720',
      ENABLE_GROUP_ROUTING_INTEGRITY_AUDIT: 'true',
      GROUP_ROUTING_INTEGRITY_CRON: '10 7 * * *',
      ENABLE_MONDAY_INTERACTION_REPROCESS_QUEUE: 'true',
      MONDAY_INTERACTION_REPROCESS_QUEUE_CRON: '* * * * *'
    }
  }]
}
