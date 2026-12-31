'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getRequiredNativePackages, normalizePlatform } = require('../core/native-runtime');

const MIB = 1024 * 1024;
const MAX_UNPACKED_BYTES = {
  win32: 500 * MIB,
  darwin: 650 * MIB,
  linux: 500 * MIB,
};
const REQUIRED_APP_FILES = [
  'main.js',
  'preload-recorder.js',
  'preload-settings.js',
  'package.json',
  'dist/src/recorder/index.html',
  'dist/src/settings/index.html',
];
const RENDERER_HTML_ENTRIES = [
  'dist/src/recorder/index.html',
  'dist/src/settings/index.html',
];

function normalizeFile(file) {
  return file.replaceAll('\\', '/').replace(/^\/+/, '');
}

// listPackage returns directories as well as files. Treat unexpected files as
// a release error even if a builder update changes file-matcher precedence.
const APP_PATHS = [
  /^(?:main|preload-recorder|preload-settings)\.js$/,
  /^package\.json$/,
  /^assets(?:\/icon\.png)?$/,
  /^(?:asr|llm)(?:\/(?:[a-z0-9-]+\.js|catalog\.json))?$/,
  /^core(?:\/(?:[a-z0-9-]+\.js|(?:input-modes|voice-actions)\.json))?$/,
  /^platform(?:\/(?:macos|windows)(?:\/[a-z0-9-]+\.js)?)?$/,
  /^dist(?:\/src(?:\/(?:settings|recorder)(?:\/index\.html)?)?)?$/,
  /^dist\/assets(?:\/[A-Za-z0-9_-]+\.(?:js|css|png))?$/,
  /^node_modules(?:\/.+)?$/,
];
const PRIVATE_PATH = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.git|\.aws|\.ssh|\.cache|secrets\.json|credentials\.json|[^/]+\.(?:p12|pem|key|pfx|wav|onnx|gguf|jsonl|log|bak))(?:\/|$)/i;

function auditReleasePaths(paths) {
  const errors = [];
  for (const file of paths) {
    if (PRIVATE_PATH.test(file) || file.split('/').includes('..') || !APP_PATHS.some(pattern => pattern.test(file))) {
      errors.push('发行包包含未获准的文件: ' + file);
    }
  }
  return errors;
}

function listFiles(root) {
  if (!fs.existsSync(root)) return [];
  const files = [];
  const pending = [root];

  while (pending.length) {
    const directory = pending.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(absolute);
      else if (entry.isFile()) files.push(normalizeFile(path.relative(root, absolute)));
    }
  }

  return files.sort();
}

function directorySize(root) {
  let total = 0;
  const pending = [root];

  while (pending.length) {
    const directory = pending.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(absolute);
      else if (entry.isFile()) total += fs.statSync(absolute).size;
    }
  }

  return total;
}

