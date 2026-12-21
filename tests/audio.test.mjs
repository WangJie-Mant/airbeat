import test from "node:test";
import assert from "node:assert/strict";
import { DRUMS } from "../src/core/drums.js";
import { synthesizeDrum, synthesizeKit } from "../src/core/drum-synthesis.js";
import { DrumAudioEngine } from "../src/core/audio-engine.js";

class FakeParam {
  constructor(value = 0) {
    this.value = value;
  }
  setValueAtTime(value) {
    this.value = value;
  }
  setTargetAtTime(value) {
    this.value = value;
  }
}

class FakeGain {
  constructor(context) {
    this.context = context;
    this.gain = new FakeParam(1);
    this.outputs = [];
  }
  connect(destination) {
    this.outputs.push(destination);
    this.context.connections.push([this, destination]);
    return destination;
  }
}

class FakeCompressor extends FakeGain {
  constructor(context) {
    super(context);
    this.threshold = new FakeParam(0);
    this.knee = new FakeParam(0);
    this.ratio = new FakeParam(1);
    this.attack = new FakeParam(0);
    this.release = new FakeParam(0);
    this.reduction = 0;
  }
}

class FakeAnalyser extends FakeGain {
  constructor(context) {
    super(context);
    this._fftSize = 2048;
    this.smoothingTimeConstant = 0;
  }
  get fftSize() {
    return this._fftSize;
  }
  set fftSize(value) {
    this._fftSize = value;
  }
  get frequencyBinCount() {
    return this._fftSize / 2;
  }
  getByteTimeDomainData(target) {
    target.fill(128);
    if (target.length) {
      target[0] = 132;
      target[Math.floor(target.length / 2)] = 100;
    }
  }
}

class FakeBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }
  copyToChannel(source, channel = 0) {
    this.channels[channel].set(source);
  }
}

class FakeSource {
  constructor(context) {
    this.context = context;
    this.buffer = null;
    this.destination = null;
    this.startedAt = null;
    this.stopped = false;
    this.stopCalls = 0;
    this.onended = null;
  }
  connect(destination) {
    this.destination = destination;
    return destination;
  }
  start(when = 0) {
    this.startedAt = when;
    this.context.started.push(this);
  }
  stop() {
    this.stopped = true;
    this.stopCalls += 1;
  }
}

class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.state = "running";
    this.sampleRate = 44100;
    this.baseLatency = 0.011;
    this.outputLatency = 0.021;
    this.destination = { name: "destination" };
    this.connections = [];
    this.gains = [];
    this.sources = [];
    this.started = [];
    this.analysers = [];
    this.buffers = [];
    this.onstatechange = null;
    this.resumeCalls = 0;
  }
  async resume() {
    this.resumeCalls += 1;
    this.state = "running";
  }
  createGain() {
    const node = new FakeGain(this);
    this.gains.push(node);
    return node;
  }
  createDynamicsCompressor() {
    return new FakeCompressor(this);
  }
  createAnalyser() {
    const node = new FakeAnalyser(this);
    this.analysers.push(node);
    return node;
  }
  createBuffer(channels, length, sampleRate) {
    const buffer = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }
  createBufferSource() {
    const source = new FakeSource(this);
    this.sources.push(source);
    return source;
  }
  finish(source) {
    if (source && typeof source.onended === "function") source.onended();
  }
}

test("八种本地合成鼓声：数据有限、峰值受控、长度和能量非零，可重复生成", () => {
  const kit = synthesizeKit(24000);
  assert.equal(kit.size, 8);
  for (const drum of DRUMS) {
    const data = synthesizeDrum(drum.id, 24000);
    assert.equal(kit.get(drum.id).length, data.length);
    let peak = 0;
    let energy = 0;
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const sample of data) {
      assert.ok(Number.isFinite(sample), `${drum.id} 含非有限采样`);
      const absolute = Math.abs(sample);
      if (absolute > peak) peak = absolute;
      energy += sample * sample;
      if (sample < minimum) minimum = sample;
      if (sample > maximum) maximum = sample;
    }
    assert.ok(peak <= 0.961, `${drum.id} 峰值过大：${peak}`);
    assert.ok(peak >= 0.83, `${drum.id} 峰值过低：${peak}`);
    assert.ok(energy > 0, `${drum.id} 没有能量`);
    assert.ok(maximum > 0 && minimum < 0, `${drum.id} 不应是直流`);
    assert.ok(data.length >= 24000 * 0.15);
  }
  const kickA = synthesizeDrum("kick", 24000);
  const kickB = synthesizeDrum("kick", 24000);
  assert.deepEqual(kickA, kickB);
  assert.equal(synthesizeDrum("kick", 48000).length, Math.round(0.64 * 48000));
  assert.throws(() => synthesizeDrum("unknown", 24000), RangeError);
  assert.throws(() => synthesizeDrum("kick", 4000), RangeError);
});

