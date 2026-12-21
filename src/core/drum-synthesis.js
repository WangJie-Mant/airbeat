import { DRUMS } from "./drums.js";

/**
 * 8 种鼓声全部在浏览器本地合成，不下载外部采样、不依赖库乐队或任何音源。
 * 输出是峰值归一的 Float32Array 单声道 PCM；启动时只生成一次，随后按 voice 复用只读 AudioBuffer。
 * 合成刻意保持确定性，因此离线自测和每次启动听到的鼓组一致。
 */

const TAU = Math.PI * 2;

function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function highpass(fc, sampleRate) {
  const w0 = (TAU * fc) / sampleRate;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = ((1 + cosW) / 2) / a0;
  const b1 = (-(1 + cosW)) / a0;
  const b2 = b0;
  const a1 = (-2 * cosW) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

function lowpass(fc, sampleRate) {
  const w0 = (TAU * fc) / sampleRate;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = ((1 - cosW) / 2) / a0;
  const b1 = (1 - cosW) / a0;
  const b2 = b0;
  const a1 = (-2 * cosW) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

function normalize(data, peakTarget) {
  let peak = 0;
  for (let i = 0; i < data.length; i += 1) {
    const abs = Math.abs(data[i]);
    if (abs > peak) peak = abs;
  }
  if (peak < 1e-9) return data;
  const scale = peakTarget / peak;
  for (let i = 0; i < data.length; i += 1) data[i] *= scale;
  return data;
}

function softenEdges(data, sampleRate, fadeInMs = 0.6, fadeOutMs = 10) {
  const inSamples = Math.max(1, Math.floor((sampleRate * fadeInMs) / 1000));
  const outSamples = Math.max(1, Math.floor((sampleRate * fadeOutMs) / 1000));
  const limit = Math.min(inSamples, data.length);
  for (let i = 0; i < limit; i += 1) data[i] *= i / limit;
  const tail = Math.min(outSamples, data.length);
  for (let i = 0; i < tail; i += 1) {
    data[data.length - 1 - i] *= i / tail;
  }
  return data;
}

function kick(sampleRate) {
  const duration = 0.64;
  const data = new Float32Array(Math.round(duration * sampleRate));
  const rng = mulberry32(0x4b1c);
  let phase = 0;
  let previousNoise = 0;
  let clickLow = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / sampleRate;
    const frequency = 48 + 122 * Math.exp(-t * 31) + 22 * Math.exp(-t * 8.5);
    phase += (TAU * frequency) / sampleRate;
    const body = Math.sin(phase) * Math.exp(-t * 8.6);
    const harmonic = 0.24 * Math.sin(phase * 2 + 0.2) * Math.exp(-t * 21);
    const noise = rng() * 2 - 1;
    const hpClick = noise - previousNoise;
    previousNoise = noise;
    clickLow += 0.18 * (hpClick - clickLow);
    const beater = clickLow * Math.exp(-t * 145) * 0.96;
    const early = noise * Math.exp(-t * 360) * 0.16;
    data[i] = Math.tanh((body + harmonic) * 1.45) + beater + early;
  }
  return softenEdges(normalize(data, 0.96), sampleRate, 0.4, 14);
}

function snare(sampleRate) {
  const duration = 0.38;
  const data = new Float32Array(Math.round(duration * sampleRate));
  const rng = mulberry32(0x5a4e);
  const hp = highpass(1150, sampleRate);
  const hpBright = highpass(3200, sampleRate);
  const lp = lowpass(7200, sampleRate);
  for (let i = 0; i < data.length; i += 1) {
    const t = i / sampleRate;
    const noise = rng() * 2 - 1;
    const filtered = lp(hp(noise));
    const bright = hpBright(noise);
    const snares = filtered * Math.exp(-t * 15.5) * 1.05 + bright * Math.exp(-t * 62) * 0.3;
    const shell =
      0.42 * Math.sin(TAU * 181 * t) * Math.exp(-t * 24) +
      0.26 * Math.sin(TAU * 329 * t + 0.45) * Math.exp(-t * 35) +
      0.13 * Math.sin(TAU * 492 * t + 0.9) * Math.exp(-t * 44);
    data[i] = snares + shell * (1 - Math.exp(-t * 900));
  }
  return softenEdges(normalize(data, 0.88), sampleRate, 0.35, 9);
}

function hat(sampleRate, open = false) {
  const duration = open ? 0.88 : 0.2;
  const data = new Float32Array(Math.round(duration * sampleRate));
  const rng = mulberry32(open ? 0x0a11 : 0xc105);
  const hp = highpass(open ? 5300 : 6100, sampleRate);
  const partials = [212.7, 306.4, 372.1, 526.8, 541.2, 803.4, 1127.1, 1639.2];
  const decay = open ? 5.4 : 58;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / sampleRate;
    const noise = rng() * 2 - 1;
    let metal = 0;
    for (const partial of partials) {
      metal += Math.tanh(Math.sin(TAU * partial * t + partial * 0.13) * 4);
    }
    metal *= 0.065;
    const envelope = Math.exp(-t * decay) + (open ? 0.16 * Math.exp(-t * 24) : 0);
    const air = noise * 0.46;
    data[i] = hp(air + metal) * envelope;
  }
  return softenEdges(normalize(data, open ? 0.86 : 0.84), sampleRate, 0.2, open ? 24 : 5);
}

