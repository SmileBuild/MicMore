'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { getBundledLlamaGpuMode, getRequiredNativePackages } = require('../core/native-runtime');
const { auditPackagedApp, validatePackagedFiles } = require('../scripts/package-audit.cjs');

const appBuilderDir = path.dirname(require.resolve('app-builder-lib'));
const { minimatch } = require(require.resolve('minimatch', { paths: [appBuilderDir] }));

function validManifest(platform, arch) {
  const expected = getRequiredNativePackages(platform, arch);
  const llamaPrefix = `node_modules/${expected.llama}`;
  const sherpaPrefix = `node_modules/${expected.sherpa}`;
  const extension = platform === 'win32' ? '.dll' : platform === 'darwin' ? '.dylib' : '.so';
  const recorderHtml = 'dist/src/recorder/index.html';
  const settingsHtml = 'dist/src/settings/index.html';
  const appFiles = [
    'main.js',
    'preload-recorder.js',
    'preload-settings.js',
    'package.json',
    recorderHtml,
    settingsHtml,
    'dist/assets/recorder.js',
    'dist/assets/settings.js',
    'dist/assets/shared.css',
  ];
  const packagedFiles = [
    ...appFiles,
    `${llamaPrefix}/dist/index.js`,
    `${llamaPrefix}/package.json`,
    `${llamaPrefix}/bins/runtime/_nlcBuildMetadata.json`,
    `${llamaPrefix}/bins/runtime/llama-addon.node`,
    `${llamaPrefix}/bins/runtime/libllama${extension}`,
    `${sherpaPrefix}/sherpa-onnx.node`,
    `${sherpaPrefix}/libsherpa${extension}`,
    'node_modules/node-llama-cpp/llama/binariesGithubRelease.json',
  ];
  return {
    packagedFiles,
    unpackedFiles: [
      `${llamaPrefix}/bins/runtime/llama-addon.node`,
      `${llamaPrefix}/bins/runtime/libllama${extension}`,
      `${sherpaPrefix}/sherpa-onnx.node`,
      `${sherpaPrefix}/libsherpa${extension}`,
    ],
    platform,
    arch,
    unpackedBytes: 300 * 1024 * 1024,
    fileSizes: Object.fromEntries(appFiles.map((file) => [file, 128])),
    htmlContents: {
      [recorderHtml]: [
        '<script type="module" src="../../assets/recorder.js?build=1"></script>',
        '<link rel="stylesheet" href="../../assets/shared.css">',
      ].join(''),
      [settingsHtml]: [
        '<script type="module" src="../../assets/settings.js"></script>',
        '<link rel="stylesheet" href="../../assets/shared.css#theme">',
        '<img src="data:image/png;base64,AAAA">',
        '<link rel="preconnect" href="https://example.com">',
      ].join(''),
    },
  };
}

test('发行运行时在 Windows 使用通用 CPU，在 Apple Silicon 使用 Metal', () => {
  assert.equal(getBundledLlamaGpuMode('win32', 'x64'), false);
  assert.equal(getBundledLlamaGpuMode('darwin', 'x64'), false);
  assert.equal(getBundledLlamaGpuMode('darwin', 'arm64'), 'metal');
});

test('正确平台与架构的精简原生依赖能够通过审计', () => {
  for (const [platform, arch] of [['win32', 'x64'], ['darwin', 'x64'], ['darwin', 'arm64']]) {
    const result = validatePackagedFiles(validManifest(platform, arch));
    assert.deepEqual(result.errors, [], `${platform}/${arch}: ${result.errors.join(', ')}`);
  }
});

