'use strict';

const { createHash } = require('node:crypto');
const { createReadStream, writeFileSync } = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

const release = path.resolve(__dirname, '../release');

async function checksums() {
  const lines = [];
  for (const kind of ['setup', 'portable']) {
    const name = `MicMore-${version}-x64-${kind}.exe`;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path.join(release, name))) {
      hash.update(chunk);
    }
    lines.push(`${hash.digest('hex')}  ${name}`);
  }
  const contents = lines.join('\n') + '\n';
  writeFileSync(path.join(release, 'SHA256SUMS.txt'), contents);
  process.stdout.write(contents);
}

checksums().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
