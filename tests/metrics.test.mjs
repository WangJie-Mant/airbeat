import test from "node:test";
import assert from "node:assert/strict";
import {
  computeB2,
  computeB3,
  computeB4,
  computeB5,
  computeB6,
  meanVelocity,
} from "../src/core/acceptance-metrics.js";
import { formatHitLine, parseHitLog } from "../src/core/hit-log.js";

const hit = (stickId, timeMs, velocity = 100, toneName = "底鼓") => ({ stickId, timeMs, velocity, toneName });
const beats = (count, stickId = 1, start = 10_000, step = 1000) =>
  Array.from({ length: count }, (_, index) => hit(stickId, start + index * step));

test("B2 完美 50 拍：漏击 0、重复 0、检出率 100%，只看被测槌", () => {
  const events = [
    ...beats(50, 1),
    // 另一只槌完全没有节拍规律地乱入，不得污染被测槌的间隔统计。
    hit(2, 10_050), hit(2, 10_120), hit(2, 17_300),
  ];
  const result = computeB2(events, { stickId: 1 });
  assert.equal(result.hitCount, 50);
  assert.equal(result.missed, 0);
  assert.equal(result.repeats, 0);
  assert.equal(result.detectionRate, 100);
  assert.equal(result.intervals.length, 49);
  assert.equal(result.pass, true);
});

test("B2 连续漏 3 拍却只有一个 Δt=4000：round(4)−1=3 漏击，(50−3)/50=94%", () => {
  const events = beats(50, 1).filter((_, index) => ![10, 11, 12].includes(index));
  const result = computeB2(events, { stickId: 1 });
  assert.equal(result.hitCount, 47);
  assert.equal(result.missed, 3);
  assert.ok(result.intervals.includes(4000));
  assert.equal(result.detectionRate, 94);
  assert.equal(result.pass, true);
});

test("B2 漏 6 拍 → 88% FAIL；Δt<300 ms 另记重复触发并计入 B3 风险", () => {
  const missing = new Set([10, 20, 30, 35, 40, 45]);
  const events = beats(50, 1).filter((_, index) => !missing.has(index));
  const result = computeB2(events, { stickId: 1 });
  assert.equal(result.missed, 6);
  assert.equal(result.detectionRate, 88);
  assert.equal(result.pass, false);

  const withBounce = [...beats(50, 1), hit(1, 20_080)];
  const bounced = computeB2(withBounce, { stickId: 1 });
  assert.equal(bounced.missed, 0);
  assert.equal(bounced.repeats, 1);
  assert.equal(bounced.pass, true);
});

test("B2 可切换为基本要求表的 20 击分母：漏 2 拍恰为 90% 达标", () => {
  const events = beats(20, 1).filter((_, index) => index !== 5 && index !== 15);
  const result = computeB2(events, { stickId: 1, expected: 20 });
  assert.equal(result.missed, 2);
  assert.equal(result.detectionRate, 90);
  assert.equal(result.pass, true);
  assert.throws(() => computeB2(events, { stickId: 1, expected: 0 }), RangeError);
  assert.throws(() => computeB2(events, {}), TypeError);
});

test("B2 约定：≈2000 ms 记 1 漏、≈3000 ms 记 2 漏；例 2600 ms 按 round=3 记 2 漏", () => {
  const events = [hit(1, 0), hit(1, 2000), hit(1, 5000), hit(1, 7600)];
  const result = computeB2(events, { stickId: 1, expected: 20 });
  assert.equal(result.missed, 1 + 2 + 2);
  assert.equal(result.detectionRate, 75);
});

test("B3：60 秒空窗内每一行 HIT 都是误触发，≤3 通过，4 行失败", () => {
  const three = computeB3([hit(1, 1000), hit(2, 31_000), hit(1, 59_999)]);
  assert.equal(three.falseTriggers, 3);
  assert.equal(three.spanMs, 58_999);
  assert.equal(three.pass, true);
  const four = computeB3([...beats(4, 1)]);
  assert.equal(four.falseTriggers, 4);
  assert.equal(four.pass, false);
  assert.equal(computeB3([]).pass, true);
});

