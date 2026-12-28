import { BleMidiParser } from "./core/ble-midi.js";
import {
  BLE_MIDI_SERVICE_UUID,
  DRUMS,
  VELOCITY_KIT_MODE,
} from "./core/drums.js";
import { loadVelocityPrefs } from "./core/device-prefs.js";
import { stickHitColor } from "./core/stick-colors.js";
import { DrumAudioEngine } from "./core/audio-engine.js";
import { HitGate } from "./core/hit-gate.js";
import { HitPipeline } from "./core/hit-pipeline.js";
import { loadConfig } from "./core/config.js";

const byId = (id) => document.getElementById(id);
const els = {
  connectButton: byId("connectButton"),
  statOnline: byId("statOnline"),
  padGrid: byId("padGrid"),
  toast: byId("toast"),
};

const STORAGE = (() => {
  try {
    const storage = window.localStorage;
    storage.getItem("airbeat.probe");
    return storage;
  } catch {
    return null;
  }
})();
const config = loadConfig(STORAGE);

const MAX_AUTO_RECONNECT = 3;
const PAD_HIT_MS = 290;

// 简化版界面不再提供每槌固定音色选择。读取旧偏好时直接迁移为 velocity，
// 这样之前保存为底鼓/军鼓的两只槌都会按本次击打力度路由。
const devicePrefs = loadVelocityPrefs(STORAGE);
let roster = [];
let nextStickNo = 1;
let chooserOpen = false;
let audioErrorShown = false;
let lastAudioWarningAt = -Infinity;
let lastParserWarningAt = -Infinity;
let toastTimer = null;
let padEls = new Map();
const padTimers = new Map();

const audio = new DrumAudioEngine({ maxVoices: 64, volume: config.volume });
const gate = new HitGate(config.debounceMs);
const pipeline = new HitPipeline({ engine: audio, gate, onHit: onAcceptedHit });

function initApp() {
  setupPads();
  bindEvents();
  refreshDeviceCount();
  registerServiceWorker();
}

/* ───────────── instruments ───────────── */

function setupPads() {
  els.padGrid.innerHTML = DRUMS.map((drum) => `
    <li class="pad" data-sound="${drum.id}" style="--pad-color:${drum.color}" aria-label="${drum.name}">
      <span class="pad-glyph" aria-hidden="true">${drum.glyph}</span>
      <span class="pad-name">${drum.name}</span>
    </li>
  `).join("");
  padEls = new Map(
    [...els.padGrid.querySelectorAll(".pad")].map((pad) => [pad.dataset.sound, pad]),
  );
}

/**
 * 只有经过管线确认的敲击才调用这里；没有自动亮起或鼠标触发的路径。
 * 亮起颜色由触发的鼓槌编号决定：1号蓝色、2号红色；同一乐器被再次敲击时，
 * 以最新一次命中的槌号为准并重新计时。
 */
function flashPad(soundId, stickId) {
  const pad = padEls.get(soundId);
  if (!pad) return;
  const previousTimer = padTimers.get(soundId);
  if (previousTimer) clearTimeout(previousTimer);
  pad.classList.remove("is-hit");
  const color = stickHitColor(stickId);
  if (color) pad.style.setProperty("--hit-color", color);
  else pad.style.removeProperty("--hit-color");
  void pad.offsetWidth;
  pad.classList.add("is-hit");
  padTimers.set(soundId, setTimeout(() => {
    pad.classList.remove("is-hit");
    pad.style.removeProperty("--hit-color");
    padTimers.delete(soundId);
  }, PAD_HIT_MS));
}

/* ───────────── audio engine ───────────── */

async function ensureAudio() {
  try {
    await audio.init();
    audioErrorShown = false;
    return true;
  } catch (error) {
    if (!audioErrorShown) {
      audioErrorShown = true;
      toast(`音频启动失败：${readableError(error)}`, { kind: "error", ms: 4200 });
    }
    return false;
  }
}

/* ───────────── hit processing ───────────── */

function clockMs() {
  const origin = Number(performance.timeOrigin);
  const now = Number(performance.now());
  return Number.isFinite(origin) ? Math.round(origin + now) : Date.now();
}

