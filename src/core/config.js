import { BLE_MIDI_CHAR_UUID, BLE_MIDI_SERVICE_UUID } from "./drums.js";

export const CONFIG_STORAGE_KEY = "airbeat.config.v1";
export const DEFAULT_CONFIG = Object.freeze({
  serviceUuid: BLE_MIDI_SERVICE_UUID,
  charUuid: BLE_MIDI_CHAR_UUID,
  debounceMs: 40,
  volume: 0.8,
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeUuid(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function isValidUuid(value) {
  return UUID_RE.test(normalizeUuid(value));
}

/**
 * 校验并收敛用户设置。错误原因以中文返回，由设置对话框直接展示。
 * @returns {{ok:boolean, config?:object, errors?:string[]}}
 */
export function validateConfig(candidate) {
  const source = { ...DEFAULT_CONFIG, ...(candidate ?? {}) };
  const errors = [];
  const serviceUuid = normalizeUuid(source.serviceUuid);
  const charUuid = normalizeUuid(source.charUuid);
  if (!isValidUuid(serviceUuid)) errors.push("服务 UUID 需为完整的 128 位 UUID");
  if (!isValidUuid(charUuid)) errors.push("特征 UUID 需为完整的 128 位 UUID");
  if (serviceUuid === charUuid) errors.push("服务 UUID 与特征 UUID 不能相同");
  const debounceMs = Number(source.debounceMs);
  if (!Number.isFinite(debounceMs) || debounceMs < 0 || debounceMs > 250) {
    errors.push("同槌去抖阈值需在 0–250 ms");
  }
  const volume = Number(source.volume);
  if (!Number.isFinite(volume) || volume < 0 || volume > 1) errors.push("主音量需在 0–1");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      serviceUuid,
      charUuid,
      debounceMs: Math.round(debounceMs),
      volume,
    },
  };
}

export function loadConfig(storage) {
  try {
    const raw = storage?.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const stored = JSON.parse(raw);
    const result = validateConfig(stored);
    return result.ok ? result.config : { ...DEFAULT_CONFIG };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(storage, config) {
  try {
    storage?.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // 隐私模式、配额不足等不阻断现场演奏；本轮内存里的设置仍然有效。
  }
}
