import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [requestedTarget, ...builderArgs] = process.argv.slice(2);

if (!requestedTarget) {
  throw new Error('缺少打包平台参数（win、mac 或 current）');
}

const currentTarget = process.platform === 'win32'
  ? 'win'
  : process.platform === 'darwin'
    ? 'mac'
    : null;
const target = requestedTarget === 'current' ? currentTarget : requestedTarget;
const requiredHost = target === 'win' ? 'win32' : target === 'mac' ? 'darwin' : null;

if (!requiredHost) {
  throw new Error(`不支持的打包平台: ${requestedTarget}`);
}

if (process.platform !== requiredHost) {
  throw new Error(
    `${target === 'win' ? 'Windows' : 'macOS'} 安装包必须在 ${target === 'win' ? 'Windows' : 'macOS'} 主机上构建；`
    + `当前主机是 ${process.platform}，跨平台构建会混入错误的原生推理库。`,
  );
}

if (target === 'win') {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./build-native.mjs', import.meta.url))], { stdio: 'inherit' });
  if (result.error || result.status) throw result.error || new Error('Windows 原生构建失败');
}

const builderCli = fileURLToPath(new URL('../node_modules/electron-builder/cli.js', import.meta.url));
const child = spawn(process.execPath, [builderCli, `--${target}`, ...builderArgs], {
  stdio: 'inherit',
  env: process.env,
});

child.on('error', (error) => {
  console.error(error);
  process.exitCode = 1;
});

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`electron-builder 被信号 ${signal} 中止`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = code ?? 1;
});
