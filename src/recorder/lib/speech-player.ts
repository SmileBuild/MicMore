// 朗读播放器：把主进程分批下发的 PCM（16 位、单声道）用 WebAudio 无缝衔接播放。
// 不使用 <audio> 或 blob URL，因此不需要放宽页面的内容安全策略。

export interface SpeechPlayer {
  enqueue(chunk: { pcm: Uint8Array; sampleRate: number; final: boolean }): void;
  stop(): void;
}

export function createSpeechPlayer(onEnded: () => void): SpeechPlayer {
  let context: AudioContext | null = null;
  let nextStart = 0;
  let stopped = false;
  const sources = new Set<AudioBufferSourceNode>();

  function enqueue(chunk: {
    pcm: Uint8Array;
    sampleRate: number;
    final: boolean;
  }) {
    if (stopped) return;
    context ||= new AudioContext();
    const frames = Math.floor(chunk.pcm.byteLength / 2);
    if (!frames) {
      if (chunk.final) onEnded();
      return;
    }
    // IPC 传来的字节可能不从偶数偏移开始，先复制再按小端 16 位读取。
    const view = new DataView(
      chunk.pcm.buffer,
      chunk.pcm.byteOffset,
      frames * 2,
    );
    const buffer = context.createBuffer(1, frames, chunk.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < frames; index += 1)
      samples[index] = view.getInt16(index * 2, true) / 32768;

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    // 每一批紧接上一批的结束时间；第一批留一点余量，避免开头被截掉。
    const startAt = Math.max(context.currentTime + 0.05, nextStart);
    nextStart = startAt + buffer.duration;
    sources.add(source);
    source.onended = () => {
      sources.delete(source);
      if (chunk.final && !stopped) onEnded();
    };
    source.start(startAt);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    for (const source of sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // 尚未开始或已经结束的节点会抛错，忽略即可。
      }
    }
    sources.clear();
    void context?.close().catch(() => {});
    context = null;
  }

  return { enqueue, stop };
}
