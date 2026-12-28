#!/usr/bin/env node
/**
 * B2–B6 自动核验：读取应用「验收模式」按测试标签下载的 .log 文件。
 *
 * 约定（与验收台的“测试标签”一一对应）：
 *   b2.log        单槌 60 BPM 检出率       b5.log        单槌连续滚奏
 *   b3.log        60 秒无敲击意图误触发    b6.log        双槌同时敲击
 *   b4-light.log / b4-mid.log / b4-heavy.log             轻 / 中 / 重力度
 *
 * 用法见下方 help()；无第三方依赖。
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  autoStickIds,
  computeB2,
  computeB3,
  computeB4,
  computeB5,
  computeB6,
} from "../src/core/acceptance-metrics.js";
import { parseHitLog } from "../src/core/hit-log.js";

const FILES = Object.freeze({
  b2: "b2.log",
  b3: "b3.log",
  b4Light: "b4-light.log",
  b4Mid: "b4-mid.log",
  b4Heavy: "b4-heavy.log",
  b5: "b5.log",
  b6: "b6.log",
});

const HELP = `
响槌 AIRBEAT · B2–B6 自动核验

用法：
  npm run audit -- --dir <验收日志目录> [选项]
  node scripts/audit.mjs --dir <验收日志目录> [选项]

日志文件（把验收台下载的 b2.log … b6.log 放进同一目录）：
  b2.log  b3.log  b4-light.log  b4-mid.log  b4-heavy.log  b5.log  b6.log
  可用测试标签「原始记录」自行改名；没有提供的文件会标为缺失。

选项：
  --b2-stick <编号>       B2 被测槌；b2.log 只有一个槌时可省略
  --b5-stick <编号>       B5 被测槌；b5.log 只有一个槌时可省略
  --expected-b2 <数量>    B2 目标拍数，默认 50（统一测试协议）。可按基本要求表传 20
  --beat-ms <毫秒>        B2 节拍，默认 1000 ms（60 BPM）
  --target-b6 <数量>      B6 预期配对总数，默认 10；通过阈值按其 80% 取整
  --threshold-b6 <毫秒>   B6 两槌时间差阈值，默认 50 ms
  --json                 输出机器可读 JSON
  -h, --help             显示本帮助

判定补充：
  B3 的总误触发 = b3.log 空窗 HIT 行数 + b2.log 中 Δt<300 ms 的重复触发数。
  B4 要求轻/中/重三个文件各恰好 10 行 HIT，再比较 velocity 均值严格递增。

退出码：0 全部有数据且通过；1 有指标未达标/日志含非法行；2 文件缺失或参数错误。
`;

function parseArguments(argv) {
  const options = {
    dir: null,
    json: false,
    help: false,
    b2Stick: null,
    b5Stick: null,
    expectedB2: 50,
    beatMs: 1000,
    targetB6: 10,
    thresholdB6: 50,
  };
  const numeric = {
    "--b2-stick": "b2Stick",
    "--b5-stick": "b5Stick",
    "--expected-b2": "expectedB2",
    "--beat-ms": "beatMs",
    "--target-b6": "targetB6",
    "--threshold-b6": "thresholdB6",
  };
  for (let index = 0; index < argv.length; index += 1) {
    let argument = argv[index];
    if (argument === "-h" || argument === "--help") {
      options.help = true;
      continue;
    }
    if (argument === "--json") {
      options.json = true;
      continue;
    }
    let inlineValue = null;
    const equalIndex = argument.indexOf("=");
    if (equalIndex > 0) {
      inlineValue = argument.slice(equalIndex + 1);
      argument = argument.slice(0, equalIndex);
    }
    if (argument === "--dir") {
      const value = inlineValue ?? argv[++index];
      if (!value) throw new Error("--dir 需要一个目录路径");
      options.dir = value;
      continue;
    }
    if (Object.hasOwn(numeric, argument)) {
      const value = inlineValue ?? argv[++index];
      if (value === undefined) throw new Error(`${argument} 需要一个数值`);
      const key = numeric[argument];
      const number = Number(value);
      if (!Number.isFinite(number)) throw new Error(`${argument} 不是有效数值：${value}`);
      if (key === "b2Stick" || key === "b5Stick") {
        if (!Number.isInteger(number) || number < 1) throw new Error(`${argument} 需要正整数`);
      }
      if (key === "expectedB2" && (!Number.isInteger(number) || number < 1)) {
        throw new Error("--expected-b2 需要正整数");
      }
      if (key === "targetB6" && (!Number.isInteger(number) || number < 1)) {
        throw new Error("--target-b6 需要正整数");
      }
      if (key === "beatMs" && !(number > 0)) throw new Error("--beat-ms 必须大于 0");
      if (key === "thresholdB6" && !(number >= 0)) throw new Error("--threshold-b6 不能为负");
      options[key] = number;
      continue;
    }
    if (!argument.startsWith("-") && options.dir === null) {
      options.dir = argument;
      continue;
    }
    throw new Error(`未知参数：${argv[index]}`);
  }
  return options;
}

async function readOptionalLog(directory, filename) {
  try {
    const text = await readFile(path.join(directory, filename), "utf8");
    return { filename, ...parseHitLog(text) };
  } catch (error) {
    if (error.code === "ENOENT") return { filename, missing: true, events: [], errors: [] };
    throw error;
  }
}

function chooseStick(events, explicit, label) {
  const ids = autoStickIds(events);
  if (explicit !== null) {
    if (!ids.includes(explicit)) {
      return { error: `${label} 日志中没有槌 ${explicit} 的 HIT 行` };
    }
    return { stickId: explicit };
  }
  if (ids.length === 1) return { stickId: ids[0] };
  if (ids.length === 0) return { error: `${label} 日志没有 HIT 行` };
  return {
    error: `${label} 日志中有多只槌（${ids.join(", ")}），请用 ${label === "B2" ? "--b2-stick" : "--b5-stick"} 指定被测槌`,
  };
}

function buildReport(options, loaded) {
  const results = { b2: null, b3: null, b4: null, b5: null, b6: null };
  const missing = [];
  for (const key of Object.keys(FILES)) {
    if (loaded[key].missing) missing.push(FILES[key]);
  }

  if (!loaded.b2.missing) {
    const choice = chooseStick(loaded.b2.events, options.b2Stick, "B2");
    results.b2 = choice.error
      ? { metric: "B2", error: choice.error, pass: false }
      : computeB2(loaded.b2.events, {
          stickId: choice.stickId,
          beatMs: options.beatMs,
          expected: options.expectedB2,
        });
  }
  if (!loaded.b3.missing) {
    const b2Repeats = results.b2 && !results.b2.error ? results.b2.repeats : 0;
    results.b3 = computeB3(loaded.b3.events, { extraFalseTriggers: b2Repeats });
  }
  if (!loaded.b4Light.missing && !loaded.b4Mid.missing && !loaded.b4Heavy.missing) {
    results.b4 = computeB4({
      light: loaded.b4Light.events,
      medium: loaded.b4Mid.events,
      heavy: loaded.b4Heavy.events,
    });
  }
  if (!loaded.b5.missing) {
    const choice = chooseStick(loaded.b5.events, options.b5Stick, "B5");
    results.b5 = choice.error
      ? { metric: "B5", error: choice.error, pass: false }
      : computeB5(loaded.b5.events, { stickId: choice.stickId });
  }
  if (!loaded.b6.missing) {
    results.b6 = computeB6(loaded.b6.events, {
      thresholdMs: options.thresholdB6,
      targetPairs: options.targetB6,
    });
  }

  const invalid = {};
  for (const key of Object.keys(FILES)) {
    if (loaded[key].errors.length) invalid[FILES[key]] = loaded[key].errors;
  }
  const provided = Object.values(results).filter((result) => result !== null);
  const passed = provided.filter((result) => result.pass && !result.error);
  const failed = provided.filter((result) => !result.pass || result.error);
  const allComplete = missing.length === 0 && Object.values(results).every(Boolean);
  const allPass = allComplete && failed.length === 0 && Object.keys(invalid).length === 0;
  return {
    ok: allPass,
    complete: allComplete,
    directory: path.resolve(options.dir),
    options: {
      b2Stick: options.b2Stick,
      b5Stick: options.b5Stick,
      expectedB2: options.expectedB2,
      beatMs: options.beatMs,
      targetB6: options.targetB6,
      thresholdB6: options.thresholdB6,
    },
    results,
    missing,
    invalid,
    summary: {
      provided: provided.length,
      passed: passed.length,
      failed: failed.length,
      metrics: "B2–B6（B4 为轻/中/重三文件合并一项）",
    },
  };
}

function mark(pass) {
  return pass ? "PASS" : "FAIL";
}

function formatNonJson(report) {
  const lines = [];
  lines.push("响槌 AIRBEAT · B2–B6 自动核验");
  lines.push(`日志目录：${report.directory}`);
  lines.push(`选项：B2 分母 ${report.options.expectedB2}，节拍 ${report.options.beatMs} ms，B6 阈值 ${report.options.thresholdB6} ms`);
  lines.push("─".repeat(76));
  const r = report.results;

  if (r.b2 === null) lines.push("[缺失] B2 检出率：未提供 b2.log");
  else if (r.b2.error) lines.push(`[ERROR] B2 检出率：${r.b2.error}`);
  else {
    lines.push(`[${mark(r.b2.pass)}] B2 检出率｜槌 ${r.b2.stickId}｜HIT ${r.b2.hitCount} 行｜漏击 ${r.b2.missed}｜重复触发(<300ms) ${r.b2.repeats}`);
    lines.push(`       (${r.b2.expected} − ${r.b2.missed}) / ${r.b2.expected} = ${r.b2.detectionRate.toFixed(2)}%｜目标 ≥ 90%`);
  }

  if (r.b3 === null) lines.push("[缺失] B3 误触发：未提供 b3.log");
  else {
    const breakdown = r.b3.extraFalseTriggers
      ? `（空窗 ${r.b3.windowHits} 行 + B2 重复触发 ${r.b3.extraFalseTriggers} 次）`
      : "（空窗）";
    lines.push(`[${mark(r.b3.pass)}] B3 误触发｜${r.b3.falseTriggers} 行${breakdown}｜空窗跨度为 ${r.b3.spanMs} ms｜目标 ≤ ${r.b3.target} 行`);
  }

  if (r.b4 === null) lines.push("[缺失] B4 力度分级：需同时提供 b4-light.log、b4-mid.log、b4-heavy.log");
  else {
    const fmt = (value) => (value === null ? "无数据" : value.toFixed(2));
    lines.push(`[${mark(r.b4.pass)}] B4 力度分级｜计数 轻 ${r.b4.counts.light}/${r.b4.requiredPerLevel}、中 ${r.b4.counts.medium}/${r.b4.requiredPerLevel}、重 ${r.b4.counts.heavy}/${r.b4.requiredPerLevel}｜均值 轻 ${fmt(r.b4.means.light)} < 中 ${fmt(r.b4.means.medium)} < 重 ${fmt(r.b4.means.heavy)}`);
  }

  if (r.b5 === null) lines.push("[缺失] B5 滚奏：未提供 b5.log");
  else if (r.b5.error) lines.push(`[ERROR] B5 滚奏：${r.b5.error}`);
  else {
    const speed = r.b5.speedHitsPerSecond === null ? "无数据" : r.b5.speedHitsPerSecond.toFixed(2);
    lines.push(`[${mark(r.b5.pass)}] B5 滚奏速度｜槌 ${r.b5.stickId}｜N=${r.b5.hits}｜Δt=${r.b5.spanMs} ms｜${speed} 次/秒｜目标 ≥ ${r.b5.target}`);
  }

  if (r.b6 === null) lines.push("[缺失] B6 双槌同步：未提供 b6.log");
  else lines.push(`[${mark(r.b6.pass)}] B6 双槌同步｜${r.b6.events} 行 HIT｜不同槌且 |Δt| ≤ ${r.b6.thresholdMs} ms 配成 ${r.b6.pairCount} 对｜要求 ≥ ${r.b6.requiredPairs}/${r.b6.targetPairs}`);

  if (Object.keys(report.invalid).length) {
    lines.push("─".repeat(76));
    lines.push("以下文件含不符合固定 HIT 格式的行（已跳过，仍计入非法日志）：");
    for (const [filename, errors] of Object.entries(report.invalid)) {
      for (const error of errors.slice(0, 3)) {
        lines.push(`  ${filename}:${error.lineNo} — ${error.reason}`);
      }
      if (errors.length > 3) lines.push(`  ${filename}: 另 ${errors.length - 3} 行非法`);
    }
  }

  if (report.missing.length) {
    lines.push("─".repeat(76));
    lines.push(`仍缺日志：${report.missing.join("、")}`);
  }
  lines.push("─".repeat(76));
  lines.push(`汇总：${report.summary.passed}/${report.summary.provided} 项已有数据且通过；${report.complete ? "B2–B6 文件齐全" : "B2–B6 尚未齐全"}。`);
  if (report.ok) lines.push("结论：全部通过（本脚本只核验日志规则，不代替实机端到端 B7 延迟测试）。");
  else if (!report.complete) lines.push("结论：尚未完成。补齐缺失日志后再运行。");
  else lines.push("结论：未通过；请查看 FAIL / ERROR / 非法行。");
  return lines.join("\n");
}

async function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    console.error(`参数错误：${error.message}\n${HELP}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(HELP.trim());
    return;
  }
  if (!options.dir) {
    console.error(`缺少 --dir <验收日志目录>。\n${HELP}`);
    process.exitCode = 2;
    return;
  }
  try {
    const directory = path.resolve(options.dir);
    // 先确认目录存在，给出比 ENOENT 更明确的提示。
    const names = await readdir(directory);
    if (!names.length) {
      console.error(`日志目录为空：${directory}`);
      process.exitCode = 2;
      return;
    }
    const loaded = {};
    for (const [key, filename] of Object.entries(FILES)) {
      loaded[key] = await readOptionalLog(directory, filename);
    }
    const report = buildReport(options, loaded);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(formatNonJson(report));
    if (report.ok) process.exitCode = 0;
    else if (!report.complete) process.exitCode = 2;
    else process.exitCode = 1;
  } catch (error) {
    console.error(`无法读取验收日志：${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

export { buildReport, parseArguments };
