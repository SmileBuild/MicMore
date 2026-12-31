'use strict';

const crypto = require('crypto');
const { splitTextForSpeech } = require('./text-chunks');

/**
 * 一次朗读的生命周期：分批合成 → 逐批交给播放端 → 播放端报告结束，或被停止/出错/超时。
 *
 * 同一时间只有一次朗读；开始新的朗读会先停掉旧的。合成与播放通过回调注入，
 * 本模块不依赖 Electron，也不保留音频。
 */
class SpeechSession {
  constructor({
    onStart = () => {},
    onChunk = () => {},
    onStop = () => {},
    idFactory = () => crypto.randomUUID(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  } = {}) {
    this.onStart = onStart;
    this.onChunk = onChunk;
    this.onStop = onStop;
    this.idFactory = idFactory;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.current = null;
  }

  get active() {
    return this.current !== null;
  }

  get playbackId() {
    return this.current?.playbackId || '';
  }

  // synthesize(text, signal) → { pcm: Buffer, sampleRate }
  // source 说明朗读的是什么（选中文字、答案、译文、试听），只用于界面提示。
  start({ text, synthesize, source = "" }) {
    this.stop('replaced');
    const { chunks, truncated } = splitTextForSpeech(text);
    if (!chunks.length) return { playbackId: '', done: Promise.resolve({ reason: 'empty' }) };

    const controller = new AbortController();
    const session = { playbackId: this.idFactory(), controller, timer: null, resolve: null };
    const done = new Promise((resolve) => { session.resolve = resolve; });
    this.current = session;
    try { this.onStart({ playbackId: session.playbackId, truncated, source }); } catch {}

    void (async () => {
      let seconds = 0;
      try {
        for (let index = 0; index < chunks.length; index += 1) {
          const audio = await synthesize(chunks[index], controller.signal);
          if (this.current !== session) return;
          seconds += audio.pcm.length / 2 / audio.sampleRate;
          this.onChunk({
            playbackId: session.playbackId,
            seq: index,
            final: index === chunks.length - 1,
            sampleRate: audio.sampleRate,
            pcm: audio.pcm,
          });
        }
        // 播放端没有报告结束时（窗口崩溃、音频设备异常）按音频时长兜底收尾。
        if (this.current === session) {
          session.timer = this.setTimer(
            () => this._settle(session, { reason: 'timeout' }),
            Math.ceil(seconds * 1000) + 5000,
          );
        }
      } catch (error) {
        this._settle(session, { reason: 'error', error: error?.message || '朗读失败' });
      }
    })();

    return { playbackId: session.playbackId, done };
  }

  // 播放端播完最后一批后调用。
  finish(playbackId) {
    if (!this.current || this.current.playbackId !== playbackId) return false;
    return this._settle(this.current, { reason: 'ended' });
  }

  stop(reason = 'stopped') {
    if (!this.current) return false;
    return this._settle(this.current, { reason });
  }

  _settle(session, result) {
    if (this.current !== session) return false;
    this.current = null;
    if (session.timer) this.clearTimer(session.timer);
    try { session.controller.abort(); } catch {}
    const settled = { ...result, playbackId: session.playbackId };
    try { this.onStop(settled); } catch {}
    session.resolve(settled);
    return true;
  }
}

module.exports = { SpeechSession };
