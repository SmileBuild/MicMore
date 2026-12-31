'use strict';

const { auditPackagedApp } = require('./package-audit.cjs');
const { writeNotices } = require('./third-party-notices.cjs');
const path = require('node:path');

const ARCH_NAMES = ['ia32', 'x64', 'armv7l', 'arm64', 'universal'];

exports.afterPack = async function afterPack(context) {
  const arch = typeof context.arch === 'string' ? context.arch : ARCH_NAMES[context.arch];
  if (!arch) throw new Error(`无法识别 electron-builder 架构值: ${context.arch}`);
  const resourcesDir = context.packager.getResourcesDir(context.appOutDir);
  writeNotices(resourcesDir);
  if (context.electronPlatformName === 'win32') {
    // Extra resource executables must participate in the same certificate policy.
    await context.packager.signIf(path.join(resourcesDir, 'native/micmore-native.exe'));
  }
  const result = auditPackagedApp({
    appOutDir: context.appOutDir,
    resourcesDir,
    platform: context.electronPlatformName,
    arch,
  });

  console.log(
    `[package-audit] ${result.expected.platform}/${result.expected.arch} 通过，`
    + `解包后 ${(result.unpackedBytes / 1024 / 1024).toFixed(1)} MiB`,
  );
};
