import test from "node:test";
import assert from "node:assert/strict";
import {
  BleMidiParser,
  encodeBleMidiNoteOff,
  encodeBleMidiNoteOn,
} from "../src/core/ble-midi.js";

test("任务书 / 课件示例：80 80 90 48 63 解析为 C4 note-on，力度 99", () => {
  const parser = new BleMidiParser();
  assert.deepEqual(parser.feed([0x80, 0x80, 0x90, 0x48, 0x63]), [
    { channel: 1, timestampTicks: 0, type: "noteon", note: 72, velocity: 99 },
  ]);
});

test("GM 打击乐通道 10：0x99 状态字节、底鼓 36、力度保留原值", () => {
  const parser = new BleMidiParser();
  const events = parser.feed([0x80, 0x80, 0x99, 0x24, 0x70]);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "noteon");
  assert.equal(events[0].channel, 10);
  assert.equal(events[0].note, 36);
  assert.equal(events[0].velocity, 112);
});

test("编码器：无时间戳头为 0x80 0x80，13 位时间戳可按位还原", () => {
  assert.deepEqual([...encodeBleMidiNoteOn(36, 112, 10)], [0x80, 0x80, 0x99, 0x24, 0x70]);
  const timed = encodeBleMidiNoteOn(38, 80, 10, 0x1fff);
  assert.equal(timed[0], 0xbf);
  assert.equal(timed[1], 0xff);
  const parser = new BleMidiParser();
  const [event] = parser.feed(timed);
  assert.equal(event.timestampTicks, 0x1fff);
  assert.equal(event.note, 38);
  assert.equal(event.velocity, 80);
});

test("一次通知可带多条 MIDI 消息，每条都有自己的时间戳头", () => {
  const parser = new BleMidiParser();
  const events = parser.feed([
    0x80, 0x80, 0x99, 0x24, 0x68,
    0x81, 0x80, 0x99, 0x26, 0x5a,
    0x82, 0x80, 0x99, 0x2a, 0x48,
  ]);
  assert.deepEqual(events.map((event) => [event.type, event.channel, event.note, event.velocity, event.timestampTicks]), [
    ["noteon", 10, 36, 104, 0],
    ["noteon", 10, 38, 90, 128],
    ["noteon", 10, 42, 72, 256],
  ]);
});

test("分包到达：逐字节喂入，不提前发事件，凑齐后只发一次", () => {
  const parser = new BleMidiParser();
  const packet = encodeBleMidiNoteOn(49, 120, 10);
  const received = [];
  for (let index = 0; index < packet.length; index += 1) {
    const events = parser.feed(packet.subarray(index, index + 1));
    if (index < packet.length - 1) assert.equal(events.length, 0);
    received.push(...events);
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].note, 49);
  assert.equal(received[0].velocity, 120);
});

test("running status：下一条消息省略状态字节时沿用该通道上一个状态", () => {
  const parser = new BleMidiParser();
  parser.feed([0x80, 0x80, 0x90, 0x48, 0x63]);
  const [second] = parser.feed([0x80, 0x80, 0x3c, 0x40]);
  assert.equal(second.type, "noteon");
  assert.equal(second.channel, 1);
  assert.equal(second.note, 60);
  assert.equal(second.velocity, 64);
});

test("力度 0 的 note-on 是 note-off；显式 note-off 也正确", () => {
  const parser = new BleMidiParser();
  const [softOff] = parser.feed([0x80, 0x80, 0x99, 0x24, 0x00]);
  assert.equal(softOff.type, "noteoff");
  assert.equal(softOff.velocity, 0);
  const [explicitOff] = parser.feed(encodeBleMidiNoteOff(36, 0, 10));
  assert.equal(explicitOff.type, "noteoff");
  assert.equal(explicitOff.channel, 10);
  assert.equal(explicitOff.note, 36);
});

test("一个数据字节的通道消息（program change）与 CC 正确消费，避免错位", () => {
  const parser = new BleMidiParser();
  const events = parser.feed([
    0x80, 0x80, 0xc9, 0x05,
    0x80, 0x80, 0xb9, 0x07, 0x64,
    0x80, 0x80, 0x99, 0x24, 0x70,
  ]);
  assert.equal(events.length, 3);
  assert.equal(events[0].type, "programchange");
  assert.equal(events[0].channel, 10);
  assert.equal(events[0].program, 5);
  assert.equal(events[1].type, "controlchange");
  assert.equal(events[1].controller, 7);
  assert.equal(events[1].value, 100);
  assert.equal(events[2].note, 36);
});

test("畸形前置字节被重新同步；reset 会清掉半包状态", () => {
  const parser = new BleMidiParser();
  const [event] = parser.feed([0x00, 0x7f, 0x80, 0x80, 0x99, 0x24, 0x64]);
  assert.equal(event.note, 36);
  assert.equal(event.velocity, 100);

  parser.feed([0x80, 0x80, 0x99]);
  parser.reset();
  assert.deepEqual(parser.feed([0x80, 0x80, 0x99, 0x26, 0x50]), [
    { channel: 10, timestampTicks: 0, type: "noteon", note: 38, velocity: 80 },
  ]);
});

test("编码器拒绝越界参数；解析器拒绝非整数字节", () => {
  assert.throws(() => encodeBleMidiNoteOn(128, 100), RangeError);
  assert.throws(() => encodeBleMidiNoteOn(36, 0), RangeError);
  assert.throws(() => encodeBleMidiNoteOn(36, 100, 17), RangeError);
  assert.throws(() => encodeBleMidiNoteOn(36, 100, 10, 8192), RangeError);
  const parser = new BleMidiParser();
  assert.throws(() => parser.feed([256]), TypeError);
  assert.throws(() => parser.feed("not bytes"), TypeError);
  assert.deepEqual(parser.feed([]), []);
});