test('发行包必须拒绝测试截图、模型、运行数据、构建缓存和密钥', () => {
  const unexpected = [
    'test-results/desktop/home.png', '.cache/windows-acceptance/example.png',
    'assets/brand/draft.png', 'src/settings/secret.tsx', 'docs/notes.md',
    'core/config.json', 'core/secrets.json', 'platform/windows/.env.local',
    'asr/model.onnx', 'dist/assets/trace.jsonl', 'dist/assets/account.js.map',
    'node_modules/example/.npmrc', 'node_modules/example/signing.pfx',
    'node_modules/example/../config.json', 'resources/native/debug.exe',
  ];
  const manifest = validManifest('win32', 'x64');
  manifest.packagedFiles.push(...unexpected);
  manifest.unpackedFiles.push('node_modules/example/private.key');
  const { errors } = validatePackagedFiles(manifest);
  for (const file of [...unexpected, 'node_modules/example/private.key']) {
    assert.ok(errors.includes('发行包包含未获准的文件: ' + file), file);
  }
});

test('真实 ASAR 的嵌套页面与资源可在宿主系统上读取并完成审计', async (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'micmore-asar-audit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const appOutDir = path.join(root, 'app');
  const resourcesDir = path.join(appOutDir, 'resources');
  const manifest = validManifest('win32', 'x64');
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  for (const file of manifest.packagedFiles) {
    write(path.join(source, file), manifest.htmlContents[file] || 'fixture');
  }
  fs.mkdirSync(resourcesDir, { recursive: true });
  const { createPackageWithOptions } = require(require.resolve('@electron/asar', { paths: [appBuilderDir] }));
  await createPackageWithOptions(source, path.join(resourcesDir, 'app.asar'), { unpackDir: 'node_modules' });
  const pe = Buffer.alloc(128);
  pe.write('MZ'); pe.writeUInt32LE(64, 0x3c);
  pe.write('PE\0\0', 64); pe.writeUInt16LE(0x8664, 68);
  write(path.join(resourcesDir, 'native/micmore-native.exe'), pe);
  for (const locale of ['en-US', 'zh-CN']) write(path.join(appOutDir, `locales/${locale}.pak`), 'fixture');
  const result = auditPackagedApp({ appOutDir, resourcesDir, platform: 'win32', arch: 'x64' });
  assert.deepEqual(result.errors, []);
});

test('审计会拒绝错误平台、GPU 后端、源码和超大产物', () => {
  const manifest = validManifest('win32', 'x64');
  manifest.packagedFiles.push(
    'node_modules/@node-llama-cpp/linux-x64/dist/index.js',
    'node_modules/@node-llama-cpp/win-x64-cuda/dist/index.js',
    'node_modules/sherpa-onnx-linux-x64/sherpa-onnx.node',
    'node_modules/node-llama-cpp/llama/llama.cpp/CMakeLists.txt',
  );
  manifest.unpackedFiles.push('node_modules/@node-llama-cpp/linux-x64/bins/runtime/libllama.so');
  manifest.unpackedBytes = 900 * 1024 * 1024;

  const result = validatePackagedFiles(manifest);
  assert.ok(result.errors.some((error) => error.includes('linux-x64')));
  assert.ok(result.errors.some((error) => error.includes('win-x64-cuda')));
  assert.ok(result.errors.some((error) => error.includes('llama.cpp 源码')));
  assert.ok(result.errors.some((error) => error.includes('其他平台的动态库')));
  assert.ok(result.errors.some((error) => error.includes('超过上限')));
});

test('审计要求主进程、分权 preload 和两个渲染入口均存在且非空', () => {
  const requiredFiles = [
    'main.js',
    'preload-recorder.js',
    'preload-settings.js',
    'package.json',
    'dist/src/recorder/index.html',
    'dist/src/settings/index.html',
  ];

  for (const missingFile of requiredFiles) {
    const manifest = validManifest('win32', 'x64');
    manifest.packagedFiles = manifest.packagedFiles.filter((file) => file !== missingFile);
    const result = validatePackagedFiles(manifest);
    assert.ok(
      result.errors.some((error) => error.includes(`缺少应用入口文件: ${missingFile}`)),
      `${missingFile}: ${result.errors.join(', ')}`,
    );
  }

  const emptyManifest = validManifest('win32', 'x64');
  emptyManifest.fileSizes['preload-recorder.js'] = 0;
  const emptyResult = validatePackagedFiles(emptyManifest);
  assert.ok(emptyResult.errors.some((error) => error.includes('应用入口文件为空: preload-recorder.js')));

  const legacyManifest = validManifest('win32', 'x64');
  legacyManifest.packagedFiles.push('preload.js');
  const legacyResult = validatePackagedFiles(legacyManifest);
  assert.ok(legacyResult.errors.some((error) => error.includes('不得包含旧的全权限 preload.js')));
});