test("引擎初始化：AudioContext 在第一个 await 前同步创建，8 个缓冲与主总线/压缩器/分析器接通", async () => {
  const context = new FakeAudioContext();
  let created = 0;
  const voiceEvents = [];
  let stateEvents = 0;
  const engine = new DrumAudioEngine({
    contextFactory: () => {
      created += 1;
      return context;
    },
    maxVoices: 64,
    volume: 0.7,
    voicesChanged: (count) => voiceEvents.push(count),
    stateChanged: () => { stateEvents += 1; },
  });
  assert.throws(() => engine.play("kick"), /尚未就绪/);
  const promise = engine.init();
  assert.equal(created, 1, "factory 应在 init() 调用栈内同步执行");
  await promise;
  assert.equal(engine.isReady(), true);
  assert.equal(engine.buffers.size, 8);
  assert.equal(engine.master.gain.value, 0.7);
  assert.equal(engine.analyser.fftSize, 1024);
  assert.deepEqual(engine.master.outputs, [engine.compressor]);
  assert.deepEqual(engine.compressor.outputs, [engine.analyser]);
  assert.deepEqual(engine.analyser.outputs, [context.destination]);
  assert.equal(voiceEvents[0], 0);
  assert.ok(stateEvents >= 1);
  assert.equal(context.onstatechange instanceof Function, true);
  const telemetry = engine.getTelemetry();
  assert.equal(telemetry.state, "running");
  assert.equal(telemetry.sampleRate, 44100);
  assert.equal(telemetry.bufferLatencyMs, 32);
  assert.equal(telemetry.baseLatencyMs, 11);
  assert.equal(telemetry.outputLatencyMs, 21);
  assert.equal(telemetry.activeVoices, 0);
  assert.equal(telemetry.maxVoices, 64);
  const waveform = engine.getWaveform();
  assert.equal(waveform.length, 512);
  assert.equal(waveform[0], 132);
  assert.throws(() => engine.getWaveform(new Uint8Array(10)), RangeError);
  await engine.init();
  assert.equal(created, 1);
});

test("一次敲击立即可调度：source.start(当前 time)，力度同时影响该声部 Gain", async () => {
  const context = new FakeAudioContext();
  const engine = new DrumAudioEngine({ contextFactory: () => context, maxVoices: 4 });
  await engine.init();
  engine.setVolume(0.4);
  assert.equal(engine.master.gain.value, 0.4);
  const soft = engine.play("kick", { velocity: 32 });
  const hard = engine.play("snare", { velocity: 127 });
  assert.equal(soft.startedAt, context.currentTime);
  assert.equal(hard.startedAt, context.currentTime);
  assert.equal(soft.activeVoices, 1);
  assert.equal(hard.activeVoices, 2);
  assert.equal(soft.stolenVoiceId, null);
  assert.equal(context.sources.length, 2);
  assert.equal(context.sources[0].buffer, engine.buffers.get("kick"));
  assert.equal(context.sources[1].buffer, engine.buffers.get("snare"));
  const softVoiceGain = context.sources[0].destination.gain.value;
  const hardVoiceGain = context.sources[1].destination.gain.value;
  assert.ok(hardVoiceGain > softVoiceGain, "高力度应更响");
  assert.equal(softVoiceGain > 0, true);
  context.finish(context.sources[0]);
  assert.equal(engine.allocator.activeCount, 1);
  context.finish(context.sources[1]);
  assert.equal(engine.allocator.activeCount, 0);
  // 幂等：同一 source.onended 被重复调用也不会把计数减成负数。
  context.finish(context.sources[1]);
  assert.equal(engine.allocator.activeCount, 0);
  assert.equal(engine.getTelemetry().activeVoices, 0);
});

test("64 复音压力：连续 100 次不同音色/力度敲击全部得到新 voiceId；满额抢占最老而非丢弃", async () => {
  const context = new FakeAudioContext();
  const counts = [];
  const engine = new DrumAudioEngine({
    contextFactory: () => context,
    maxVoices: 64,
    voicesChanged: (count) => counts.push(count),
  });
  await engine.init();
  const results = [];
  for (let i = 0; i < 100; i += 1) {
    context.currentTime = i * 0.125;
    const sound = DRUMS[i % DRUMS.length].id;
    results.push(engine.play(sound, { velocity: 1 + ((i * 17) % 127) }));
  }
  assert.equal(context.sources.length, 100);
  assert.equal(context.started.length, 100);
  assert.equal(new Set(results.map((result) => result.voiceId)).size, 100);
  for (let i = 0; i < 64; i += 1) assert.equal(results[i].stolenVoiceId, null);
  for (let i = 64; i < 100; i += 1) assert.equal(results[i].stolenVoiceId, results[i - 64].voiceId);
  assert.ok(results.every((result) => result.activeVoices <= 64 && result.activeVoices > 0));
  assert.equal(results.at(-1).activeVoices, 64);
  assert.ok(context.sources.slice(0, 36).every((source) => source.stopped));
  assert.ok(context.sources.slice(36).every((source) => !source.stopped));
  assert.ok(counts.every((count) => count <= 64));
});

test("AudioContext 处于挂起时 play 会请求恢复；初始化失败会抛出而不是静默吞掉", async () => {
  const context = new FakeAudioContext();
  context.state = "suspended";
  const engine = new DrumAudioEngine({ contextFactory: () => context, maxVoices: 8 });
  await engine.init();
  assert.ok(context.resumeCalls >= 1);
  context.state = "suspended";
  const result = engine.play("kick", { velocity: 100 });
  assert.ok(result.voiceId > 0);
  assert.ok(context.resumeCalls >= 2);

  const broken = new DrumAudioEngine({ contextFactory: () => { throw new Error("no audio device"); } });
  await assert.rejects(broken.init(), /no audio device/);
  assert.equal(broken.isReady(), false);
  // 失败后 initializing 被清理，下一次 init 仍可重试。
  const retryContext = new FakeAudioContext();
  let attempts = 0;
  const retry = new DrumAudioEngine({ contextFactory: () => { attempts += 1; if (attempts === 1) throw new Error("retry me"); return retryContext; } });
  await assert.rejects(retry.init(), /retry me/);
  await retry.init();
  assert.equal(retry.isReady(), true);
  assert.equal(attempts, 2);
});
