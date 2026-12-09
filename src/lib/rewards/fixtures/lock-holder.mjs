// Test-only readiness signal emitted after lockf has acquired its kernel lock.
process.stdout.write(`ready:${process.pid}\n`);
setTimeout(() => {}, 30000);
