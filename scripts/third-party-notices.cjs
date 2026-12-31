'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadAsarApi } = require('./package-audit.cjs');

const root = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8').trim();

// Keep full license texts even when the packager excludes npm documentation.
function writeNotices(resourcesDir) {
  const sections = [
    'MicMore third-party notices',
    'Electron and Chromium notices are distributed separately with Electron.',
    'Speech and language models are downloaded separately. The publisher of each model sets its license.',
    'Renderer dependencies',
    read('dist/.vite/license.md'),
    'Desktop dependencies',
  ];
  const packaged = new Set(loadAsarApi().listPackage(path.join(resourcesDir, 'app.asar'))
    .map(file => file.replaceAll('\\', '/').replace(/^\/+/, '')));
  const lock = JSON.parse(read('package-lock.json'));
  const micmoreLicense = read('LICENSE');
  const groups = new Map();
  for (const [folder, meta] of Object.entries(lock.packages)) {
    if (!folder || !packaged.has(folder + '/package.json')) continue;
    if (!/^node_modules\/(?:@?[\w.-]+\/)*[\w.-]+$/.test(folder) || folder.split('/').includes('..')) {
      throw new Error('Unexpected dependency path in lockfile');
    }
    const { name } = JSON.parse(read(folder, 'package.json'));
    const files = fs.readdirSync(path.join(root, folder), { withFileTypes: true })
      .filter(file => file.isFile() && /^(licen[sc]e|notice|copying)([.-].*)?$/i.test(file.name));
    let terms = files.map(file => read(folder, file.name)).join('\n\n');
    if (!terms && name.startsWith('sherpa-onnx-')) {
      terms = read('build/licenses/sherpa-onnx.txt');
    } else if (!terms && name === 'lazy-val' && meta.license === 'MIT') {
      // The published package declares MIT and the author, with no LICENSE file.
      terms = micmoreLicense.replace(/^Copyright .*$/m, 'Copyright (c) Vladimir Krivosheev');
    }
    if (!terms) throw new Error('Missing license terms for ' + name);
    if (!groups.has(terms)) groups.set(terms, []);
    groups.get(terms).push(name + '@' + meta.version + ' (' + meta.license + ')');
  }
  if (!groups.size) throw new Error('No desktop dependencies found in package');
  for (const [terms, names] of groups) sections.push(names.join('\n'), terms);
  sections.push(
    'llama.cpp', read('build/licenses/llama.cpp.txt'), read('build/licenses/llama-jsonhpp.txt'),
    'ONNX Runtime', read('build/licenses/onnxruntime.txt'), read('build/licenses/onnxruntime-notices.txt'),
  );
  fs.writeFileSync(path.join(resourcesDir, 'THIRD_PARTY_NOTICES.txt'), sections.join('\n\n') + '\n');
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(resourcesDir, 'LICENSE.MicMore.txt'));
}

module.exports = { writeNotices };
