'use strict';

function normalizePlatform(platform) {
  if (platform === 'win' || platform === 'win32') return 'win32';
  if (platform === 'mac' || platform === 'darwin') return 'darwin';
  if (platform === 'linux') return 'linux';
  throw new Error(`不支持的原生运行时平台: ${platform}`);
}

function getBundledLlamaGpuMode(platform = process.platform, arch = process.arch) {
  const normalized = normalizePlatform(platform);
  return normalized === 'darwin' && arch === 'arm64' ? 'metal' : false;
}

function getRequiredNativePackages(platform = process.platform, arch = process.arch) {
  const normalized = normalizePlatform(platform);

  if (!['x64', 'arm64'].includes(arch)) {
    throw new Error(`不支持的原生运行时架构: ${arch}`);
  }

  if (normalized === 'win32' && arch !== 'x64') {
    throw new Error('Windows 发行包目前只支持 x64');
  }

  if (normalized === 'linux' && arch !== 'x64') {
    throw new Error('Linux 校验目前只支持 x64');
  }

  const llamaPlatform = normalized === 'win32' ? 'win' : normalized === 'darwin' ? 'mac' : 'linux';
  const sherpaPlatform = normalized === 'win32' ? 'win' : normalized;
  const llamaSuffix = normalized === 'darwin' && arch === 'arm64' ? `${arch}-metal` : arch;

  return {
    platform: normalized,
    arch,
    llama: `@node-llama-cpp/${llamaPlatform}-${llamaSuffix}`,
    sherpa: `sherpa-onnx-${sherpaPlatform}-${arch}`,
  };
}

module.exports = {
  getBundledLlamaGpuMode,
  getRequiredNativePackages,
  normalizePlatform,
};
