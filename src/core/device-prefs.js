import { VELOCITY_KIT_MODE } from "./drums.js";

export const PREF_STORAGE_KEY = "airbeat.stickPrefs.v1";

/**
 * 旧版页面允许给每只鼓槌保存固定音色（例如槌 1 = kick、槌 2 = snare）。
 * 简化版页面没有手动音色选择，所有鼓槌统一按本次 velocity 选音色。
 * 为每个已保存过的设备保留原键，仅把音色模式改为 velocity，接管旧设置。
 */
export function migratePrefsToVelocity(stored) {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const migrated = {};
  for (const deviceId of Object.keys(stored)) {
    if (deviceId) migrated[deviceId] = VELOCITY_KIT_MODE;
  }
  return migrated;
}

/** 读取并回写旧偏好；存储不可用或内容损坏时仍由调用方使用速度默认值。 */
export function loadVelocityPrefs(storage) {
  try {
    const raw = storage?.getItem(PREF_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const migrated = migratePrefsToVelocity(parsed);
    storage.setItem(PREF_STORAGE_KEY, JSON.stringify(migrated));
    return migrated;
  } catch {
    return {};
  }
}
