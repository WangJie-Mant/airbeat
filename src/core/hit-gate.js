/**
 * 每只鼓槌独立计时的去抖门。全局不设冷却，因此左右手快速交替不会被误吞。
 * 时间单位为毫秒；默认 40 ms 远小于 4 次/秒滚奏的 250 ms 间隔。
 */
export class HitGate {
  constructor(debounceMs = 40) {
    this.debounceMs = normalizeDebounce(debounceMs);
    this.lastByKey = new Map();
  }

  setDebounceMs(debounceMs) {
    this.debounceMs = normalizeDebounce(debounceMs);
  }

  /** 返回 true 表示通过（并记录这次敲击）；false 表示与上一次同槌事件过近。 */
  allow(key, timeMs) {
    const previous = this.lastByKey.get(key);
    if (previous !== undefined && timeMs - previous < this.debounceMs) return false;
    this.lastByKey.set(key, timeMs);
    return true;
  }

  reset(key) {
    if (key === undefined) this.lastByKey.clear();
    else this.lastByKey.delete(key);
  }
}

function normalizeDebounce(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 40;
  return Math.min(250, Math.max(0, number));
}
