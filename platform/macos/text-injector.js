'use strict';

const { spawn } = require('child_process');

const CAPTURE_TIMEOUT_MS = 2000;
const MAX_CAPTURE_OUTPUT_BYTES = 4096;

function normalizeBundleId(value) {
  const text = String(value || '').trim();
  return /^[a-z0-9][a-z0-9.-]{0,199}$/i.test(text) ? text : '';
}

function normalizePid(value) {
  const text = String(value || '').trim();
  return /^\d+$/.test(text) && text !== '0' ? text : '0';
}

function normalizeTarget(target) {
  const bundleId = normalizeBundleId(target?.bundleId);
  const pid = normalizePid(target?.pid);
  return !bundleId || pid === '0' ? null : { bundleId, pid };
}

class MacOSTextInjector {
  constructor({ spawnProcess = spawn, now = () => Date.now() } = {}) {
    this.spawnProcess = spawnProcess;
    this.now = now;
  }

  captureTarget({ includeProcessName = false, signal } = {}) {
    const expression = includeProcessName
      ? 'tell application "System Events" to tell first application process whose frontmost is true to return (bundle identifier as text) & "|" & (unix id as text) & "|" & (name as text)'
      : 'tell application "System Events" to tell first application process whose frontmost is true to return (bundle identifier as text) & "|" & (unix id as text)';

    return new Promise((resolve) => {
      let child;
      let output = '';
      let outputBytes = 0;
      let settled = false;
      let timer = null;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const stop = () => {
        try { child?.kill(); } catch {}
        finish(null);
      };
      const onAbort = () => stop();

      if (signal?.aborted) {
        finish(null);
        return;
      }

      try {
        child = this.spawnProcess(
          'osascript',
          ['-e', expression],
          { stdio: ['ignore', 'pipe', 'ignore'] },
        );
        timer = setTimeout(stop, CAPTURE_TIMEOUT_MS);
        signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout?.on('data', (data) => {
          outputBytes += data.length;
          if (outputBytes > MAX_CAPTURE_OUTPUT_BYTES) {
            stop();
            return;
          }
          output += data.toString();
        });
        child.on('close', (code) => {
          if (code !== 0 || outputBytes > MAX_CAPTURE_OUTPUT_BYTES) {
            finish(null);
            return;
          }
          const [rawBundleId, rawPid, rawProcessName = ''] = output.trim().split('|', 3);
          const bundleId = normalizeBundleId(rawBundleId);
          const pid = normalizePid(rawPid);
          if (!bundleId || pid === '0') {
            finish(null);
            return;
          }
          const processName = includeProcessName
            ? rawProcessName.trim().replace(/[^a-z0-9+_. -]/gi, '').slice(0, 80)
            : '';
          finish(Object.freeze({
            platform: 'darwin',
            bundleId,
            pid,
            processName,
            capturedAt: this.now(),
          }));
        });
        child.on('error', () => finish(null));
      } catch {
        finish(null);
      }
    });
  }

  paste(target) {
    return this._sendCommandKey(target, 'v');
  }

  undo(target) {
    return this._sendCommandKey(target, 'z');
  }

  _sendCommandKey(target, key) {
    const normalized = normalizeTarget(target);
    if (!normalized || !/^[vz]$/.test(key)) return Promise.resolve(false);
    const script = `on run argv
set targetBundle to item 1 of argv
set targetPid to (item 2 of argv) as integer
set keyValue to item 3 of argv
tell application "System Events"
  set matches to every application process whose bundle identifier is targetBundle
  repeat with targetProcess in matches
    if (unix id of targetProcess) is targetPid then
      set frontmost of targetProcess to true
      delay 0.06
      keystroke keyValue using {command down}
      return "ok"
    end if
  end repeat
end tell
return "missing"
end run`;

    return new Promise((resolve) => {
      let output = '';
      let outputBytes = 0;
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      try {
        const child = this.spawnProcess(
          'osascript',
          ['-e', script, normalized.bundleId, normalized.pid, key],
          { stdio: ['ignore', 'pipe', 'ignore'] },
        );
        const timer = setTimeout(() => {
          try { child.kill(); } catch {}
          finish(false);
        }, 2500);
        child.stdout?.on('data', (data) => {
          outputBytes += data.length;
          if (outputBytes > MAX_CAPTURE_OUTPUT_BYTES) {
            try { child.kill(); } catch {}
            finish(false);
            return;
          }
          output += data.toString();
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          finish(code === 0 && outputBytes <= MAX_CAPTURE_OUTPUT_BYTES && output.trim() === 'ok');
        });
        child.on('error', () => {
          clearTimeout(timer);
          finish(false);
        });
      } catch {
        finish(false);
      }
    });
  }
}

module.exports = {
  CAPTURE_TIMEOUT_MS,
  MAX_CAPTURE_OUTPUT_BYTES,
  MacOSTextInjector,
  normalizeBundleId,
  normalizePid,
};
