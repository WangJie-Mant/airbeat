import test from "node:test";
import assert from "node:assert/strict";
import { HitGate } from "../src/core/hit-gate.js";
import { HitPipeline } from "../src/core/hit-pipeline.js";
import { VoiceAllocator } from "../src/core/voice-allocator.js";
import { DRUMS, DRUM_BY_ID, resolveDrum, resolveVelocityDrum, VELOCITY_KIT_MODE } from "../src/core/drums.js";

class StubEngine {
  constructor() {
    this.ready = true;
    this.calls = [];
    this.fail = false;
  }
  canPlay() {
    return this.ready;
  }
  play(soundId, { velocity } = {}) {
    if (this.fail) throw new Error("audio boom");
    const voice = { voiceId: this.calls.length + 1, activeVoices: this.calls.length + 1, stolenVoiceId: null };
    this.calls.push({ soundId, velocity, voice });
    return voice;
  }
}

const noteOn = (note, velocity = 100) => ({ type: "noteon", channel: 10, note, velocity });

test("音色路由：auto 按 GM 音符，固定音色覆盖任意音符，未知音符保底军鼓", () => {
  assert.equal(resolveDrum("auto", 36).id, "kick");
  assert.equal(resolveDrum("auto", 38).id, "snare");
  assert.equal(resolveDrum("auto", 42).id, "closedHat");
  assert.equal(resolveDrum("auto", 46).id, "openHat");
  assert.equal(resolveDrum("auto", 49).id, "crash");
  assert.equal(resolveDrum("auto", 50).id, "highTom");
  assert.equal(resolveDrum("auto", 48).id, "midTom");
  assert.equal(resolveDrum("auto", 45).id, "lowTom");
  assert.equal(resolveDrum("auto", 75).id, "snare");
  assert.equal(resolveDrum("crash", 36).id, "crash");
  assert.equal(DRUMS.length, 8);
});

test("单槌力度鼓组：同一个 MIDI 音符按力度路由到闭镲、军鼓、底鼓", () => {
  assert.equal(resolveVelocityDrum(40).id, "closedHat");
  assert.equal(resolveVelocityDrum(47).id, "closedHat");
  assert.equal(resolveVelocityDrum(48).id, "snare");
  assert.equal(resolveVelocityDrum(87).id, "snare");
  assert.equal(resolveVelocityDrum(88).id, "kick");
  assert.equal(resolveVelocityDrum(127).id, "kick");
  // 默认自动模式仍严格按 GM 音符，避免悄悄改变原有路由语义。
  assert.equal(resolveDrum("auto", 36, 40).id, "kick");
  assert.equal(resolveDrum(VELOCITY_KIT_MODE, 36, 40).id, "closedHat");
});

test("单槌固定发送底鼓音符时，velocity 模式仍会按轻/中/重发出三种鼓声", () => {
  const engine = new StubEngine();
  const pipeline = new HitPipeline({ engine, gate: new HitGate(40) });
  pipeline.registerDevice("stick", { number: 1, soundPref: VELOCITY_KIT_MODE });
  const results = [40, 47, 48, 87, 88, 127].map((velocity, index) =>
    pipeline.handle(noteOn(36, velocity), "stick", 1000 + index * 100));
  assert.deepEqual(results.map((result) => result.hit.soundId), [
    "closedHat", "closedHat", "snare", "snare", "kick", "kick",
  ]);
  assert.deepEqual(engine.calls.map((call) => call.velocity), [40, 47, 48, 87, 88, 127]);
  assert.ok(results.every((result) => result.hit.note === 36 && result.hit.stickId === 1));
});

test("力度鼓组可热切换到固定音色，设置后所有力度都发该音色", () => {
  const engine = new StubEngine();
  const pipeline = new HitPipeline({ engine, gate: new HitGate(0) });
  pipeline.registerDevice("stick", { number: 1, soundPref: VELOCITY_KIT_MODE });
  assert.equal(pipeline.handle(noteOn(36, 40), "stick", 1).hit.soundId, "closedHat");
  pipeline.updateDevice("stick", { soundPref: "crash" });
  assert.equal(pipeline.handle(noteOn(36, 40), "stick", 2).hit.soundId, "crash");
  assert.equal(pipeline.handle(noteOn(36, 127), "stick", 3).hit.soundId, "crash");
});

test("去抖是每只槌独立：同槌 39 ms 内重复被吸收，40 ms 通过；另一只槌 1 ms 后仍能响", () => {
  const gate = new HitGate(40);
  assert.equal(gate.allow("left", 1000), true);
  assert.equal(gate.allow("left", 1039), false);
  assert.equal(gate.allow("right", 1001), true);
  assert.equal(gate.allow("left", 1040), true);
  gate.reset("left");
  assert.equal(gate.allow("left", 1041), true);
  gate.setDebounceMs(0);
  assert.equal(gate.allow("left", 1041), true);
});