function crash(sampleRate) {
  const duration = 1.75;
  const data = new Float32Array(Math.round(duration * sampleRate));
  const rng = mulberry32(0xc4a5);
  const hp = highpass(2900, sampleRate);
  const partials = [311, 417, 543, 739, 1022, 1513, 2143, 3110, 4500, 6170];
  for (let i = 0; i < data.length; i += 1) {
    const t = i / sampleRate;
    const noise = rng() * 2 - 1;
    let shimmer = 0;
    for (let k = 0; k < partials.length; k += 1) {
      shimmer += Math.sin(TAU * partials[k] * t + k * 1.37) * (1 - k * 0.036);
    }
    shimmer *= 0.09;
    const wash = hp(noise * 0.93 + shimmer);
    const envelope =
      Math.exp(-t * 2.25) * 0.9 + Math.exp(-t * 25) * 0.31 + Math.exp(-t * 7) * 0.08;
    data[i] = wash * envelope;
  }
  return softenEdges(normalize(data, 0.87), sampleRate, 0.25, 55);
}

function tom(sampleRate, { f0, f1, duration, seed, decay }) {
  const data = new Float32Array(Math.round(duration * sampleRate));
  const rng = mulberry32(seed);
  const hp = highpass(650, sampleRate);
  let phase = 0;
  for (let i = 0; i < data.length; i += 1) {
    const t = i / sampleRate;
    const frequency = f1 + (f0 - f1) * Math.exp(-t * 24) + 18 * Math.exp(-t * 7);
    phase += (TAU * frequency) / sampleRate;
    const body = Math.sin(phase) * Math.exp(-t * decay);
    const overtone = 0.2 * Math.sin(phase * 1.55 + 0.3) * Math.exp(-t * decay * 1.9);
    const noise = rng() * 2 - 1;
    const attack = hp(noise) * Math.exp(-t * 150) * 0.65;
    data[i] = Math.tanh((body + overtone) * 1.15) + attack * (1 - Math.exp(-t * 500));
  }
  return softenEdges(normalize(data, 0.9), sampleRate, 0.35, 12);
}

/**
 * @param {string} id DRUMS 中的 id
 * @param {number} sampleRate 当前 AudioContext 采样率
 * @returns {Float32Array}
 */
export function synthesizeDrum(id, sampleRate) {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError("不支持的采样率");
  }
  switch (id) {
    case "kick": return kick(sampleRate);
    case "snare": return snare(sampleRate);
    case "closedHat": return hat(sampleRate, false);
    case "openHat": return hat(sampleRate, true);
    case "crash": return crash(sampleRate);
    case "highTom": return tom(sampleRate, { f0: 285, f1: 154, duration: 0.36, seed: 0x5011, decay: 11 });
    case "midTom": return tom(sampleRate, { f0: 219, f1: 116, duration: 0.48, seed: 0x4811, decay: 8.8 });
    case "lowTom": return tom(sampleRate, { f0: 151, f1: 80, duration: 0.64, seed: 0x4511, decay: 7.2 });
    default: throw new RangeError(`未知鼓声：${id}`);
  }
}

export function synthesizeKit(sampleRate) {
  const kit = new Map();
  for (const drum of DRUMS) {
    kit.set(drum.id, synthesizeDrum(drum.id, sampleRate));
  }
  return kit;
}
