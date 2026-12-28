import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatHitLine } from "../src/core/hit-log.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "audit.mjs");

function lines(events, toneName = "底鼓") {
  return events.map((event) => formatHitLine({ ...event, toneName })).join("\n") + "\n";
}

function pairs(count, offset = 20) {
  const events = [];
  for (let index = 0; index < count; index += 1) {
    events.push({ stickId: 1, timeMs: 10_000 + index * 1000, velocity: 100 });
    events.push({ stickId: 2, timeMs: 10_000 + index * 1000 + offset, velocity: 96 });
  }
  return events;
}

async function writeFixture(directory) {
  const b2 = Array.from({ length: 50 }, (_, index) => ({ stickId: 1, timeMs: 5000 + index * 1000, velocity: 90 }));
  // 加入另一只槌的杂项，验证 --b2-stick 只选被测槌。
  b2.push({ stickId: 2, timeMs: 5070, velocity: 70 }, { stickId: 2, timeMs: 18_444, velocity: 70 });
  await writeFile(path.join(directory, "b2.log"), lines(b2));
  await writeFile(path.join(directory, "b3.log"), lines([
    { stickId: 1, timeMs: 1000, velocity: 80 },
    { stickId: 2, timeMs: 31_000, velocity: 72 },
    { stickId: 1, timeMs: 60_000, velocity: 65 },
  ], "军鼓"));
  await writeFile(path.join(directory, "b4-light.log"), lines(
    Array.from({ length: 10 }, (_, index) => ({ stickId: 1, timeMs: 1000 + index * 300, velocity: 20 + index * 2 })),
    "闭镲",
  ));
  await writeFile(path.join(directory, "b4-mid.log"), lines(
    Array.from({ length: 10 }, (_, index) => ({ stickId: 1, timeMs: 1000 + index * 300, velocity: 60 + index * 2 })),
    "闭镲",
  ));
  await writeFile(path.join(directory, "b4-heavy.log"), lines(
    Array.from({ length: 10 }, (_, index) => ({ stickId: 1, timeMs: 1000 + index * 300, velocity: 104 + index * 2 })),
    "吊镲",
  ));
  await writeFile(path.join(directory, "b5.log"), lines(
    Array.from({ length: 9 }, (_, index) => ({ stickId: 1, timeMs: 8000 + index * 250, velocity: 95 })),
    "军鼓",
  ));
  await writeFile(path.join(directory, "b6.log"), lines(pairs(10), "底鼓"));
}

function runAudit(args) {
  // node --test 会给测试子进程注入 NODE_TEST_CONTEXT；主动剥离，避免被误当成测试 worker。
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8", env });
}

