import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, isValidUuid, loadConfig, normalizeUuid, saveConfig, validateConfig } from "../src/core/config.js";

test("默认配置是标准 BLE-MIDI 服务/特征及 40 ms 去抖、80% 音量", () => {
  assert.equal(DEFAULT_CONFIG.serviceUuid, "03b80e5a-ede8-4b33-a751-6ce34ec4c700");
  assert.equal(DEFAULT_CONFIG.charUuid, "7772e5db-3868-4112-a1a9-f2669d106bf3");
  assert.equal(DEFAULT_CONFIG.debounceMs, 40);
  assert.equal(DEFAULT_CONFIG.volume, 0.8);
});

test("UUID 归一化小写并校验 128 位格式；非法输入给出中文原因", () => {
  assert.equal(normalizeUuid(" 03B80E5A-EDE8-4B33-A751-6CE34EC4C700 "), DEFAULT_CONFIG.serviceUuid);
  assert.equal(isValidUuid(DEFAULT_CONFIG.charUuid), true);
  assert.equal(isValidUuid("180d"), false);
  const invalid = validateConfig({ serviceUuid: "bad", charUuid: "also bad", debounceMs: 300, volume: 2 });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.errors.length, 4);
});

test("合法配置收敛数值并拒绝相同 UUID", () => {
  const ok = validateConfig({
    serviceUuid: "03b80e5a-ede8-4b33-a751-6ce34ec4c700",
    charUuid: "7772e5db-3868-4112-a1a9-f2669d106bf3",
    debounceMs: "80.4", volume: "0.35",
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.config.debounceMs, 80);
  assert.ok(Math.abs(ok.config.volume - 0.35) < 1e-9);
  const same = validateConfig({ ...DEFAULT_CONFIG, charUuid: DEFAULT_CONFIG.serviceUuid });
  assert.equal(same.ok, false);
});

test("损坏的本地存储自动回退默认；可保存并再次读出", () => {
  const map = new Map();
  const storage = { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) };
  assert.deepEqual(loadConfig(storage), { ...DEFAULT_CONFIG });
  storage.setItem("airbeat.config.v1", "{not json");
  assert.deepEqual(loadConfig(storage), { ...DEFAULT_CONFIG });
  const custom = { ...DEFAULT_CONFIG, debounceMs: 65, volume: 0.4 };
  saveConfig(storage, custom);
  assert.deepEqual(loadConfig(storage), custom);
});
