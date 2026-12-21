/**
 * BLE-MIDI 数据包解析器（标准 GATT 特征载荷）。
 *
 * 每个 MIDI 消息前有两个时间戳头字节：
 *   头 1：1 0 x x x x x x；头 2：1 x x x x x x x
 *   13 位时间戳 = ((头1 & 0x3F) << 7) | (头2 & 0x7F)，单位 1/8192 s。
 * 无时间戳时发送 0x80 0x80；随后是状态字节、参数字节。
 * 同一通知可以含多条消息，也可能在通知边界拆包；本解析器用逐设备状态缓冲处理。
 */

const MAX_BUFFER = 8192;

export class BleMidiParser {
  constructor() {
    this.buffer = [];
    this.runningStatus = null;
    this.output = [];
  }

  reset() {
    this.buffer = [];
    this.runningStatus = null;
    this.output = [];
  }

  /**
   * @param {ArrayLike<number>} bytes 一次 GATT 通知的原始字节
   * @returns {Array<object>} 本次输入后已完整解码的 MIDI 事件
   */
  feed(bytes) {
    if (!bytes || typeof bytes.length !== "number") {
      throw new TypeError("BLE-MIDI feed() 需要字节数组");
    }
    for (let i = 0; i < bytes.length; i += 1) {
      const value = Number(bytes[i]);
      if (!Number.isInteger(value) || value < 0 || value > 255) {
        throw new TypeError("BLE-MIDI 字节必须是 0–255 的整数");
      }
      this.buffer.push(value);
    }
    this.#drain();
    const events = this.output;
    this.output = [];
    return events;
  }

  #emit(event) {
    this.output.push(event);
  }

  #drain() {
    const buf = this.buffer;
    while (buf.length > 0) {
      if (buf.length > MAX_BUFFER) {
        // 长时间未闭合的畸形载荷：只保留尾部重新同步，避免无限增长。
        buf.splice(0, buf.length - 8);
        this.runningStatus = null;
      }
      if ((buf[0] & 0xc0) !== 0x80) {
        buf.shift();
        this.runningStatus = null;
        continue;
      }
      if (buf.length < 2) return;
      if ((buf[1] & 0x80) === 0) {
        buf.shift();
        this.runningStatus = null;
        continue;
      }
      if (buf.length < 3) return;

      const h1 = buf[0];
      const h2 = buf[1];
      const timestampTicks = ((h1 & 0x3f) << 7) | (h2 & 0x7f);
      const candidate = buf[2];
      let status;
      let dataStart;

      if (candidate >= 0x80) {
        status = candidate;
        dataStart = 3;
      } else if (this.runningStatus !== null) {
        status = this.runningStatus;
        dataStart = 2;
      } else {
        // 有头无状态也没有可继承的 running status：丢弃一个字节后重新寻找边界。
        buf.shift();
        continue;
      }

      if (status === 0xf0) {
        const end = buf.indexOf(0xf7, dataStart);
        if (end < 0) return;
        const data = buf.slice(dataStart + 1, end);
        buf.splice(0, end + 1);
        this.runningStatus = null;
        this.#emit({ type: "sysex", data, timestampTicks });
        continue;
      }

      if (status >= 0xf0) {
        let need;
        if (status >= 0xf8) need = 0;
        else if (status === 0xf1 || status === 0xf3) need = 1;
        else if (status === 0xf2) need = 2;
        else if (status === 0xf6 || status === 0xf7) need = 0;
        else {
          buf.shift();
          continue;
        }
        if (buf.length < dataStart + need) return;
        const data = buf.slice(dataStart, dataStart + need);
        if (data.some((byte) => byte & 0x80)) {
          buf.shift();
          this.runningStatus = null;
          continue;
        }
        buf.splice(0, dataStart + need);
        // System Real-Time 不改变 running status；System Common 会清除。
        if (status < 0xf8) this.runningStatus = null;
        this.#emit({
          type: status >= 0xf8 ? "realtime" : "system",
          code: status,
          data,
          timestampTicks,
        });
        continue;
      }

      const high = status & 0xf0;
      let need;
      if (high === 0xc0 || high === 0xd0) need = 1;
      else if (high >= 0x80 && high <= 0xe0) need = 2;
      else {
        buf.shift();
        this.runningStatus = null;
        continue;
      }
      if (buf.length < dataStart + need) return;
      const data = buf.slice(dataStart, dataStart + need);
      if (data.some((byte) => byte & 0x80)) {
        // 高位置 1 的数据字节说明帧边界损坏。丢掉头字节，等待重新同步。
        buf.shift();
        this.runningStatus = null;
        continue;
      }
      buf.splice(0, dataStart + need);
      this.runningStatus = status;
      const channel = (status & 0x0f) + 1;
      const base = { channel, timestampTicks };

      if (high === 0x80) {
        this.#emit({ ...base, type: "noteoff", note: data[0], velocity: data[1] });
      } else if (high === 0x90) {
        if (data[1] === 0) {
          this.#emit({ ...base, type: "noteoff", note: data[0], velocity: 0 });
        } else {
          this.#emit({ ...base, type: "noteon", note: data[0], velocity: data[1] });
        }
      } else if (high === 0xa0) {
        this.#emit({ ...base, type: "polyAftertouch", note: data[0], pressure: data[1] });
      } else if (high === 0xb0) {
        this.#emit({ ...base, type: "controlchange", controller: data[0], value: data[1] });
      } else if (high === 0xc0) {
        this.#emit({ ...base, type: "programchange", program: data[0] });
      } else if (high === 0xd0) {
        this.#emit({ ...base, type: "channelpressure", pressure: data[0] });
      } else if (high === 0xe0) {
        this.#emit({ ...base, type: "pitchbend", value: data[0] | (data[1] << 7) });
      }
    }
  }
}

/**
 * 与任务书示例一致的编码器：无时间戳时头两字节为 0x80 0x80。
 * 例如 encodeBleMidiNoteOn(36, 112, 10) → 80 80 99 24 70。
 */
export function encodeBleMidiNoteOn(note, velocity = 100, channel = 10, timestampTicks = 0) {
  if (!Number.isInteger(note) || note < 0 || note > 127) throw new RangeError("note 须为 0–127");
  if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127) throw new RangeError("velocity 须为 1–127");
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new RangeError("channel 须为 1–16");
  if (!Number.isInteger(timestampTicks) || timestampTicks < 0 || timestampTicks > 0x1fff) {
    throw new RangeError("timestampTicks 须为 0–8191");
  }
  const h1 = 0x80 | ((timestampTicks >> 7) & 0x3f);
  const h2 = 0x80 | (timestampTicks & 0x7f);
  const status = 0x90 | ((channel - 1) & 0x0f);
  return Uint8Array.of(h1, h2, status, note, velocity);
}

export function encodeBleMidiNoteOff(note, velocity = 0, channel = 10, timestampTicks = 0) {
  if (!Number.isInteger(note) || note < 0 || note > 127) throw new RangeError("note 须为 0–127");
  if (!Number.isInteger(velocity) || velocity < 0 || velocity > 127) throw new RangeError("velocity 须为 0–127");
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new RangeError("channel 须为 1–16");
  if (!Number.isInteger(timestampTicks) || timestampTicks < 0 || timestampTicks > 0x1fff) {
    throw new RangeError("timestampTicks 须为 0–8191");
  }
  const h1 = 0x80 | ((timestampTicks >> 7) & 0x3f);
  const h2 = 0x80 | (timestampTicks & 0x7f);
  return Uint8Array.of(h1, h2, 0x80 | ((channel - 1) & 0x0f), note, velocity);
}
