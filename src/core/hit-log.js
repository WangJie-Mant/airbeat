/**
 * 验收日志的固定单行格式（不含表头、注释、来源或调试字段）：
 * HIT,<槌编号>,<毫秒时间戳>,<velocity 0-127>,<音区/音色名>
 */
const HIT_RE = /^HIT,(\d+),(\d+),(\d+),([^,\r\n]+)$/;

export function formatHitLine(hit) {
  const stickId = Number(hit.stickId);
  const timeMs = Number(hit.timeMs);
  const velocity = Number(hit.velocity);
  const toneName = String(hit.toneName ?? "").trim();
  if (!Number.isInteger(stickId) || stickId < 1) throw new RangeError("槌编号必须为正整数");
  if (!Number.isSafeInteger(timeMs) || timeMs < 0) throw new RangeError("时间戳必须为非负整数毫秒");
  if (!Number.isInteger(velocity) || velocity < 0 || velocity > 127) {
    throw new RangeError("velocity 必须在 0–127");
  }
  if (!toneName || /[,\r\n]/.test(toneName)) throw new RangeError("音色名不能为空且不能含逗号/换行");
  return `HIT,${stickId},${timeMs},${velocity},${toneName}`;
}

/**
 * @param {string} text
 * @returns {{events:Array<object>, errors:Array<{lineNo:number,text:string,reason:string}>}}
 */
export function parseHitLog(text) {
  const events = [];
  const errors = [];
  const lines = String(text ?? "").split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const line = raw.trim();
    if (!line) continue;
    const match = HIT_RE.exec(line);
    if (!match) {
      errors.push({ lineNo: index + 1, text: raw, reason: "不符合 HIT,id,time,velocity,name 格式" });
      continue;
    }
    const stickId = Number(match[1]);
    const timeMs = Number(match[2]);
    const velocity = Number(match[3]);
    const toneName = match[4].trim();
    if (!Number.isSafeInteger(stickId) || stickId < 1) {
      errors.push({ lineNo: index + 1, text: raw, reason: "槌编号无效" });
      continue;
    }
    if (!Number.isSafeInteger(timeMs) || timeMs < 0) {
      errors.push({ lineNo: index + 1, text: raw, reason: "时间戳无效" });
      continue;
    }
    if (!Number.isInteger(velocity) || velocity < 0 || velocity > 127) {
      errors.push({ lineNo: index + 1, text: raw, reason: "velocity 超出 0–127" });
      continue;
    }
    if (!toneName) {
      errors.push({ lineNo: index + 1, text: raw, reason: "音色名为空" });
      continue;
    }
    events.push({ stickId, timeMs, velocity, toneName });
  }
  return { events, errors };
}