test("B3：B2 的重复触发按统一协议并入总误触发；空窗 3 行加 1 次重复即 FAIL", () => {
  const b3 = [hit(1, 1000), hit(2, 31_000), hit(1, 59_999)];
  const result = computeB3(b3, { extraFalseTriggers: 1 });
  assert.equal(result.windowHits, 3);
  assert.equal(result.hits, 3);
  assert.equal(result.extraFalseTriggers, 1);
  assert.equal(result.falseTriggers, 4);
  assert.equal(result.pass, false);
  assert.equal(computeB3(b3, { extraFalseTriggers: 0 }).pass, true);
  assert.equal(computeB3([hit(1, 0)], { extraFalseTriggers: 2 }).pass, true);
  assert.throws(() => computeB3([], { extraFalseTriggers: -1 }), RangeError);
  assert.throws(() => computeB3([], { extraFalseTriggers: 1.5 }), RangeError);
});

test("B4：轻/中/重三个文件各自取全文件 velocity 均值，必须严格递增", () => {
  const result = computeB4({
    light: beats(10, 1, 1000).map((event, index) => ({ ...event, velocity: 20 + index * 2 })),   // 29
    medium: beats(10, 1, 1000).map((event, index) => ({ ...event, velocity: 60 + index * 2 })),  // 69
    heavy: beats(10, 1, 1000).map((event, index) => ({ ...event, velocity: 100 + index * 2 })), // 109
  });
  assert.deepEqual(result.counts, { light: 10, medium: 10, heavy: 10 });
  assert.equal(result.means.light, 29);
  assert.equal(result.means.medium, 69);
  assert.equal(result.means.heavy, 109);
  assert.equal(result.requiredPerLevel, 10);
  assert.equal(result.countsOk, true);
  assert.equal(result.meansIncreasing, true);
  assert.equal(result.pass, true);

  const equal = computeB4({
    light: [hit(1, 1, 50)], medium: [hit(1, 2, 50)], heavy: [hit(1, 3, 100)],
  });
  assert.equal(equal.pass, false);
  assert.equal(equal.countsOk, false);
  assert.equal(meanVelocity([]), null);
  assert.equal(computeB4({ light: [], medium: [hit(1, 1, 60)], heavy: [hit(1, 2, 100)] }).pass, false);
});

test("B4：任务书要求每档 10 击；缺一击、多一击或非10击即使均值递增也不通过", () => {
  const level = (count, velocity) => Array.from({ length: count }, (_, index) =>
    hit(1, 1000 + index * 300, velocity));
  for (const counts of [[9, 10, 10], [10, 9, 10], [10, 10, 9], [11, 10, 10], [10, 11, 10], [10, 10, 11]]) {
    const result = computeB4({
      light: level(counts[0], 30),
      medium: level(counts[1], 70),
      heavy: level(counts[2], 110),
    });
    assert.deepEqual(result.counts, { light: counts[0], medium: counts[1], heavy: counts[2] });
    assert.equal(result.meansIncreasing, true);
    assert.equal(result.countsOk, false, counts.join("/"));
    assert.equal(result.pass, false, counts.join("/"));
  }
  const tenEach = computeB4({ light: level(10, 30), medium: level(10, 70), heavy: level(10, 110) });
  assert.equal(tenEach.pass, true);
  assert.equal(computeB4({ light: level(2, 30), medium: level(2, 70), heavy: level(2, 110) }, { requiredPerLevel: 2 }).pass, true);
  assert.throws(() => computeB4({}, { requiredPerLevel: 0 }), RangeError);
});

test("B5：N=9、(末−首)=2000 ms 恰好 4.00 次/秒；单槌过滤且 N<2 无数据", () => {
  const events = [
    ...Array.from({ length: 9 }, (_, index) => hit(1, 1000 + index * 250)),
    ...Array.from({ length: 8 }, (_, index) => hit(2, 1000 + index * 190)),
  ];
  const result = computeB5(events, { stickId: 1 });
  assert.equal(result.hits, 9);
  assert.equal(result.spanMs, 2000);
  assert.equal(result.speedHitsPerSecond, 4);
  assert.equal(result.pass, true);
  const short = computeB5(Array.from({ length: 8 }, (_, index) => hit(1, index * 300)), { stickId: 1 });
  assert.ok(short.speedHitsPerSecond < 4);
  assert.equal(short.pass, false);
  assert.equal(computeB5([hit(1, 1000)], { stickId: 1 }).pass, false);
  assert.throws(() => computeB5(events, {}), TypeError);
});

