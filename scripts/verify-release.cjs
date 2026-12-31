'use strict';

const fs = require('node:fs');
const path = require('node:path');

const RELEASE_VERSION_PATTERN = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta)\.[1-9]\d*)?$/;

function verifyRelease({ packageJson, packageLock, tag }) {
  const errors = [];
  const packageVersion = packageJson?.version;
  const lockVersion = packageLock?.version;
  const lockRootVersion = packageLock?.packages?.['']?.version;

  if (typeof packageVersion !== 'string' || !RELEASE_VERSION_PATTERN.test(packageVersion)) {
    errors.push(
      'package.json version 必须是 x.y.z、x.y.z-alpha.n 或 x.y.z-beta.n（数字不得有前导零，n 从 1 开始）',
    );
  }

  if (lockVersion !== packageVersion) {
    errors.push(`package-lock.json version (${lockVersion ?? '缺失'}) 与 package.json (${packageVersion ?? '缺失'}) 不一致`);
  }
  if (lockRootVersion !== packageVersion) {
    errors.push(
      `package-lock.json packages[""].version (${lockRootVersion ?? '缺失'}) `
      + `与 package.json (${packageVersion ?? '缺失'}) 不一致`,
    );
  }

  const expectedTag = typeof packageVersion === 'string' ? `v${packageVersion}` : null;
  if (typeof tag !== 'string' || !tag) {
    errors.push('缺少发布 tag');
  } else if (tag !== expectedTag) {
    errors.push(`发布 tag (${tag}) 必须严格等于 ${expectedTag}`);
  }

  if (errors.length) {
    throw new Error(`发布版本校验失败:\n- ${errors.join('\n- ')}`);
  }

  return { version: packageVersion, tag };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function verifyReleaseFiles({ rootDir = path.resolve(__dirname, '..'), tag } = {}) {
  return verifyRelease({
    packageJson: readJson(path.join(rootDir, 'package.json')),
    packageLock: readJson(path.join(rootDir, 'package-lock.json')),
    tag,
  });
}

if (require.main === module) {
  try {
    const result = verifyReleaseFiles({
      tag: process.argv[2] || process.env.GITHUB_REF_NAME,
    });
    console.log(`[release-verify] ${result.tag} 版本与锁文件一致`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

module.exports = {
  RELEASE_VERSION_PATTERN,
  verifyRelease,
  verifyReleaseFiles,
};
