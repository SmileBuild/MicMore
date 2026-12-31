'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { UpdateService, normalizeUpdateChannel } = require('../core/update-service');

class FakeUpdater extends EventEmitter {
  async checkForUpdates() { this.emit('update-available', { version: '1.1.0' }); }
  async downloadUpdate() { this.emit('download-progress', { percent: 51.2 }); this.emit('update-downloaded', { version: '1.1.0' }); }
  quitAndInstall() { this.installed = true; }
}

test('更新通道只允许 stable/latest、beta 与 alpha', () => {
  assert.equal(normalizeUpdateChannel('beta'), 'beta');
  assert.equal(normalizeUpdateChannel('alpha'), 'alpha');
  assert.equal(normalizeUpdateChannel('stable'), 'latest');
  assert.equal(normalizeUpdateChannel('nightly'), 'latest');
});

test('更新服务由检查、下载到显式安装，不自动重启', async () => {
  const updater = new FakeUpdater();
  const states = [];
  let target = '';
  const service = new UpdateService({
    updater,
    isPackaged: true,
    getChannel: () => 'beta',
    onState: (state) => states.push(state),
    beforeInstall: ({ version }) => { target = version; },
  });
  service.start();
  assert.equal(updater.autoDownload, false);
  await service.check();
  assert.equal(service.state.phase, 'available');
  assert.equal(updater.channel, 'beta');
  await service.download();
  assert.equal(service.state.phase, 'downloaded');
  assert.ok(states.some((state) => state.phase === 'downloading' && state.percent === 51));
  assert.deepEqual(service.install(), { ok: true });
  assert.equal(target, '1.1.0');
  assert.equal(updater.installed, true);
});
