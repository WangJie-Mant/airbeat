import { HitGate } from "./hit-gate.js";
import { resolveDrum } from "./drums.js";

/**
 * 接收 → 过滤 → 音色路由 → 发声 → HIT 事件的同步流水线。
 * 去抖状态按鼓槌隔离；多槌不属于同一把门的互斥关系。
 */
export class HitPipeline {
  constructor({ engine, gate = new HitGate(), onHit = null } = {}) {
    this.engine = engine;
    this.gate = gate;
    this.devices = new Map();
    this.onHit = onHit;
  }

  registerDevice(key, { number, soundPref = "auto", simulated = false } = {}) {
    this.devices.set(key, {
      key,
      number,
      soundPref: normalizeSoundPref(soundPref),
      simulated: Boolean(simulated),
    });
    this.gate.reset(key);
  }

  updateDevice(key, patch) {
    const device = this.devices.get(key);
    if (!device) return;
    Object.assign(device, patch);
    if (patch.soundPref !== undefined) device.soundPref = normalizeSoundPref(patch.soundPref);
  }

  removeDevice(key) {
    this.devices.delete(key);
    this.gate.reset(key);
  }

  resetGate(key) {
    this.gate.reset(key);
  }

  /**
   * @param {object} event BleMidiParser 输出
   * @param {string} key 设备唯一 key
   * @param {number} receivedAt 统一主机时钟（毫秒）
   */
  handle(event, key, receivedAt) {
    if (event?.type !== "noteon" || !(event.velocity > 0)) {
      return { accepted: false, reason: "ignored" };
    }
    const device = this.devices.get(key);
    if (!device) return { accepted: false, reason: "unknown-device" };
    if (!this.engine.canPlay()) return { accepted: false, reason: "audio-not-ready" };
    if (!this.gate.allow(key, receivedAt)) {
      return { accepted: false, reason: "debounced", key };
    }
    const drum = resolveDrum(device.soundPref, event.note, event.velocity);
    let voice;
    try {
      voice = this.engine.play(drum.id, { velocity: event.velocity });
    } catch (error) {
      return { accepted: false, reason: "audio-error", error };
    }
    const hit = {
      stickId: device.number,
      stickKey: key,
      simulated: device.simulated,
      timeMs: Math.round(receivedAt),
      velocity: event.velocity,
      note: event.note,
      channel: event.channel,
      soundId: drum.id,
      toneName: drum.name,
    };
    if (this.onHit) this.onHit(hit, voice);
    return { accepted: true, hit, voice };
  }
}

function normalizeSoundPref(value) {
  return typeof value === "string" && value ? value : "auto";
}