function processPacket(entry, bytes) {
  // 一个通知只取一次到达时间；同一通知里的多条 MIDI 消息共享这把统一主机时钟。
  const receivedAt = clockMs();
  let events;
  try {
    events = entry.parser.feed(bytes);
  } catch (error) {
    entry.parser.reset();
    const now = performance.now();
    if (now - lastParserWarningAt > 4500) {
      lastParserWarningAt = now;
      toast(`蓝牙数据解析失败：${readableError(error)}`, { kind: "error", ms: 3600 });
    }
    return;
  }
  for (const event of events) {
    const result = pipeline.handle(event, entry.key, receivedAt);
    if (result.accepted) continue;
    if (result.reason === "audio-not-ready" || result.reason === "audio-error") {
      warnAudioUnavailable(result.reason, result.error);
    }
  }
}

function warnAudioUnavailable(reason, error) {
  const now = performance.now();
  if (now - lastAudioWarningAt < 3800) return;
  lastAudioWarningAt = now;
  if (reason === "audio-error" && error) {
    toast(`音频出错，这一击没有发声：${readableError(error)}`, { kind: "error", ms: 4000 });
  } else {
    toast("音频尚未就绪，这一击没有发声。", { kind: "warning", ms: 3200 });
  }
}

function onAcceptedHit(hit) {
  flashPad(hit.soundId, hit.stickId);
}

/* ───────────── device count & preferences ───────────── */

function refreshDeviceCount() {
  const online = roster.filter((entry) => !entry.removed && entry.state === "connected").length;
  els.statOnline.textContent = String(online);
}

/* ───────────── BLE connection management ───────────── */

function createRealEntry(device, number) {
  return {
    key: device.id,
    number,
    name: device.name?.trim() || "BLE 设备",
    simulated: false,
    device,
    characteristic: null,
    notificationHandler: null,
    gattHandler: null,
    parser: new BleMidiParser(),
    soundPref: devicePrefs[device.id] ?? VELOCITY_KIT_MODE,
    state: "connecting",
    error: "",
    everConnected: false,
    reconnectAttempts: 0,
    reconnectTimer: null,
    connectingPromise: null,
    intentionalDisconnect: false,
    removed: false,
  };
}

async function handleConnectClick() {
  if (!navigator.bluetooth) {
    const insecure = !window.isSecureContext;
    toast(
      insecure
        ? "蓝牙连接需要 HTTPS 或 localhost。"
        : "当前浏览器没有 Web Bluetooth，请使用桌面 Chrome 或 Edge。",
      { kind: "warning", ms: 4200 },
    );
    return;
  }
  if (chooserOpen) return;
  // 不 await：保留请求蓝牙选择器的用户激活；音频由同一次点击启动。
  void ensureAudio();
  chooserOpen = true;
  els.connectButton.setAttribute("aria-busy", "true");
  try {
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      // 只把服务 UUID 放进 optionalServices；特征通过服务访问。
      optionalServices: [...new Set([config.serviceUuid, BLE_MIDI_SERVICE_UUID])],
    });
    const existing = roster.find((entry) => !entry.simulated && entry.key === device.id);
    if (existing) {
      if (existing.state === "connected" || existing.state === "connecting" || existing.state === "reconnecting") {
        return;
      }
      retryEntry(existing);
      return;
    }
    const number = nextStickNo;
    nextStickNo += 1;
    const entry = createRealEntry(device, number);
    roster.push(entry);
    pipeline.registerDevice(entry.key, { number, soundPref: entry.soundPref, simulated: false });
    entry.gattHandler = () => handleGattDisconnected(entry);
    device.addEventListener("gattserverdisconnected", entry.gattHandler);
    refreshDeviceCount();
    await attemptConnection(entry, "initial");
  } catch (error) {
    if (error?.name !== "NotFoundError") {
      toast(`蓝牙连接失败：${humanizeBleError(error)}`, { kind: "error", ms: 4400 });
    }
  } finally {
    chooserOpen = false;
    els.connectButton.removeAttribute("aria-busy");
  }
}

