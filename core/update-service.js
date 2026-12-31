'use strict';

function normalizeUpdateChannel(value) {
  if (value === 'alpha' || value === 'beta') return value;
  return 'latest';
}

class UpdateService {
  constructor({ updater, isPackaged, getChannel = () => 'stable', onState = () => {}, beforeInstall = () => {} }) {
    this.updater = updater;
    this.isPackaged = isPackaged;
    this.getChannel = getChannel;
    this.onState = onState;
    this.beforeInstall = beforeInstall;
    this.bound = false;
    this.state = { phase: isPackaged ? 'idle' : 'development', percent: 0 };
  }

  _emit(patch) {
    this.state = { ...this.state, ...patch };
    this.onState({ ...this.state });
  }

  start() {
    if (this.bound || !this.updater) return;
    this.bound = true;
    this.updater.autoDownload = false;
    this.updater.autoInstallOnAppQuit = false;
    this.updater.on('checking-for-update', () => this._emit({ phase: 'checking', error: '' }));
    this.updater.on('update-available', (info) => this._emit({
      phase: 'available',
      version: String(info?.version || ''),
      releaseDate: String(info?.releaseDate || ''),
      percent: 0,
    }));
    this.updater.on('update-not-available', (info) => this._emit({
      phase: 'current',
      version: String(info?.version || ''),
      percent: 0,
    }));
    this.updater.on('download-progress', (progress) => this._emit({
      phase: 'downloading',
      percent: Math.max(0, Math.min(100, Math.round(Number(progress?.percent) || 0))),
    }));
    this.updater.on('update-downloaded', (info) => this._emit({
      phase: 'downloaded',
      version: String(info?.version || this.state.version || ''),
      percent: 100,
    }));
    this.updater.on('error', () => this._emit({
      phase: 'error',
      error: '更新失败，请检查网络或稍后重试',
    }));
  }

  async check() {
    if (!this.isPackaged) {
      this._emit({ phase: 'development', error: '开发环境不检查发布更新' });
      return { ok: false, error: this.state.error };
    }
    this.start();
    const channel = normalizeUpdateChannel(this.getChannel());
    this.updater.channel = channel;
    this.updater.allowPrerelease = channel !== 'latest';
    try {
      await this.updater.checkForUpdates();
      return { ok: true };
    } catch {
      this._emit({ phase: 'error', error: '更新检查失败，请检查网络或稍后重试' });
      return { ok: false, error: this.state.error };
    }
  }

  async download() {
    if (this.state.phase !== 'available') return { ok: false, error: '当前没有可下载的更新' };
    try {
      await this.updater.downloadUpdate();
      return { ok: true };
    } catch {
      this._emit({ phase: 'error', error: '更新下载失败，请稍后重试' });
      return { ok: false, error: this.state.error };
    }
  }

  install() {
    if (this.state.phase !== 'downloaded') return { ok: false, error: '更新尚未下载完成' };
    this.beforeInstall({ version: this.state.version });
    this.updater.quitAndInstall(false, true);
    return { ok: true };
  }
}

module.exports = { UpdateService, normalizeUpdateChannel };
