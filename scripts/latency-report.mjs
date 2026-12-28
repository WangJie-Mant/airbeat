#!/usr/bin/env node
/**
 * B7 外部延迟证据计算器。
 *
 * 输入来自 240 fps 慢动作视频/示波器逐次标注的帧号；本脚本只负责把帧差
 * 换算成毫秒并计算统计量，不会用浏览器估计或串口时间戳伪造动作→出声延迟。
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const DEFAULT_FPS = 240;
export const DEFAULT_LIMIT_MS = 60;
export const DEFAULT_MIN_TRIALS = 10;

const HELP = `
响槌 AIRBEAT · B7 动作→出声延迟证据计算

用法：
  node scripts/latency-report.mjs --input latency-trials.json [选项]
  node scripts/latency-report.mjs --write-template latency-trials.json

输入 JSON：
  { "fps": 240, "method": "手机240fps/示波器…", "trials": [
      { "trial": 1, "actionFrame": 120, "soundFrame": 132 } ] }
  actionFrame 是槌开始接触/到位的第一帧；soundFrame 是扬声器起音第一帧。
  帧号必须为视频原始帧序号或同一段内的非负整数帧计数，所有 trial 使用同一 fps。

选项：
  --input <文件>          已逐次标注的 JSON
  --write-template <文件> 生成10次空白模板；目标文件已存在时不覆盖
  --fps <帧率>            覆盖 JSON 中的 fps（例如 240）
  --min-trials <次数>     最少有效次数，默认 10
  --limit-ms <毫秒>       每次延迟上限，默认 60
  --json                  输出完整 JSON
  -h, --help              帮助

判定：
  每次 latencyMs = (soundFrame − actionFrame) / fps × 1000。
  至少 minTrials 次有效记录，且每一次 latencyMs ≤ limitMs 才 PASS。
  另报告中位数/均值/最大值供报告与问题定位；脚本不替代真实逐帧测量。

退出码：0 次数充足且全部达标；1 次数充足但至少一次超限；2 参数/文件/模板未填/次数不足。
`;

export function computeLatencyReport(input, {
  fps = null,
  limitMs = DEFAULT_LIMIT_MS,
  minTrials = DEFAULT_MIN_TRIALS,
} = {}) {
  const frameRate = Number(fps ?? input?.fps ?? DEFAULT_FPS);
  const limit = Number(limitMs);
  const requiredTrials = Number(minTrials);
  if (!(Number.isFinite(frameRate) && frameRate > 0)) throw new RangeError("fps 必须大于 0");
  if (!(Number.isFinite(limit) && limit > 0)) throw new RangeError("limitMs 必须大于 0");
  if (!Number.isInteger(requiredTrials) || requiredTrials < 1) {
    throw new RangeError("minTrials 必须为正整数");
  }
  if (!Array.isArray(input?.trials)) throw new TypeError("输入 JSON 需要 trials 数组");

  const rawTrials = input.trials;
  const incomplete = rawTrials.length < requiredTrials
    || rawTrials.some((trial) =>
      !Number.isInteger(trial?.actionFrame) || !Number.isInteger(trial?.soundFrame));
  const trials = [];
  if (!incomplete) {
    for (let index = 0; index < rawTrials.length; index += 1) {
      const actionFrame = rawTrials[index].actionFrame;
      const soundFrame = rawTrials[index].soundFrame;
      if (actionFrame < 0 || soundFrame < actionFrame) {
        throw new RangeError(`第 ${index + 1} 次帧号无效：需 soundFrame ≥ actionFrame ≥ 0`);
      }
      const deltaFrames = soundFrame - actionFrame;
      const latencyMs = (deltaFrames / frameRate) * 1000;
      trials.push({
        trial: index + 1,
        actionFrame,
        soundFrame,
        deltaFrames,
        latencyMs,
        pass: latencyMs <= limit,
      });
    }
  }

  const enoughTrials = !incomplete && trials.length >= requiredTrials;
  const values = trials.map((trial) => trial.latencyMs).sort((a, b) => a - b);
  const summary = {
    count: trials.length,
    requiredTrials,
    medianMs: values.length
      ? (values.length % 2 ? values[(values.length - 1) / 2] : (values[values.length / 2 - 1] + values[values.length / 2]) / 2)
      : null,
    meanMs: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    minMs: values.length ? values[0] : null,
    maxMs: values.length ? values[values.length - 1] : null,
  };
  return {
    metric: "B7",
    kind: "external-action-to-sound-latency",
    fps: frameRate,
    limitMs: limit,
    requiredTrials,
    method: typeof input?.method === "string" ? input.method : "",
    complete: enoughTrials,
    sufficientTrials: enoughTrials,
    withinLimitCount: trials.filter((trial) => trial.pass).length,
    trials,
    summary,
    pass: enoughTrials && trials.length === rawTrials.length && trials.every((trial) => trial.pass),
  };
}

export function parseLatencyArguments(argv) {
  const options = { input: null, writeTemplate: null, fps: null, limitMs: DEFAULT_LIMIT_MS, minTrials: DEFAULT_MIN_TRIALS, json: false, help: false };
  const numeric = { "--fps": "fps", "--limit-ms": "limitMs", "--min-trials": "minTrials" };
  for (let index = 0; index < argv.length; index += 1) {
    let argument = argv[index];
    if (argument === "-h" || argument === "--help") { options.help = true; continue; }
    if (argument === "--json") { options.json = true; continue; }
    let inline = null;
    const equal = argument.indexOf("=");
    if (equal > 0) { inline = argument.slice(equal + 1); argument = argument.slice(0, equal); }
    if (argument === "--input" || argument === "--write-template") {
      const value = inline ?? argv[++index];
      if (!value) throw new Error(`${argument} 需要文件路径`);
      if (argument === "--input") options.input = value; else options.writeTemplate = value;
      continue;
    }
    if (Object.hasOwn(numeric, argument)) {
      const value = inline ?? argv[++index];
      const number = Number(value);
      if (value === undefined || !Number.isFinite(number)) throw new Error(`${argument} 需要有效数值`);
      options[numeric[argument]] = number;
      continue;
    }
    throw new Error(`未知参数：${argv[index]}`);
  }
  if (options.input && options.writeTemplate) throw new Error("--input 与 --write-template 每次只用一个");
  return options;
}

export function makeLatencyTemplate(fps = DEFAULT_FPS, minTrials = DEFAULT_MIN_TRIALS) {
  return {
    _instructions: "用同一段慢动作视频的原始帧号填写 actionFrame 与 soundFrame；全部填完再运行 latency-report，保留原始视频作为旁证。",
    fps,
    method: "",
    trials: Array.from({ length: minTrials }, (_, index) => ({
      trial: index + 1, actionFrame: null, soundFrame: null,
    })),
  };
}

function formatHuman(report) {
  const lines = [
    "响槌 AIRBEAT · B7 动作→出声延迟外部证据",
    `帧率 ${report.fps} fps｜每次上限 ${report.limitMs} ms｜至少 ${report.requiredTrials} 次`,
    report.method ? `测量方法：${report.method}` : "测量方法：未填写（请在输入 JSON 的 method 记设备/帧率/角度）",
    "─".repeat(68),
  ];
  if (!report.sufficientTrials) {
    lines.push(`[INCOMPLETE] 有效逐次记录 ${report.summary.count}/${report.requiredTrials}，请填完模板中的全部帧号。`);
  } else {
    for (const trial of report.trials) {
      lines.push(`#${String(trial.trial).padStart(2, "0")}  actionFrame=${trial.actionFrame}  soundFrame=${trial.soundFrame}  Δ帧=${trial.deltaFrames}  ${trial.latencyMs.toFixed(2)} ms  ${trial.pass ? "PASS" : "FAIL"}`);
    }
    lines.push("─".repeat(68));
    lines.push(`汇总：中位数 ${report.summary.medianMs.toFixed(2)} ms｜均值 ${report.summary.meanMs.toFixed(2)} ms｜最大 ${report.summary.maxMs.toFixed(2)} ms｜达标 ${report.withinLimitCount}/${report.summary.count}`);
    lines.push(`结论：${report.pass ? "PASS（每一次动作→出声均 ≤ 上限）" : "FAIL（至少一次超过上限；如实保留并定位改进）"}`);
  }
  lines.push("说明：本报告只计算你逐帧标注的外部证据；原始视频/示波器波形必须一并留存。");
  return lines.join("\n");
}

async function main() {
  let options;
  try { options = parseLatencyArguments(process.argv.slice(2)); }
  catch (error) { console.error(`参数错误：${error.message}\n${HELP}`); process.exitCode = 2; return; }
  if (options.help) { console.log(HELP.trim()); return; }
  if (options.writeTemplate) {
    try {
      const template = makeLatencyTemplate(options.fps ?? DEFAULT_FPS, options.minTrials);
      await writeFile(path.resolve(options.writeTemplate), `${JSON.stringify(template, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      console.log(`已生成空白模板：${path.resolve(options.writeTemplate)}（未覆盖已有文件）`);
    } catch (error) { console.error(`模板写入失败：${error.message}`); process.exitCode = 2; }
    return;
  }
  if (!options.input) { console.error(`缺少 --input <文件>。\n${HELP}`); process.exitCode = 2; return; }
  try {
    const input = JSON.parse(await readFile(path.resolve(options.input), "utf8"));
    const effectiveInput = options.fps === null ? input : { ...input, fps: options.fps };
    const report = computeLatencyReport(effectiveInput, { limitMs: options.limitMs, minTrials: options.minTrials });
    console.log(options.json ? JSON.stringify(report, null, 2) : formatHuman(report));
    process.exitCode = report.pass ? 0 : report.sufficientTrials ? 1 : 2;
  } catch (error) {
    console.error(`B7 核验失败：${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
