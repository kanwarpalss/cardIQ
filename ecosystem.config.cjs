module.exports = {
  apps: [
    // Regular Gmail refresh uses the saved cursors and one shared connection.
    // Restart the worker on failure without restarting the web process.
    {
      name: "cardiq-gmail",
      cwd: __dirname,
      script: "scripts/gmail-refresh-worker.ts",
      args: "--run",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      min_uptime: "10s",
      max_restarts: 10,
      kill_timeout: 120_000,
      env: { NODE_ENV: "production", TZ: "Asia/Kolkata" },
    },
    // Supervisor waits for each scan to finish, then wakes on the next IST hour.
    // Public programme rules refresh every six days, with hourly retry on error.
    {
      name: "cardiq-rewards",
      cwd: __dirname,
      script: "scripts/rewards-worker.ts",
      args: "--apply --limit 2000",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      min_uptime: "10s",
      max_restarts: 10,
      env: { NODE_ENV: "production", TZ: "Asia/Kolkata" },
    },
    {
      name: "cardiq",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: "start --port 3901",
      interpreter: "/opt/homebrew/bin/node",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      min_uptime: "10s",
      max_restarts: 10,
      env: {
        NODE_ENV: "production",
      },
    },
    // Daily deal finder (scripts/find-deals.ts). Not a server: it runs once
    // and exits. PM2 starts it at 08:30 every day (cron_restart) and once
    // whenever PM2 itself starts, so a mini that was off catches up on boot;
    // the script skips itself if a good run happened in the last 6 hours.
    // autorestart:false keeps a finished run from being relaunched in a loop.
    {
      name: "cardiq-deals",
      cwd: __dirname,
      script: "scripts/find-deals.ts",
      args: "--apply",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: false,
      cron_restart: "30 8 * * *",
      env: {
        NODE_ENV: "production",
      },
    },
    // Typical points prices for Points -> Plan (scripts/refresh-prices.ts). Runs
    // once a day at 09:30, checks only places last checked a month ago, a few
    // at a time, writes its report, exits.
    {
      name: "cardiq-prices",
      cwd: __dirname,
      script: "scripts/refresh-prices.ts",
      args: "--apply",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: false,
      cron_restart: "30 9 * * *",
      env: { NODE_ENV: "production" },
    },
    // Missing-charge watch (scripts/charge-watch.ts). Same shape as the deal
    // finder: runs once a day at 07:30, writes its report, exits.
    {
      name: "cardiq-watch",
      cwd: __dirname,
      script: "scripts/charge-watch.ts",
      args: "--write",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: false,
      cron_restart: "30 7 * * *",
      env: { NODE_ENV: "production" },
    },
    // Daily money controls (scripts/controls-check.ts): unpaid and late bills,
    // missing refunds, double and test charges, points that moved without a
    // reason, statement surprises. Runs at 07:45, writes its report, exits.
    {
      name: "cardiq-controls",
      cwd: __dirname,
      script: "scripts/controls-check.ts",
      args: "--write",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: false,
      cron_restart: "45 7 * * *",
      env: { NODE_ENV: "production" },
    },
    // One small catalogue pull and a capped detail batch each night.
    {
      name: "cardiq-voucher-catalogue",
      cwd: __dirname,
      script: "scripts/refresh-voucher-catalogue.ts",
      args: "--write",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      exec_mode: "fork",
      instances: 1,
      autorestart: false,
      cron_restart: "20 3 * * *",
      env: { NODE_ENV: "production", TZ: "Asia/Kolkata", CHECK_RUN_MS: "7200000" },
    },
  ],
};