async function attemptConnection(entry, mode = "retry") {
  if (!entry || entry.removed || !entry.device) return;
  if (entry.connectingPromise) return entry.connectingPromise;
  if (entry.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
  entry.state = entry.everConnected ? "reconnecting" : "connecting";
  entry.error = "";
  refreshDeviceCount();

  entry.connectingPromise = (async () => {
    try {
      await openGatt(entry);
      entry.everConnected = true;
      entry.state = "connected";
      entry.error = "";
      entry.reconnectAttempts = 0;
      entry.parser.reset();
      pipeline.resetGate(entry.key);
      refreshDeviceCount();
    } catch (error) {
      entry.error = humanizeBleError(error);
      if (mode === "auto" && entry.reconnectAttempts < MAX_AUTO_RECONNECT) {
        entry.state = "disconnected";
        refreshDeviceCount();
        scheduleAutoReconnect(entry);
      } else {
        entry.state = "error";
        refreshDeviceCount();
        toast(`蓝牙连接失败：${entry.error}`, { kind: "error", ms: 4000 });
      }
    } finally {
      entry.connectingPromise = null;
    }
  })();
  return entry.connectingPromise;
}

async function openGatt(entry) {
  const device = entry.device;
  if (!device?.gatt) throw new Error("设备对象已不可用，请重新连接。");
  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(config.serviceUuid);
  const characteristic = await service.getCharacteristic(config.charUuid);
  const handler = (event) => {
    const value = event.target?.value;
    if (!value) return;
    processPacket(entry, new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  };
  entry.characteristic = characteristic;
  entry.notificationHandler = handler;
  characteristic.addEventListener("characteristicvaluechanged", handler);
  try {
    await characteristic.startNotifications();
  } catch (error) {
    characteristic.removeEventListener("characteristicvaluechanged", handler);
    entry.characteristic = null;
    entry.notificationHandler = null;
    throw error;
  }
}

function scheduleAutoReconnect(entry) {
  if (entry.removed || !roster.includes(entry)) return;
  if (entry.reconnectTimer) return;
  if (entry.reconnectAttempts >= MAX_AUTO_RECONNECT) {
    entry.state = "error";
    entry.error = entry.error || "自动重连失败。";
    refreshDeviceCount();
    toast("蓝牙自动重连失败。", { kind: "error", ms: 3600 });
    return;
  }
  entry.reconnectAttempts += 1;
  const delay = 600 * 2 ** Math.min(entry.reconnectAttempts - 1, 2);
  entry.reconnectTimer = setTimeout(() => {
    entry.reconnectTimer = null;
    if (entry.removed || !roster.includes(entry) || entry.state !== "disconnected") return;
    void attemptConnection(entry, "auto");
  }, delay);
  refreshDeviceCount();
}

function handleGattDisconnected(entry) {
  if (entry.removed || entry.intentionalDisconnect || entry.state !== "connected") return;
  if (entry.characteristic && entry.notificationHandler) {
    entry.characteristic.removeEventListener("characteristicvaluechanged", entry.notificationHandler);
  }
  entry.characteristic = null;
  entry.notificationHandler = null;
  entry.parser.reset();
  pipeline.resetGate(entry.key);
  entry.reconnectAttempts = 0;
  entry.state = "disconnected";
  entry.error = "";
  refreshDeviceCount();
  scheduleAutoReconnect(entry);
  toast("蓝牙连接已断开，正在重连。", { kind: "warning", ms: 3000 });
}

function retryEntry(entry) {
  if (!entry || entry.removed || entry.simulated) return;
  if (entry.connectingPromise) return;
  if (entry.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
  entry.reconnectAttempts = 0;
  void attemptConnection(entry, "retry");
}

function humanizeBleError(error) {
  switch (error?.name) {
    case "NotFoundError":
      return "未找到 BLE-MIDI 服务，请确认设备固件。";
    case "NetworkError":
      return "设备不在范围内，或 GATT 服务不可用。";
    case "SecurityError":
      return "蓝牙访问未获浏览器允许。";
    case "NotSupportedError":
      return "设备未提供所需的 BLE 服务或通知特征。";
    case "InvalidStateError":
      return "蓝牙适配器不可用。";
    default: {
      const detail = error?.message ? `（${error.message}）` : "";
      return `连接失败${detail}。`;
    }
  }
}

function readableError(error) {
  if (!error) return "未知错误";
  return error.message || error.name || String(error);
}

/* ───────────── transient error feedback ───────────── */

function toast(message, { kind = "info", ms = 2600 } = {}) {
  if (toastTimer) clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.dataset.kind = kind;
  els.toast.hidden = false;
  // 同一元素连续显示消息时重新触发入场动画。
  els.toast.style.animation = "none";
  void els.toast.offsetWidth;
  els.toast.style.animation = "";
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
    toastTimer = null;
  }, ms);
}

/* ───────────── wiring ───────────── */

function bindEvents() {
  els.connectButton.addEventListener("click", () => { void handleConnectClick(); });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  const register = () => navigator.serviceWorker.register("./sw.js").catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

initApp();