test('审计拒绝 HTML 引用缺失或为空的本地资源，但忽略远程与内联 URL', () => {
  const missingManifest = validManifest('win32', 'x64');
  missingManifest.packagedFiles = missingManifest.packagedFiles
    .filter((file) => file !== 'dist/assets/recorder.js');
  const missingResult = validatePackagedFiles(missingManifest);
  assert.ok(missingResult.errors.some(
    (error) => error.includes('渲染入口引用的本地资源不存在: dist/assets/recorder.js'),
  ));
  assert.ok(!missingResult.errors.some((error) => error.includes('example.com')));
  assert.ok(!missingResult.errors.some((error) => error.includes('data:image')));

  const emptyManifest = validManifest('win32', 'x64');
  emptyManifest.fileSizes['dist/assets/shared.css'] = 0;
  const emptyResult = validatePackagedFiles(emptyManifest);
  assert.ok(emptyResult.errors.some(
    (error) => error.includes('渲染入口引用的本地资源为空: dist/assets/shared.css'),
  ));
});

test('不支持的 Windows 架构会在构建审计前明确失败', () => {
  assert.throws(() => getRequiredNativePackages('win32', 'arm64'), /只支持 x64/);
});

test('打包过滤规则仅保留目标架构需要的原生包', () => {
  const build = require('../package.json').build;
  const isExcluded = (patterns, file, arch) => patterns.some((pattern) => (
    pattern.startsWith('!')
    && minimatch(file, pattern.slice(1).replaceAll('${arch}', arch), { dot: true })
  ));

  const cases = [
    [build.files, 'node_modules/@node-llama-cpp/win-x64/bin', 'x64', false],
    [build.files, 'node_modules/@node-llama-cpp/win-x64-cuda/bin', 'x64', true],
    [build.files, 'node_modules/@node-llama-cpp/linux-x64/bin', 'x64', true],
    [build.files, 'node_modules/sherpa-onnx-win-x64/addon', 'x64', false],
    [build.files, 'node_modules/sherpa-onnx-win-arm64/addon', 'x64', true],
    [build.files, 'node_modules/@node-llama-cpp/mac-x64/bin', 'x64', false],
    [build.files, 'node_modules/@node-llama-cpp/mac-arm64-metal/bin', 'x64', true],
    [build.files, 'node_modules/@node-llama-cpp/mac-arm64-metal/bin', 'arm64', false],
    [build.files, 'node_modules/@node-llama-cpp/mac-x64/bin', 'arm64', true],
    [build.files, 'node_modules/sherpa-onnx-darwin-arm64/addon', 'arm64', false],
    [build.files, 'node_modules/sherpa-onnx-darwin-x64/addon', 'arm64', true],
  ];

  for (const [patterns, file, arch, expected] of cases) {
    assert.equal(isExcluded(patterns, file, arch), expected, `${file} (${arch})`);
  }
  assert.deepEqual(build.electronLanguages, ['en-US', 'zh-CN']);
  assert.equal(build.afterPack, 'scripts/after-pack.cjs');
  assert.ok(build.files.includes('main.js'));
  assert.ok(build.files.includes('preload-recorder.js'));
  assert.ok(build.files.includes('preload-settings.js'));
  assert.ok(build.files.includes('dist/src/{settings,recorder}/index.html'));
  assert.ok(build.files.includes('dist/assets/*.{css,js,png}'));
  // An exclusions-only platform matcher implicitly adds **/* in electron-builder.
  assert.equal(build.win.files, undefined);
  assert.equal(build.mac.files, undefined);
  assert.ok(!build.files.includes('**/*'));
  assert.ok(!build.files.includes('preload.js'));
});
