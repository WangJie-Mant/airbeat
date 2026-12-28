export const BLE_MIDI_SERVICE_UUID = "03b80e5a-ede8-4b33-a751-6ce34ec4c700";
export const BLE_MIDI_CHAR_UUID = "7772e5db-3868-4112-a1a9-f2669d106bf3";

/**
 * 内置鼓组。note 为任务书建议的 GM 打击乐音符；color 同时驱动界面和电平提示。
 * gain 是混音前的音色校准，实际力度由 MIDI velocity 对每个独立声部施加。
 */
export const DRUMS = Object.freeze([
  {
    id: "kick", name: "底鼓", en: "KICK", note: 36, key: "1",
    color: "#d9ff57", gain: 0.98,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round"><circle cx="60" cy="60" r="44" stroke-width="6"/><circle cx="60" cy="60" r="25" stroke-width="3"/><path d="M60 21v17M60 82v17M21 60h17M82 60h17" stroke-width="4"/></svg>',
  },
  {
    id: "snare", name: "军鼓", en: "SNARE", note: 38, key: "2",
    color: "#ff6d4d", gain: 0.82,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round"><circle cx="60" cy="60" r="43" stroke-width="5" stroke-dasharray="5 10"/><circle cx="60" cy="60" r="26" stroke-width="2.5"/><path d="M22 100 83 24M98 100 37 24" stroke-width="5"/></svg>',
  },
  {
    id: "closedHat", name: "闭镲", en: "CLOSED HAT", note: 42, key: "3",
    color: "#70dcff", gain: 0.36,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round"><ellipse cx="60" cy="54" rx="45" ry="12" stroke-width="5"/><path d="M25 72h70M31 82h58" stroke-width="5"/><path d="M60 27v14" stroke-width="4"/></svg>',
  },
  {
    id: "openHat", name: "开镲", en: "OPEN HAT", note: 46, key: "4",
    color: "#63f2c1", gain: 0.38,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round"><path d="M17 55c14-17 72-17 86 0-14 13-72 13-86 0Z" stroke-width="5"/><path d="M18 91c18-10 66-10 84 0M26 101h68M60 25v21" stroke-width="5"/></svg>',
  },
  {
    id: "crash", name: "吊镲", en: "CRASH", note: 49, key: "5",
    color: "#ffca5a", gain: 0.44,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M60 15 70 38 91 23 84 48 109 52 87 67 102 91 76 85 72 109 58 88 35 104 40 78 15 68 38 56 27 32 49 41Z" stroke-width="5"/></svg>',
  },
  {
    id: "highTom", name: "高嗵鼓", en: "HIGH TOM", note: 50, key: "6",
    color: "#ff9fc7", gain: 0.72,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round"><circle cx="51" cy="50" r="30" stroke-width="5"/><circle cx="51" cy="50" r="13" stroke-width="3"/><path d="M86 60v35M76 70h20M74 85h24M72 99h28" stroke-width="4"/></svg>',
  },
  {
    id: "midTom", name: "中嗵鼓", en: "MID TOM", note: 48, key: "7",
    color: "#bba4ff", gain: 0.76,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round"><circle cx="42" cy="63" r="25" stroke-width="5"/><circle cx="76" cy="48" r="32" stroke-width="5"/><circle cx="76" cy="48" r="11" stroke-width="3"/><path d="M27 89c8 5 18 6 28 2" stroke-width="4"/></svg>',
  },
  {
    id: "lowTom", name: "低嗵鼓", en: "LOW TOM", note: 45, key: "8",
    color: "#f7ac74", gain: 0.82,
    glyph: '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round"><circle cx="60" cy="74" r="37" stroke-width="5"/><circle cx="60" cy="74" r="18" stroke-width="3"/><path d="M26 41c17-15 51-15 68 0M33 28c14-9 40-9 54 0M60 19v17" stroke-width="5"/></svg>',
  },
]);

export const DRUM_BY_ID = Object.freeze(Object.fromEntries(DRUMS.map((drum) => [drum.id, drum])));
export const DEFAULT_SOUND_ID = "snare";
export const VELOCITY_KIT_MODE = "velocity";
export const VELOCITY_KIT_LABEL = "力度鼓组（轻→闭镲 / 中→军鼓 / 重→底鼓）";

/** General MIDI percussion note → 本应用内置鼓声。 */
export const GM_DRUM_MAP = new Map([
  [35, "kick"], [36, "kick"],
  [38, "snare"], [40, "snare"],
  [42, "closedHat"], [44, "closedHat"],
  [46, "openHat"],
  [49, "crash"], [52, "crash"], [55, "crash"], [57, "crash"],
  [50, "highTom"],
  [47, "midTom"], [48, "midTom"],
  [41, "lowTom"], [43, "lowTom"], [45, "lowTom"],
]);

/**
 * soundPref 为 "velocity" 时按本站击力度分层，让只有一根槌也能打出多种鼓声；
 * "auto" 按 GM 音符识别；其余值固定使用用户给该鼓槌指定的音色。
 * 未知音符保底发军鼓，保证“有敲击就有声音”，同时仍可在日志里看到真实音符。
 */
export function resolveDrum(soundPref, note, velocity = 0) {
  if (soundPref === VELOCITY_KIT_MODE) return resolveVelocityDrum(velocity);
  if (soundPref && DRUM_BY_ID[soundPref]) return DRUM_BY_ID[soundPref];
  return DRUM_BY_ID[GM_DRUM_MAP.get(note) ?? DEFAULT_SOUND_ID];
}

/** 单槌力度鼓组：阈值与界面“轻/中/重”提示一致。 */
export function resolveVelocityDrum(velocity) {
  const value = Number(velocity);
  if (Number.isFinite(value) && value >= 88) return DRUM_BY_ID.kick;
  if (Number.isFinite(value) && value >= 48) return DRUM_BY_ID.snare;
  return DRUM_BY_ID.closedHat;
}

/** 仅用于界面提示，不参与 B4 计算；B4 使用日志里的原始 velocity 均值。 */
export function velocityTier(velocity) {
  if (velocity < 48) return "轻";
  if (velocity < 88) return "中";
  return "重";
}

export function describeSoundPref(soundPref) {
  if (soundPref === "auto") return "自动音色 · 按 GM 音符";
  if (soundPref === VELOCITY_KIT_MODE) return VELOCITY_KIT_LABEL;
  return DRUM_BY_ID[soundPref]?.name ?? "自动音色 · 按 GM 音符";
}
