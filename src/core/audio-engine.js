import { DRUM_BY_ID } from "./drums.js";
import { synthesizeDrum } from "./drum-synthesis.js";
import { VoiceAllocator } from "./voice-allocator.js";

/**
 * 低延迟 Web Audio 混音引擎。
 *  - 音频上下文只建一次，所有鼓槌声部共享同一个 master bus；
 *  - 每次敲击覆盖一个独立 BufferSource + GainNode，不截断上一声（满 64 声部才抢占最老声部）；
 *  - 到达即 source.start(ctx.currentTime)，不做人为 lookahead，不经过网络或外部服务。
 */
export class DrumAudioEngine {
  constructor({ maxVoices = 64, volume = 0.8, contextFactory = null, voicesChanged = null, stateChanged = null } = {}) {
    this.maxVoices = maxVoices;
    this.volume = clamp01(volume);
    this.contextFactory = contextFactory;
    this.voicesChanged = voicesChanged;
    this.stateChanged = stateChanged;
    this.context = null;
    this.master = null;
    this.compressor = null;
    this.analyser = null;
    this.buffers = new Map();
    this.allocator = new VoiceAllocator(maxVoices);
    this.nodes = new Map();
    this.initializing = null;
    this.lastPlayedVoice = null;
  }

  isReady() {
    return Boolean(this.context && this.master && this.buffers.size === 8 && this.context.state !== "closed");
  }

  canPlay() {
    return this.isReady();
  }

  async init() {
    if (this.isReady()) {
      if (this.context.state === "suspended") await this.context.resume().catch(() => {});
      return this;
    }
    if (this.initializing) return this.initializing;
    this.initializing = this.#initialize();
    try {
      return await this.initializing;
    } finally {
      this.initializing = null;
    }
  }

  async #initialize() {
    // 这个 async 方法在第一个 await 前同步执行：必须在用户手势调用栈里立刻创建 AudioContext，
    // 不能先排进 microtask，否则浏览器自动播放策略可能拒绝 resume()。
    let context;
    if (this.contextFactory) {
      context = this.contextFactory();
      if (context && typeof context.then === "function") context = await context;
    } else {
      const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Ctor) throw new Error("当前环境没有 Web Audio API");
      context = new Ctor({ latencyHint: "interactive" });
    }
    this.context = context;
    this.#buildGraph();
    this.#buildKit();
    if (typeof context.resume === "function" && context.state === "suspended") {
      await context.resume().catch(() => {});
    }
    if ("onstatechange" in context) {
      context.onstatechange = () => this.stateChanged?.(this.getTelemetry());
    }
    this.stateChanged?.(this.getTelemetry());
    this.voicesChanged?.(0, this.maxVoices);
    return this;
  }

  #buildGraph() {
    const context = this.context;
    this.master = context.createGain();
    this.master.gain.value = this.volume;
    this.compressor = context.createDynamicsCompressor();
    this.compressor.threshold.value = -12;
    this.compressor.knee.value = 16;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.12;
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.75;
    this.master.connect(this.compressor);
    this.compressor.connect(this.analyser);
    this.analyser.connect(context.destination);
  }

  #buildKit() {
    const sampleRate = this.context.sampleRate;
    for (const drum of Object.values(DRUM_BY_ID)) {
      const samples = synthesizeDrum(drum.id, sampleRate);
      const buffer = this.context.createBuffer(1, samples.length, sampleRate);
      if (typeof buffer.copyToChannel === "function") buffer.copyToChannel(samples, 0);
      else buffer.getChannelData(0).set(samples);
      this.buffers.set(drum.id, buffer);
    }
  }

  /**
   * 同步触发一次发声。必须在用户手势或已解锁的上下文中调用。
   * @returns {{voiceId:number, activeVoices:number, stolenVoiceId:number|null, startedAt:number}}
   */
  play(soundId, { velocity = 100 } = {}) {
    const context = this.context;
    const buffer = this.buffers.get(soundId);
    if (!context || !buffer || !this.master) {
      throw new Error("音频引擎尚未就绪");
    }
    if (context.state === "closed") throw new Error("音频上下文已关闭");
    if (context.state === "suspended" && typeof context.resume === "function") {
      context.resume().catch(() => {});
    }

    const startedAt = context.currentTime;
    const drum = DRUM_BY_ID[soundId];
    const allocation = this.allocator.allocate(startedAt);
    if (allocation.stolenVoiceId !== null) this.#steal(allocation.stolenVoiceId);

    const source = context.createBufferSource();
    source.buffer = buffer;
    const voiceGain = context.createGain();
    const strength = Math.pow(Math.min(127, Math.max(0, velocity)) / 127, 1.55);
    const peakGain = drum.gain * Math.max(0.015, strength);
    voiceGain.gain.setValueAtTime(peakGain, startedAt);
    source.connect(voiceGain);
    voiceGain.connect(this.master);

    const voiceId = allocation.id;
    this.nodes.set(voiceId, { source, gain: voiceGain, stolen: false });
    source.onended = () => {
      const node = this.nodes.get(voiceId);
      if (!node) return;
      this.nodes.delete(voiceId);
      this.allocator.release(voiceId);
      this.voicesChanged?.(this.allocator.activeCount, this.maxVoices);
    };
    // 关键延迟路径：不等定时器，直接落在当前音频块。
    source.start(startedAt);
    this.voicesChanged?.(this.allocator.activeCount, this.maxVoices);
    const result = {
      voiceId,
      activeVoices: this.allocator.activeCount,
      stolenVoiceId: allocation.stolenVoiceId,
      startedAt,
    };
    this.lastPlayedVoice = result;
    return result;
  }

  #steal(voiceId) {
    const node = this.nodes.get(voiceId);
    if (!node) return;
    node.stolen = true;
    this.nodes.delete(voiceId);
    this.allocator.release(voiceId);
    try {
      node.source.stop();
    } catch {
      // 已经自然结束的声部无需再 stop。
    }
  }

  setVolume(volume) {
    this.volume = clamp01(volume);
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.012);
    }
  }

  getWaveform(target = null) {
    if (!this.analyser || !this.isReady()) return null;
    const wave = target ?? new Uint8Array(this.analyser.frequencyBinCount);
    if (wave.length !== this.analyser.frequencyBinCount) {
      throw new RangeError("波形缓冲区长度必须等于 analyser.frequencyBinCount");
    }
    this.analyser.getByteTimeDomainData(wave);
    return wave;
  }

  getTelemetry() {
    const context = this.context;
    const baseLatency = Number(context?.baseLatency) || 0;
    const outputLatency = Number(context?.outputLatency) || 0;
    return {
      state: !context ? "idle" : context.state,
      sampleRate: Number(context?.sampleRate) || null,
      baseLatencyMs: baseLatency * 1000,
      outputLatencyMs: outputLatency * 1000,
      bufferLatencyMs: (baseLatency + outputLatency) * 1000,
      activeVoices: this.allocator.activeCount,
      maxVoices: this.maxVoices,
    };
  }
}

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.8;
  return Math.min(1, Math.max(0, number));
}
