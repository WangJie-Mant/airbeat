/**
 * B2–B6 的纯函数实现，严格按任务书“统一测试协议”。
 * 脚本 scripts/audit.mjs 和浏览器端共享同一套规则，便于单元测试。
 */

function sorted(events) {
  return [...events].sort((a, b) => a.timeMs - b.timeMs || a.stickId - b.stickId);
}

/**
 * B2：只看被测槌；Δt≈2000 记漏 1 击，≈3000 记漏 2 击（round(Δt/节拍)−1）；
 * Δt<300 ms 记一次重复触发（同时计入 B3）。默认按统一协议的 50 拍分母；
 * 任务书基本要求表写 20 击时，可传 expected=20。
 */
export function computeB2(events, { stickId, beatMs = 1000, expected = 50, repeatMs = 300 } = {}) {
  if (stickId === undefined || stickId === null) throw new TypeError("B2 需要被测槌 stickId");
  if (!(beatMs > 0)) throw new RangeError("beatMs 必须大于 0");
  if (!(expected > 0)) throw new RangeError("expected 必须大于 0");
  const chosen = sorted(events.filter((event) => event.stickId === stickId));
  const intervals = [];
  let missed = 0;
  let repeats = 0;
  for (let index = 1; index < chosen.length; index += 1) {
    const delta = chosen[index].timeMs - chosen[index - 1].timeMs;
    intervals.push(delta);
    if (delta < repeatMs) repeats += 1;
    else missed += Math.max(0, Math.round(delta / beatMs) - 1);
  }
  const detected = Math.max(0, expected - missed);
  const detectionRate = (detected / expected) * 100;
  return {
    metric: "B2", stickId, hitCount: chosen.length, expected, beatMs, repeatMs,
    missed, repeats, detectionRate, intervals,
    target: 90,
    pass: detectionRate >= 90,
  };
}

/**
 * B3：60 秒空窗日志里的每一行 HIT 都是误触发；统一协议还规定
 * B2 中被判为 Δt<300 ms 的重复触发同时计入 B3 的误触发次数。
 */
export function computeB3(events, { target = 3, extraFalseTriggers = 0 } = {}) {
  if (!Number.isInteger(extraFalseTriggers) || extraFalseTriggers < 0) {
    throw new RangeError("extraFalseTriggers 必须为非负整数");
  }
  const hits = events.length;
  const spanMs = hits ? events[hits - 1].timeMs - events[0].timeMs : 0;
  const falseTriggers = hits + extraFalseTriggers;
  return {
    metric: "B3", hits, windowHits: hits, extraFalseTriggers, falseTriggers, spanMs,
    target, pass: falseTriggers <= target,
  };
}

export function meanVelocity(events) {
  if (!events.length) return null;
  return events.reduce((sum, event) => sum + event.velocity, 0) / events.length;
}

/**
 * B4：轻/中/重各一个文件、每档恰好 10 击，各取全文件 velocity 均值；
 * 通过需要三档计数都正确且均值严格递增。
 */
export function computeB4({ light = [], medium = [], heavy = [] } = {}, { requiredPerLevel = 10 } = {}) {
  if (!Number.isInteger(requiredPerLevel) || requiredPerLevel < 1) {
    throw new RangeError("requiredPerLevel 必须为正整数");
  }
  const lightMean = meanVelocity(light);
  const mediumMean = meanVelocity(medium);
  const heavyMean = meanVelocity(heavy);
  const counts = { light: light.length, medium: medium.length, heavy: heavy.length };
  const complete = light.length > 0 && medium.length > 0 && heavy.length > 0;
  const countsOk = counts.light === requiredPerLevel
    && counts.medium === requiredPerLevel
    && counts.heavy === requiredPerLevel;
  const meansIncreasing =
    complete && lightMean < mediumMean && mediumMean < heavyMean;
  return {
    metric: "B4", counts, requiredPerLevel, countsOk,
    means: { light: lightMean, medium: mediumMean, heavy: heavyMean },
    meansIncreasing,
    pass: countsOk && meansIncreasing,
  };
}

/** B5：速度 = (N−1)/(t末−t首)×1000，只统计被测槌，要求 ≥4 次/秒。 */
export function computeB5(events, { stickId, target = 4 } = {}) {
  if (stickId === undefined || stickId === null) throw new TypeError("B5 需要被测槌 stickId");
  const chosen = sorted(events.filter((event) => event.stickId === stickId));
  const spanMs = chosen.length >= 2 ? chosen[chosen.length - 1].timeMs - chosen[0].timeMs : 0;
  const speed = spanMs > 0 ? ((chosen.length - 1) / spanMs) * 1000 : null;
  return {
    metric: "B5", stickId, hits: chosen.length, spanMs, speedHitsPerSecond: speed,
    target, pass: speed !== null && speed >= target,
  };
}

/**
 * B6：按时间排序，不同槌编号且时间差 ≤50 ms 的两行配成一对，每行只用一次。
 * 默认目标 10 对，成功 ≥8 对（80%）。
 */
export function computeB6(events, { thresholdMs = 50, targetPairs = 10 } = {}) {
  if (!(targetPairs > 0)) throw new RangeError("targetPairs 必须大于 0");
  const ordered = sorted(events);
  const stickIds = autoStickIds(ordered);
  let pairs = [];
  if (stickIds.length === 2) {
    // 双槌场景：两组各自按时间排序后双指针配对。对“时间差 ≤ 阈值”的二分图，
    // 这能得到最大配对数，且每次配对的两行不同槌、每行只用一次。
    const [leftId, rightId] = stickIds;
    const left = ordered.filter((event) => event.stickId === leftId);
    const right = ordered.filter((event) => event.stickId === rightId);
    let i = 0;
    let j = 0;
    while (i < left.length && j < right.length) {
      const delta = left[i].timeMs - right[j].timeMs;
      if (Math.abs(delta) <= thresholdMs) {
        const earlier = delta <= 0 ? left[i] : right[j];
        const later = delta <= 0 ? right[j] : left[i];
        pairs.push({ first: earlier, second: later, deltaMs: Math.abs(delta) });
        i += 1;
        j += 1;
      } else if (delta < -thresholdMs) {
        i += 1;
      } else {
        j += 1;
      }
    }
    pairs.sort((a, b) => a.first.timeMs - b.first.timeMs);
  } else if (stickIds.length > 2) {
    // 三只以上鼓槌参与时使用按时间排序的贪心，保证每行最多进入一对。
    const used = new Set();
    for (let i = 0; i < ordered.length; i += 1) {
      if (used.has(i)) continue;
      for (let j = i + 1; j < ordered.length; j += 1) {
        if (ordered[j].timeMs - ordered[i].timeMs > thresholdMs) break;
        if (used.has(j) || ordered[j].stickId === ordered[i].stickId) continue;
        used.add(i);
        used.add(j);
        pairs.push({
          first: ordered[i],
          second: ordered[j],
          deltaMs: ordered[j].timeMs - ordered[i].timeMs,
        });
        break;
      }
    }
  }
  const requiredPairs = Math.ceil(targetPairs * 0.8);
  return {
    metric: "B6", events: ordered.length, stickIds, pairs, pairCount: pairs.length,
    thresholdMs, targetPairs, requiredPairs,
    pass: pairs.length >= requiredPairs,
  };
}

export function autoStickIds(events) {
  return [...new Set(events.map((event) => event.stickId))].sort((a, b) => a - b);
}