test("CLI 自动核验：按固定标签读入六类日志，B2–B6 全部 PASS 且 JSON/退出码 0", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "airbeat-audit-"));
  try {
    await writeFixture(directory);
    const result = runAudit(["--dir", directory, "--b2-stick", "1", "--b5-stick", "1", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.complete, true);
    assert.deepEqual(report.missing, []);
    assert.deepEqual(report.invalid, {});
    assert.equal(report.results.b2.stickId, 1);
    assert.equal(report.results.b2.detectionRate, 100);
    assert.equal(report.results.b2.repeats, 0);
    assert.equal(report.results.b3.pass, true);
    assert.equal(report.results.b4.pass, true);
    assert.equal(report.results.b4.means.light, 29);
    assert.equal(report.results.b4.means.medium, 69);
    assert.equal(report.results.b4.means.heavy, 113);
    assert.equal(report.results.b5.speedHitsPerSecond, 4);
    assert.equal(report.results.b6.pairCount, 10);
    assert.equal(report.summary.passed, 5);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("CLI 人类可读输出包含公式/阈值与 PASS；缺少日志时退出码 2 并列出缺失项", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "airbeat-audit-"));
  try {
    await writeFixture(directory);
    const withFlags = runAudit(["--dir", directory, "--b2-stick=1", "--b5-stick=1"]);
    assert.equal(withFlags.status, 0, withFlags.stderr);
    assert.match(withFlags.stdout, /\(50 − 0\) \/ 50 = 100\.00%/);
    assert.match(withFlags.stdout, /4\.00 次\/秒/);
    assert.match(withFlags.stdout, /全部通过/);

    await unlink(path.join(directory, "b4-heavy.log"));
    const missing = runAudit(["--dir", directory, "--b2-stick", "1", "--b5-stick", "1", "--json"]);
    assert.equal(missing.status, 2);
    const report = JSON.parse(missing.stdout);
    assert.equal(report.ok, false);
    assert.equal(report.complete, false);
    assert.ok(report.missing.includes("b4-heavy.log"));
    assert.equal(report.results.b4, null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("CLI 非法日志行使核验失败（退出码 1）并在 JSON invalid 中定位；无 b2-stick 且多槌会明确报错", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "airbeat-audit-"));
  try {
    await writeFixture(directory);
    // b2 含两只槌且未指定 --b2-stick：指标 ERROR，不是悄悄拿错槌。
    const ambiguous = runAudit(["--dir", directory, "--b5-stick", "1", "--json"]);
    assert.equal(ambiguous.status, 1);
    const ambiguousReport = JSON.parse(ambiguous.stdout);
    assert.equal(ambiguousReport.results.b2.pass, false);
    assert.match(ambiguousReport.results.b2.error, /--b2-stick/);

    // 仅测单槌时允许省略被测槌参数（删除 B2 中的第二只槌和其杂项）。
    const b2Single = Array.from({ length: 50 }, (_, index) => ({ stickId: 1, timeMs: 5000 + index * 1000, velocity: 90 }));
    await writeFile(path.join(directory, "b2.log"), lines(b2Single));
    const auto = runAudit(["--dir", directory, "--b5-stick=1", "--json"]);
    assert.equal(auto.status, 0, auto.stdout);
    assert.equal(JSON.parse(auto.stdout).results.b2.stickId, 1);

    // 插入一行坏格式，其余指标照常计算，但总结果必须 FAIL。
    const b3Path = path.join(directory, "b3.log");
    const original = [
      "HIT,1,1000,80,军鼓", "HIT,2,31000,72,军鼓", "HIT,1,60000,65,军鼓",
    ].join("\n") + "\n";
    await writeFile(b3Path, `${original}not-a-hit,1,10,20,30\n`);
    const bad = runAudit(["--dir", directory, "--b5-stick=1", "--json"]);
    assert.equal(bad.status, 1);
    const report = JSON.parse(bad.stdout);
    assert.equal(report.ok, false);
    assert.equal(report.results.b3.pass, true);
    assert.equal(report.invalid["b3.log"].length, 1);
    assert.equal(report.invalid["b3.log"][0].lineNumber ?? report.invalid["b3.log"][0].lineNo, 4);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("CLI 参数错误与 --help 行为：坏参数退出码 2，帮助退出 0", () => {
  const bad = runAudit(["--dir", "/definitely/not/here", "--json"]);
  assert.equal(bad.status, 2);
  const badArg = runAudit(["--dir", ".", "--beat-ms", "0"]);
  assert.equal(badArg.status, 2);
  assert.match(badArg.stderr, /--beat-ms 必须大于 0/);
  const help = runAudit(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /B2–B6 自动核验/);
  assert.match(help.stdout, /--expected-b2/);
});

test("CLI B3 联合判定：b2.log 的重复触发并入 b3 空窗计数，合计超过3次即整体失败", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "airbeat-audit-"));
  try {
    await writeFixture(directory);
    const b2Path = path.join(directory, "b2.log");
    const b2 = Array.from({ length: 50 }, (_, index) => ({ stickId: 1, timeMs: 5000 + index * 1000, velocity: 90 }));
    // 一个 80 ms 后的弹跳：在 B2 中算重复触发，按统一协议同时进入 B3。
    b2.push({ stickId: 1, timeMs: 5080, velocity: 62 });
    await writeFile(b2Path, lines(b2));
    const result = runAudit(["--dir", directory, "--b5-stick", "1", "--json"]);
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.results.b2.repeats, 1);
    assert.equal(report.results.b3.windowHits, 3);
    assert.equal(report.results.b3.extraFalseTriggers, 1);
    assert.equal(report.results.b3.falseTriggers, 4);
    assert.equal(report.results.b3.pass, false);
    assert.equal(report.ok, false);
    const human = runAudit(["--dir", directory, "--b5-stick", "1"]);
    assert.match(human.stdout, /空窗 3 行 \+ B2 重复触发 1 次/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("CLI B4 严格计数：某档只有9行时即使均值递增也 FAIL，且 JSON 标出 countsOk=false", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "airbeat-audit-"));
  try {
    await writeFixture(directory);
    await writeFile(path.join(directory, "b4-light.log"), lines(
      Array.from({ length: 9 }, (_, index) => ({ stickId: 1, timeMs: 1000 + index * 300, velocity: 20 + index * 2 })),
      "闭镲",
    ));
    const result = runAudit(["--dir", directory, "--b2-stick", "1", "--b5-stick", "1", "--json"]);
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.results.b4.counts.light, 9);
    assert.equal(report.results.b4.meansIncreasing, true);
    assert.equal(report.results.b4.countsOk, false);
    assert.equal(report.results.b4.pass, false);
    assert.equal(report.ok, false);
    const human = runAudit(["--dir", directory, "--b2-stick", "1", "--b5-stick", "1"]);
    assert.match(human.stdout, /计数 轻 9\/10/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