test("双槌 8 击/秒交替共 64 击：全部通过管线并各触发一次独立 engine.play，不吞音", () => {
  const engine = new StubEngine();
  const hits = [];
  const pipeline = new HitPipeline({ engine, gate: new HitGate(40), onHit: (hit, voice) => hits.push({ hit, voice }) });
  pipeline.registerDevice("left", { number: 1, soundPref: "auto" });
  pipeline.registerDevice("right", { number: 2, soundPref: "auto" });

  // 125 ms 一步，手别交替：每只槌相邻 250 ms，正好 4 击/秒；整体 8 次发声/秒。
  for (let index = 0; index < 64; index += 1) {
    const key = index % 2 === 0 ? "left" : "right";
    const note = DRUMS[index % DRUMS.length].note;
    const result = pipeline.handle(noteOn(note, 50 + index), key, 5000 + index * 125);
    assert.equal(result.accepted, true, `step ${index}: ${result.reason}`);
  }
  assert.equal(engine.calls.length, 64);
  assert.equal(hits.length, 64);
  assert.deepEqual(hits.map((entry) => entry.hit.stickId), Array.from({ length: 32 }, () => [1, 2]).flat());
  assert.equal(new Set(hits.map((entry) => entry.hit.soundId)).size, 8);
  assert.equal(engine.calls.filter((call) => call.voice.stolenVoiceId !== null).length, 0);
});

test("非 note-on、velocity 0 与未知设备被忽略，绝不触发发声", () => {
  const engine = new StubEngine();
  const pipeline = new HitPipeline({ engine, gate: new HitGate(40) });
  pipeline.registerDevice("a", { number: 1 });
  assert.equal(pipeline.handle(noteOn(36, 0), "a", 0).reason, "ignored");
  assert.equal(pipeline.handle({ type: "noteoff", channel: 10, note: 36, velocity: 0 }, "a", 1).reason, "ignored");
  assert.equal(pipeline.handle({ type: "controlchange", channel: 10, controller: 64, value: 100 }, "a", 2).reason, "ignored");
  assert.equal(pipeline.handle(noteOn(36, 100), "missing", 3).reason, "unknown-device");
  assert.equal(engine.calls.length, 0);
  assert.deepEqual(pipeline.handle(noteOn(36, 100), "a", 4), {
    accepted: true,
    hit: {
      stickId: 1, stickKey: "a", simulated: false, timeMs: 4, velocity: 100, note: 36, channel: 10,
      soundId: "kick", toneName: "底鼓",
    },
    voice: engine.calls[0].voice,
  });
});

test("音频未就绪时明确拒绝且不消耗去抖时隙；恢复后同一时刻的下一击仍可发声", () => {
  const engine = new StubEngine();
  const pipeline = new HitPipeline({ engine, gate: new HitGate(40) });
  pipeline.registerDevice("a", { number: 1 });
  engine.ready = false;
  assert.equal(pipeline.handle(noteOn(36, 100), "a", 1000).reason, "audio-not-ready");
  engine.ready = true;
  const result = pipeline.handle(noteOn(36, 100), "a", 1001);
  assert.equal(result.accepted, true);
  assert.equal(engine.calls.length, 1);
});

test("engine.play 抛错时不发假 HIT；下一击在去抖窗口之后可重试", () => {
  const engine = new StubEngine();
  const hits = [];
  const pipeline = new HitPipeline({ engine, gate: new HitGate(40), onHit: (hit) => hits.push(hit) });
  pipeline.registerDevice("a", { number: 1 });
  engine.fail = true;
  const failed = pipeline.handle(noteOn(36, 100), "a", 2000);
  assert.equal(failed.accepted, false);
  assert.equal(failed.reason, "audio-error");
  assert.equal(hits.length, 0);
  engine.fail = false;
  assert.equal(pipeline.handle(noteOn(36, 100), "a", 2001).reason, "debounced");
  assert.equal(pipeline.handle(noteOn(36, 100), "a", 2040).accepted, true);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].velocity, 100);
});

test("固定音色与设备设置热更新：同一只槌可以把任意音符固定发成吊镲", () => {
  const engine = new StubEngine();
  const pipeline = new HitPipeline({ engine, gate: new HitGate(0) });
  pipeline.registerDevice("pad", { number: 3, soundPref: "kick" });
  let result = pipeline.handle(noteOn(42, 80), "pad", 1);
  assert.equal(result.hit.soundId, "kick");
  pipeline.updateDevice("pad", { soundPref: "crash" });
  result = pipeline.handle(noteOn(42, 80), "pad", 2);
  assert.equal(result.accepted, true);
  assert.equal(result.hit.soundId, "crash");
  assert.equal(result.hit.toneName, "吊镲");
  pipeline.updateDevice("pad", { soundPref: "not-a-drum" });
  result = pipeline.handle(noteOn(42, 80), "pad", 3);
  assert.equal(result.hit.soundId, "closedHat");
});

test("VoiceAllocator：满额只抢占最老的声部，新声部一定有唯一 voiceId；释放幂等", () => {
  const allocator = new VoiceAllocator(3);
  const a = allocator.allocate(0);
  const b = allocator.allocate(1);
  const c = allocator.allocate(2);
  const d = allocator.allocate(3);
  assert.equal(a.stolenVoiceId, null);
  assert.equal(d.stolenVoiceId, a.id);
  assert.equal(allocator.activeCount, 3);
  assert.deepEqual(allocator.active.map((voice) => voice.id), [b.id, c.id, d.id]);
  assert.equal(new Set([a.id, b.id, c.id, d.id]).size, 4);
  allocator.release(c.id);
  allocator.release(c.id);
  assert.equal(allocator.activeCount, 2);
  const e = allocator.allocate(4);
  assert.equal(e.stolenVoiceId, null);
  assert.equal(allocator.activeCount, 3);
  assert.ok(DRUM_BY_ID.kick);
});