test("B6：双槌 10 对、时间差 20 ms → 10/10 通过；每行最多出现一次且必为不同槌", () => {
  const events = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    events.push(hit(1, 1000 + attempt * 1000));
    events.push(hit(2, 1000 + attempt * 1000 + 20));
  }
  const result = computeB6(events);
  assert.equal(result.pairCount, 10);
  assert.equal(result.requiredPairs, 8);
  assert.equal(result.pass, true);
  for (const pair of result.pairs) {
    assert.ok(Math.abs(pair.first.timeMs - pair.second.timeMs) <= 50);
    assert.notEqual(pair.first.stickId, pair.second.stickId);
  }
  const used = result.pairs.flatMap((pair) => [pair.first, pair.second]);
  assert.equal(new Set(used).size, 20);
});

test("B6：8/10 刚好达到 80% 通过，7/10 失败；阈值严格为 ≤50 ms", () => {
  const make = (count, offset) => {
    const events = [];
    for (let attempt = 0; attempt < count; attempt += 1) {
      events.push(hit(1, 2000 + attempt * 1000));
      events.push(hit(2, 2000 + attempt * 1000 + offset));
    }
    return events;
  };
  const eight = computeB6(make(8, 50));
  assert.equal(eight.pairCount, 8);
  assert.equal(eight.pass, true);
  const boundary = computeB6(make(8, 51));
  assert.equal(boundary.pairCount, 0);
  assert.equal(boundary.pass, false);
  assert.equal(computeB6(make(7, 10)).pass, false);
});

test("B6：A0,B10,B20,A30 全部在窗口内可组成两对（最大配对，不是只看第一对）", () => {
  const result = computeB6([hit(1, 0), hit(2, 10), hit(2, 20), hit(1, 30)], { targetPairs: 2 });
  assert.equal(result.pairCount, 2);
  assert.equal(result.requiredPairs, 2);
  assert.equal(result.pass, true);
  assert.deepEqual(result.pairs.map((pair) => pair.deltaMs), [10, 10]);
});

test("B6：更多鼓槌无序同时敲击时，同一行不会被重复配对", () => {
  const result = computeB6([hit(3, 0), hit(1, 0), hit(2, 0), hit(1, 0)], { targetPairs: 2 });
  const used = result.pairs.flatMap((pair) => [pair.first, pair.second]);
  assert.equal(new Set(used).size, used.length);
  assert.ok(result.pairCount >= 1);
});

test("HIT 固定行格式：严格校验、逗号数量和字段范围；解析可区分非法行", () => {
  const line = formatHitLine({ stickId: 2, timeMs: 1797831271123, velocity: 112, toneName: "高嗵鼓" });
  assert.equal(line, "HIT,2,1797831271123,112,高嗵鼓");
  const parsed = parseHitLog(`\ufeff${line}\r\n\nHIT,1,oops,90,底鼓\nHIT,1,100,-1,底鼓\nHIT,1,100,90\nHIT,1,100,90,底鼓\n`);
  // 注意：带 BOM 的首行会被 trim 去掉 BOM 并正常通过。
  assert.equal(parsed.events.length, 2);
  assert.deepEqual(parsed.events[0], { stickId: 2, timeMs: 1797831271123, velocity: 112, toneName: "高嗵鼓" });
  assert.equal(parsed.events[1].toneName, "底鼓");
  assert.equal(parsed.errors.length, 3);
  assert.throws(() => formatHitLine({ stickId: 1, timeMs: 1, velocity: 128, toneName: "底鼓" }), RangeError);
  assert.throws(() => formatHitLine({ stickId: 1, timeMs: 1, velocity: 100, toneName: "底,鼓" }), RangeError);
});
