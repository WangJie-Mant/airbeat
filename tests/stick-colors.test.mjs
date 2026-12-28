import test from "node:test";
import assert from "node:assert/strict";
import { STICK_HIT_COLORS, stickHitColor } from "../src/core/stick-colors.js";

test("鼓槌命中颜色：1号蓝色、2号红色，彼此明显不同", () => {
  assert.equal(stickHitColor(1), "#3b9cff");
  assert.equal(stickHitColor(2), "#ff4d5e");
  assert.equal(STICK_HIT_COLORS[1], stickHitColor(1));
  assert.equal(STICK_HIT_COLORS[2], stickHitColor(2));
  assert.notEqual(stickHitColor(1), stickHitColor(2));
});

test("命中颜色边界：未知或无效槌号回退到乐器原本主题色", () => {
  assert.equal(stickHitColor(3), null);
  assert.equal(stickHitColor(undefined), null);
  assert.equal(stickHitColor(null), null);
  assert.equal(stickHitColor("not-a-stick"), null);
  for (const color of Object.values(STICK_HIT_COLORS)) {
    assert.match(color, /^#[0-9a-f]{6}$/i);
  }
});
