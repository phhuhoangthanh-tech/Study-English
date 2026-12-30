import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

// Start server (compiled TS -> dist-server) and Vite dev client together
const compile = spawn(isWin ? 'npx.cmd' : 'npx', ['tsc', '-p', 'tsconfig.server.json'], {
  stdio: 'inherit',
  shell: isWin,
});

compile.on('exit', (code) => {
  if (code !== 0) process.exit(code ?? 1);

  const server = spawn(process.execPath, ['dist-server/server/index.js'], {
    stdio: 'inherit',
    env: { ...process.env, ALLOW_MOCK_CLOCK: process.env.ALLOW_MOCK_CLOCK ?? 'true' },
  });

  const client = spawn(npmCmd, ['run', 'dev:client'], {
    stdio: 'inherit',
    shell: isWin,
  });

  const cleanup = () => {
    server.kill('SIGTERM');
    client.kill('SIGTERM');
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
});
