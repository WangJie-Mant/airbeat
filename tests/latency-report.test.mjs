import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeLatencyReport,
  makeLatencyTemplate,
  parseLatencyArguments,
} from "../scripts/latency-report.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "latency-report.mjs");
const validInput = (deltas = Array(10).fill(12)) => ({
  fps: 240,
  method: "240 fps 手机慢动作，逐帧标注",
  trials: deltas.map((deltaFrames, index) => ({
    trial: index + 1, actionFrame: 100 + index, soundFrame: 100 + index + deltaFrames,
  })),
});

function runCli(args) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8", env });
}

test("B7 报告：240 fps 下10次各12帧=50 ms，全部≤60 ms则 PASS 并给中位数/均值/最大值", () => {
  const report = computeLatencyReport(validInput());
  assert.equal(report.metric, "B7");
  assert.equal(report.kind, "external-action-to-sound-latency");
  assert.equal(report.summary.count, 10);
  assert.equal(report.summary.medianMs, 50);
  assert.equal(report.summary.meanMs, 50);
  assert.equal(report.summary.minMs, 50);
  assert.equal(report.summary.maxMs, 50);
  assert.equal(report.withinLimitCount, 10);
  assert.equal(report.pass, true);
  assert.ok(report.trials.every((trial) => trial.deltaFrames === 12 && trial.pass));
});

test("B7 边界：60 ms 恰通过，超过60 ms 任一次即 FAIL；中位数达标也不能掩盖超限", () => {
  const boundary = computeLatencyReport(validInput(Array(10).fill(15)), { fps: 250 });
  assert.equal(boundary.summary.maxMs, 60);
  assert.equal(boundary.pass, true);
  const over = computeLatencyReport(validInput([12, 12, 12, 12, 12, 12, 12, 12, 12, 15]));
  assert.equal(over.summary.medianMs, 50);
  assert.equal(over.summary.maxMs, 62.5);
  assert.equal(over.withinLimitCount, 9);
  assert.equal(over.pass, false);
  assert.equal(over.trials[9].pass, false);
});

test("B7 次数与帧号校验：不足10次为未完成；多于10次允许；负帧/声先于动作/非整数抛错", () => {
  const nine = computeLatencyReport(validInput(Array(9).fill(12)));
  assert.equal(nine.pass, false);
  assert.equal(nine.sufficientTrials, false);
  assert.equal(nine.complete, false);
  const eleven = computeLatencyReport(validInput(Array(11).fill(12)));
  assert.equal(eleven.pass, true);
  assert.equal(eleven.summary.count, 11);
  const empty = computeLatencyReport(makeLatencyTemplate());
  assert.equal(empty.pass, false);
  assert.equal(empty.sufficientTrials, false);
  const broken = validInput();
  broken.trials[0].actionFrame = -1;
  assert.throws(() => computeLatencyReport(broken), RangeError);
  const reversed = validInput();
  reversed.trials[0].soundFrame = reversed.trials[0].actionFrame - 1;
  assert.throws(() => computeLatencyReport(reversed), RangeError);
  const fractional = validInput();
  fractional.trials[0].soundFrame += 0.5;
  assert.equal(computeLatencyReport(fractional).sufficientTrials, false);
  assert.throws(() => computeLatencyReport({ fps: 0, trials: [] }), RangeError);
  assert.throws(() => computeLatencyReport({}), TypeError);
});

test("B7 CLI：模板首次创建成功且不覆盖已有文件；参数解析与错误退出码", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "airbeat-latency-"));
  try {
    const templatePath = path.join(directory, "latency-trials.json");
    const created = runCli(["--write-template", templatePath]);
    assert.equal(created.status, 0, created.stderr);
    const template = JSON.parse(await readFile(templatePath, "utf8"));
    assert.equal(template.fps, 240);
    assert.equal(template.trials.length, 10);
    assert.ok(template.trials.every((trial) => trial.actionFrame === null && trial.soundFrame === null));
    const again = runCli(["--write-template", templatePath]);
    assert.equal(again.status, 2);
    assert.match(again.stderr, /模板写入失败/);
    const empty = runCli(["--input", templatePath, "--json"]);
    assert.equal(empty.status, 2);
    assert.equal(JSON.parse(empty.stdout).pass, false);
    assert.equal(parseLatencyArguments(["--input=x.json", "--fps", "240", "--json"]).input, "x.json");
    assert.throws(() => parseLatencyArguments(["--fps", "fast"]), Error);
    assert.throws(() => parseLatencyArguments(["--unknown"]), Error);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("B7 CLI：真实填写的10次50 ms证据退出0并输出公式；一次62.5 ms退出1；不输出伪造测量", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "airbeat-latency-"));
  try {
    const passPath = path.join(directory, "pass.json");
    await writeFile(passPath, JSON.stringify(validInput()));
    const pass = runCli(["--input", passPath]);
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /#01\s+actionFrame=100\s+soundFrame=112\s+Δ帧=12\s+50\.00 ms\s+PASS/);
    assert.match(pass.stdout, /中位数 50\.00 ms｜均值 50\.00 ms｜最大 50\.00 ms｜达标 10\/10/);
    assert.match(pass.stdout, /结论：PASS/);
    const overPath = path.join(directory, "over.json");
    await writeFile(overPath, JSON.stringify(validInput([12, 12, 12, 12, 12, 12, 12, 12, 12, 15])));
    const over = runCli(["--input", overPath, "--json"]);
    assert.equal(over.status, 1);
    const report = JSON.parse(over.stdout);
    assert.equal(report.summary.medianMs, 50);
    assert.equal(report.summary.maxMs, 62.5);
    assert.equal(report.pass, false);
    const help = runCli(["--help"]);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /动作→出声延迟/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
