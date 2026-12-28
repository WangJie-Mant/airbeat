import test from "node:test";
import assert from "node:assert/strict";
import {
  PREF_STORAGE_KEY,
  loadVelocityPrefs,
  migratePrefsToVelocity,
} from "../src/core/device-prefs.js";
import { VELOCITY_KIT_MODE } from "../src/core/drums.js";

test("旧鼓槌偏好迁移：槌1固定底鼓、槌2固定军鼓，全部改成按力度选音色", () => {
  const oldPrefs = { "bluetooth-device-1": "kick", "bluetooth-device-2": "snare" };
  assert.deepEqual(migratePrefsToVelocity(oldPrefs), {
    "bluetooth-device-1": VELOCITY_KIT_MODE,
    "bluetooth-device-2": VELOCITY_KIT_MODE,
  });
  const data = new Map([[PREF_STORAGE_KEY, JSON.stringify(oldPrefs)]]);
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
  const loaded = loadVelocityPrefs(storage);
  assert.deepEqual(loaded, {
    "bluetooth-device-1": "velocity",
    "bluetooth-device-2": "velocity",
  });
  // 回写后的持久化值也已替换，旧页面不会再把两槌固定为底鼓/军鼓。
  assert.deepEqual(JSON.parse(data.get(PREF_STORAGE_KEY)), loaded);
});

test("旧偏好迁移：保留原设备键与其它音色值，无效/空存储不产生虚假设置", () => {
  assert.deepEqual(migratePrefsToVelocity({ a: "crash", b: "auto", c: "closedHat" }),
    { a: "velocity", b: "velocity", c: "velocity" });
  assert.deepEqual(migratePrefsToVelocity(null), {});
  assert.deepEqual(migratePrefsToVelocity(["kick", "snare"]), {});
  assert.deepEqual(loadVelocityPrefs(null), {});
  const broken = {
    getItem: () => "{broken",
    setItem: () => { throw new Error("should not write malformed input"); },
  };
  assert.deepEqual(loadVelocityPrefs(broken), {});
  const unavailable = {
    getItem: () => { throw new Error("storage denied"); },
    setItem: () => {},
  };
  assert.deepEqual(loadVelocityPrefs(unavailable), {});
});
