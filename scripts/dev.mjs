// 开发编排：启动 Vite dev server（HMR），再带 VITE_DEV_SERVER_URL 拉起 Electron。
// 关闭 Electron 时一并关掉 dev server。
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import electronPath from 'electron';

const server = await createServer();
await server.listen();

const url = (server.resolvedUrls?.local?.[0] || 'http://localhost:5173/').replace(/\/$/, '');
server.printUrls();

const electron = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: url },
});

electron.on('close', async () => {
  await server.close();
  process.exit(0);
});
