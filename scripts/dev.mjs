import { spawn } from 'node:child_process';

function run(name, cmd, args, cwd) {
  const child = spawn(cmd, args, {
    cwd,
    stdio: 'pipe',
    env: { ...process.env, FORCE_COLOR: '1' },
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  return child;
}

const api = run('api', 'pnpm', ['--filter', '@iqhub/api', 'dev'], process.cwd());
const web = run('web', 'pnpm', ['--filter', '@iqhub/web', 'dev'], process.cwd());

function shutdown() {
  api.kill('SIGTERM');
  web.kill('SIGTERM');
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
