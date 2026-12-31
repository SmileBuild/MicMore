'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { verifyRelease } = require('../scripts/verify-release.cjs');

function releaseInput(version, tag = `v${version}`) {
  return {
    packageJson: { version },
    packageLock: {
      version,
      packages: {
        '': { version },
      },
    },
    tag,
  };
}

test('发布版本允许 stable、alpha.n 和 beta.n', () => {
  for (const version of ['0.1.0', '1.0.0', '12.34.56-alpha.1', '2.3.4-beta.12']) {
    assert.deepEqual(verifyRelease(releaseInput(version)), {
      version,
      tag: `v${version}`,
    });
  }
});

test('发布版本拒绝其他 SemVer 变体和不规范数字', () => {
  const invalidVersions = [
    '1.0',
    '01.0.0',
    '1.0.0-alpha',
    '1.0.0-alpha.0',
    '1.0.0-alpha.01',
    '1.0.0-rc.1',
    '1.0.0+build.1',
  ];

  for (const version of invalidVersions) {
    assert.throws(
      () => verifyRelease(releaseInput(version)),
      /package\.json version 必须是/,
      version,
    );
  }
});

test('发布 tag 必须与 package.json 版本严格一致', () => {
  assert.throws(() => verifyRelease(releaseInput('1.2.3', '1.2.3')), /必须严格等于 v1\.2\.3/);
  assert.throws(() => verifyRelease(releaseInput('1.2.3', 'v1.2.4')), /必须严格等于 v1\.2\.3/);
  assert.throws(() => verifyRelease(releaseInput('1.2.3', '')), /缺少发布 tag/);
});

test('锁文件顶层和根包版本必须同时匹配', () => {
  const wrongTopLevel = releaseInput('1.2.3');
  wrongTopLevel.packageLock.version = '1.2.2';
  assert.throws(() => verifyRelease(wrongTopLevel), /package-lock\.json version \(1\.2\.2\)/);

  const wrongRootPackage = releaseInput('1.2.3');
  wrongRootPackage.packageLock.packages[''].version = '1.2.2';
  assert.throws(
    () => verifyRelease(wrongRootPackage),
    /package-lock\.json packages\[""\]\.version \(1\.2\.2\)/,
  );
});

test('Windows 发布候选在同一工作区完成版本、应用、打包和校验，不能直接发布', () => {
  const workflow = fs.readFileSync(
    path.resolve(__dirname, '../.github/workflows/release.yml'), 'utf8',
  );
  const pkg = require('../package.json');
  assert.match(workflow, /contents: read/);
  assert.doesNotMatch(workflow, /contents: write|secrets\.|gh release create/);
  assert.match(workflow, /npm ci[\s\S]*verify:release[\s\S]*build:native[\s\S]*npm run check[\s\S]*test:e2e[\s\S]*npm run dist[\s\S]*test:windows-package[\s\S]*checksums[\s\S]*upload-artifact/);
  assert.match(pkg.scripts.dist, /build:renderer && node scripts\/build-desktop\.mjs win --publish never$/);
  assert.equal(pkg.build.productName, 'MicMore');
  assert.equal(pkg.build.appId, 'io.github.smilebuild.micmore');
  assert.equal(pkg.build.publish[0].repo, 'MicMore');
  assert.equal(pkg.build.publish[0].owner, 'SmileBuild');
  assert.deepEqual(pkg.build.win.extraResources[0].filter, ['micmore-native.exe']);
  assert.equal(pkg.license, 'MIT');
});