function findLocalAssetReferences(html, htmlFile) {
  const references = new Set();
  const attributePattern = /\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

  for (const match of html.matchAll(attributePattern)) {
    const reference = (match[1] ?? match[2] ?? '').trim();
    if (
      !reference
      || reference.startsWith('#')
      || reference.startsWith('//')
      || /^[a-z][a-z\d+.-]*:/i.test(reference)
    ) {
      continue;
    }

    const withoutQuery = reference.split(/[?#]/, 1)[0];
    if (!withoutQuery) continue;
    const resolved = withoutQuery.startsWith('/')
      ? path.posix.normalize(withoutQuery)
      : path.posix.normalize(path.posix.join(path.posix.dirname(htmlFile), withoutQuery));
    const normalized = normalizeFile(resolved);
    if (normalized && normalized !== '.') references.add(normalized);
  }

  return [...references].sort();
}

function normalizeRecord(record = {}) {
  return new Map(Object.entries(record).map(([file, value]) => [normalizeFile(file), value]));
}

function validatePackagedFiles({
  packagedFiles,
  unpackedFiles,
  platform,
  arch,
  unpackedBytes = 0,
  fileSizes = {},
  htmlContents = {},
}) {
  const normalizedPlatform = normalizePlatform(platform);
  const expected = getRequiredNativePackages(normalizedPlatform, arch);
  const all = packagedFiles.map(normalizeFile);
  const unpacked = unpackedFiles.map(normalizeFile);
  const errors = auditReleasePaths(new Set([...all, ...unpacked]));
  const sizes = normalizeRecord(fileSizes);
  const htmlByFile = normalizeRecord(htmlContents);
  const llamaPrefix = `node_modules/${expected.llama}/`;
  const sherpaPrefix = `node_modules/${expected.sherpa}/`;

  function requireFile(files, predicate, message) {
    if (!files.some(predicate)) errors.push(message);
  }

  for (const file of REQUIRED_APP_FILES) {
    requireFile(all, (candidate) => candidate === file, `缺少应用入口文件: ${file}`);
    if (all.includes(file) && !(sizes.get(file) > 0)) {
      errors.push(`应用入口文件为空: ${file}`);
    }
  }
  if (all.includes('preload.js')) {
    errors.push('发行包不得包含旧的全权限 preload.js');
  }

  const checkedAssets = new Set();
  for (const htmlFile of RENDERER_HTML_ENTRIES) {
    if (!all.includes(htmlFile)) continue;
    const html = htmlByFile.get(htmlFile);
    if (typeof html !== 'string' || !html.trim()) {
      errors.push(`无法检查渲染入口内容: ${htmlFile}`);
      continue;
    }

    for (const asset of findLocalAssetReferences(html, htmlFile)) {
      if (checkedAssets.has(asset)) continue;
      checkedAssets.add(asset);
      if (!all.includes(asset)) {
        errors.push(`渲染入口引用的本地资源不存在: ${asset}`);
      } else if (!(sizes.get(asset) > 0)) {
        errors.push(`渲染入口引用的本地资源为空: ${asset}`);
      }
    }
  }

  requireFile(all, (file) => file === `${llamaPrefix}dist/index.js`, `缺少 ${expected.llama} 入口文件`);
  requireFile(all, (file) => file === `${llamaPrefix}package.json`, `缺少 ${expected.llama} 元数据`);
  requireFile(all, (file) => file.startsWith(`${llamaPrefix}bins/`) && file.endsWith('/_nlcBuildMetadata.json'), '缺少 LLM 预编译元数据');
  requireFile(unpacked, (file) => file.startsWith(`${llamaPrefix}bins/`) && file.endsWith('/llama-addon.node'), 'LLM 原生模块没有解包');
  requireFile(unpacked, (file) => file === `${sherpaPrefix}sherpa-onnx.node`, 'ASR 原生模块没有解包');
  requireFile(all, (file) => file === 'node_modules/node-llama-cpp/llama/binariesGithubRelease.json', '缺少 node-llama-cpp 启动所需版本元数据');

  const sharedLibraryExtension = normalizedPlatform === 'win32' ? '.dll' : normalizedPlatform === 'darwin' ? '.dylib' : '.so';
  requireFile(
    unpacked,
    (file) => file.startsWith(`${llamaPrefix}bins/`) && file.endsWith(sharedLibraryExtension),
    `LLM 缺少 ${sharedLibraryExtension} 动态库`,
  );
  requireFile(
    unpacked,
    (file) => file.startsWith(sherpaPrefix) && file.endsWith(sharedLibraryExtension),
    `ASR 缺少 ${sharedLibraryExtension} 动态库`,
  );

  const llamaPackages = new Set();
  const sherpaPackages = new Set();
  for (const file of all) {
    const llamaMatch = file.match(/^node_modules\/@node-llama-cpp\/([^/]+)\//);
    if (llamaMatch) llamaPackages.add(`@node-llama-cpp/${llamaMatch[1]}`);
    const sherpaMatch = file.match(/^node_modules\/(sherpa-onnx-(?:win|darwin|linux)-[^/]+)\//);
    if (sherpaMatch) sherpaPackages.add(sherpaMatch[1]);
  }

  for (const packageName of llamaPackages) {
    if (packageName !== expected.llama) errors.push(`混入了无关 LLM 原生包: ${packageName}`);
  }
  for (const packageName of sherpaPackages) {
    if (packageName !== expected.sherpa) errors.push(`混入了无关 ASR 原生包: ${packageName}`);
  }

  if (all.some((file) => file.startsWith('node_modules/node-llama-cpp/llama/llama.cpp/'))) {
    errors.push('打包产物包含不需要的 llama.cpp 源码');
  }
  if (all.includes('node_modules/node-llama-cpp/llama/gitRelease.bundle')) {
    errors.push('打包产物包含不需要的 llama.cpp Git bundle');
  }
  if (all.some((file) => file.endsWith('.gguf'))) {
    errors.push('发行包不应内置用户下载的 GGUF 模型');
  }

  const forbiddenExtensions = normalizedPlatform === 'win32'
    ? ['.so', '.dylib']
    : normalizedPlatform === 'darwin'
      ? ['.so', '.dll']
      : ['.dll', '.dylib'];
  for (const file of unpacked) {
    if (forbiddenExtensions.some((extension) => file.endsWith(extension))) {
      errors.push(`混入了其他平台的动态库: ${file}`);
      break;
    }
  }

  const maxBytes = MAX_UNPACKED_BYTES[normalizedPlatform];
  if (unpackedBytes > maxBytes) {
    errors.push(`解包后体积 ${(unpackedBytes / MIB).toFixed(1)} MiB 超过上限 ${maxBytes / MIB} MiB`);
  }

  return {
    errors,
    expected,
    unpackedBytes,
    maxBytes,
  };
}

function loadAsarApi() {
  const appBuilderDir = path.dirname(require.resolve('app-builder-lib'));
  const asarPath = require.resolve('@electron/asar', { paths: [appBuilderDir] });
  return require(asarPath);
}

function auditPackagedApp({ appOutDir, resourcesDir, platform, arch }) {
  const appAsar = path.join(resourcesDir, 'app.asar');
  if (!fs.existsSync(appAsar)) throw new Error(`找不到打包产物: ${appAsar}`);

  const { extractFile, listPackage } = loadAsarApi();
  const packagedFiles = listPackage(appAsar).map(normalizeFile);
  const packagedFileSet = new Set(packagedFiles);
  const fileSizes = {};
  const htmlContents = {};

  function readPackagedFile(file) {
    // asar resolves directory segments with the host separator on Windows.
    const content = extractFile(appAsar, path.normalize(file));
    fileSizes[file] = content.length;
    return content;
  }

  for (const file of REQUIRED_APP_FILES) {
    if (!packagedFileSet.has(file)) continue;
    const content = readPackagedFile(file);
    if (RENDERER_HTML_ENTRIES.includes(file)) htmlContents[file] = content.toString('utf8');
  }
  for (const htmlFile of RENDERER_HTML_ENTRIES) {
    const html = htmlContents[htmlFile];
    if (typeof html !== 'string') continue;
    for (const asset of findLocalAssetReferences(html, htmlFile)) {
      if (packagedFileSet.has(asset) && fileSizes[asset] === undefined) readPackagedFile(asset);
    }
  }

  const unpackedFiles = listFiles(path.join(resourcesDir, 'app.asar.unpacked'));
  const unpackedBytes = directorySize(appOutDir);
  const result = validatePackagedFiles({
    packagedFiles,
    unpackedFiles,
    platform,
    arch,
    unpackedBytes,
    fileSizes,
    htmlContents,
  });

  if (normalizePlatform(platform) === 'win32') {
    const helper = path.join(resourcesDir, 'native/micmore-native.exe');
    if (!fs.existsSync(helper)) result.errors.push('缺少 Windows 原生输入辅助程序');
    else {
      const bytes = fs.readFileSync(helper);
      const offset = bytes.length >= 64 ? bytes.readUInt32LE(0x3c) : bytes.length;
      if (bytes.length < offset + 6 || bytes.toString('ascii', 0, 2) !== 'MZ'
        || bytes.toString('ascii', offset, offset + 4) !== 'PE\0\0'
        || bytes.readUInt16LE(offset + 4) !== 0x8664) result.errors.push('原生输入辅助程序必须为有效的 Windows x64 可执行文件');
    }
    const localeDir = path.join(appOutDir, 'locales');
    const locales = fs.existsSync(localeDir)
      ? fs.readdirSync(localeDir).filter((file) => file.endsWith('.pak')).sort()
      : [];
    const allowed = new Set(['en-US.pak', 'zh-CN.pak']);
    const unexpected = locales.filter((file) => !allowed.has(file));
    if (!locales.includes('en-US.pak') || !locales.includes('zh-CN.pak')) {
      result.errors.push('Electron 中英文语言包不完整');
    }
    if (unexpected.length) result.errors.push(`混入了无关 Electron 语言包: ${unexpected.join(', ')}`);
  }

  if (result.errors.length) {
    throw new Error(`打包产物可靠性校验失败:\n- ${result.errors.join('\n- ')}`);
  }

  return result;
}

module.exports = {
  MAX_UNPACKED_BYTES,
  REQUIRED_APP_FILES,
  RENDERER_HTML_ENTRIES,
  auditPackagedApp,
  loadAsarApi,
  findLocalAssetReferences,
  validatePackagedFiles,
};
