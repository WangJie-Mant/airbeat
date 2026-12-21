import { BleMidiParser, encodeBleMidiNoteOn } from "./core/ble-midi.js";
import {
  BLE_MIDI_CHAR_UUID,
  BLE_MIDI_SERVICE_UUID,
  DRUMS,
  DRUM_BY_ID,
  velocityTier,
} from "./core/drums.js";
import { DrumAudioEngine } from "./core/audio-engine.js";
import { HitGate } from "./core/hit-gate.js";
import { HitPipeline } from "./core/hit-pipeline.js";
import { formatHitLine } from "./core/hit-log.js";
import { loadConfig, saveConfig, validateConfig } from "./core/config.js";

const byId = (id) => document.getElementById(id);
const els = {
  audioChip: byId("audioChip"),
  audioChipText: byId("audioChipText"),
  acceptToggle: byId("acceptToggle"),
  fullscreenBtn: byId("fullscreenBtn"),
  settingsBtn: byId("settingsBtn"),
  liveSub: byId("liveSub"),
  statOnline: byId("statOnline"),
  statVoices: byId("statVoices"),
  statVoiceMax: byId("statVoiceMax"),
  statLatency: byId("statLatency"),
  scope: byId("scope"),
  scopeNote: byId("scopeNote"),
  padGrid: byId("padGrid"),
  rosterBadge: byId("rosterBadge"),
  deviceList: byId("deviceList"),
  acceptDock: byId("acceptDock"),
  acceptCount: byId("acceptCount"),
  acceptTag: byId("acceptTag"),
  acceptSimNote: byId("acceptSimNote"),
  copyLogBtn: byId("copyLogBtn"),
  downloadLogBtn: byId("downloadLogBtn"),
  clearLogBtn: byId("clearLogBtn"),
  closeAcceptBtn: byId("closeAcceptBtn"),
  acceptScroll: byId("acceptScroll"),
  acceptEmpty: byId("acceptEmpty"),
  acceptLines: byId("acceptLines"),
  settingsDialog: byId("settingsDialog"),
  settingsForm: byId("settingsForm"),
  settingsClose: byId("settingsClose"),
  settingsError: byId("settingsError"),
  settingsCancel: byId("settingsCancel"),
  cfgService: byId("cfgService"),
  cfgChar: byId("cfgChar"),
  cfgDebounce: byId("cfgDebounce"),
  cfgVolume: byId("cfgVolume"),
  cfgVolumeOutput: byId("cfgVolumeOutput"),
  resetUuidsBtn: byId("resetUuidsBtn"),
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
let config = loadConfig(STORAGE);

const PREF_STORAGE_KEY = "airbeat.stickPrefs.v1";
const MAX_AUTO_RECONNECT = 3;
const SIM_INTERVAL_MS = 125;
const PAD_HIT_MS = 290;
const STATE_LABELS = Object.freeze({
  connected: "已连接",
  connecting: "连接中",
  reconnecting: "重连中",
  disconnected: "已断开",
  error: "连接失败",
});

/** 16 步 × 125 ms = 双槌各 250 ms 一击（单槌正好 4 击/秒，总交替 8 击/秒）。 */
const DEMO_STEPS = Object.freeze([
  { hand: 0, note: 36, velocity: 104 },
  { hand: 1, note: 38, velocity: 96 },
  { hand: 0, note: 42, velocity: 82 },
  { hand: 1, note: 42, velocity: 72 },
  { hand: 0, note: 36, velocity: 112 },
  { hand: 1, note: 50, velocity: 98 },
  { hand: 0, note: 38, velocity: 90 },
  { hand: 1, note: 46, velocity: 100 },
  { hand: 0, note: 36, velocity: 92 },
  { hand: 1, note: 36, velocity: 86 },
  { hand: 0, note: 48, velocity: 106 },
  { hand: 1, note: 40, velocity: 104 },
  { hand: 0, note: 49, velocity: 115 },
  { hand: 1, note: 42, velocity: 78 },
  { hand: 0, note: 45, velocity: 108 },
  { hand: 1, note: 38, velocity: 110 },
]);

let devicePrefs = loadDevicePrefs();
let roster = [];
let nextStickNo = 1;
let chooserOpen = false;
let audioFailed = false;
let audioErrorShown = false;
let lastAudioWarningAt = -Infinity;
let lastParserWarningAt = -Infinity;
let toastTimer = null;
let padEls = new Map();
const padTimers = new Map();

const sim = {
  running: false,
  busy: false,
  timer: null,
  nextAt: 0,
  index: 0,
  generation: 0,
  entries: [],
};

const accept = {
  mode: false,
  tag: "",
  lines: [],
  hasSim: false,
};

const audio = new DrumAudioEngine({
  maxVoices: 64,
  volume: config.volume,
  voicesChanged: onVoicesChanged,
  stateChanged: onAudioStateChanged,
});
const gate = new HitGate(config.debounceMs);
const pipeline = new HitPipeline({ engine: audio, gate, onHit: onAcceptedHit });

function initApp() {
  setupPads();
  setupScope();
  bindEvents();
  renderRoster();
  refreshAudioUI();
  registerServiceWorker();
}

/* ───────────── sounds & visuals ───────────── */

function setupPads() {
  els.padGrid.innerHTML = DRUMS.map((drum, index) => `
    <button class="pad" type="button" data-sound="${drum.id}" style="--pad-color:${drum.color}"
      aria-label="${drum.name}，${drum.en}，General MIDI 音符 ${drum.note}，点击试听，键盘快捷键 ${drum.key}">
      <span class="pad-top">
        <span class="pad-index">${String(index + 1).padStart(2, "0")}</span>
        <span class="pad-key" aria-hidden="true">${drum.key}</span>
      </span>
      <span class="pad-glyph" aria-hidden="true">${drum.glyph}</span>
      <span class="pad-copy">
        <span class="pad-name">${drum.name}</span>
        <span class="pad-en">${drum.en}<i>·</i>GM ${drum.note}</span>
      </span>
      <span class="pad-pop" aria-hidden="true"></span>
    </button>
  `).join("");
  padEls = new Map(
    [...els.padGrid.querySelectorAll(".pad")].map((pad) => [pad.dataset.sound, pad]),
  );
}

function flashPad(soundId, velocity) {
  const pad = padEls.get(soundId);
  if (!pad) return;
  const previous = padTimers.get(soundId);
  if (previous) clearTimeout(previous);
  pad.classList.remove("is-hit");
  void pad.offsetWidth;
  const pop = pad.querySelector(".pad-pop");
  if (pop) pop.textContent = String(Math.round(velocity));
  pad.classList.add("is-hit");
  padTimers.set(soundId, setTimeout(() => {
    pad.classList.remove("is-hit");
    padTimers.delete(soundId);
  }, PAD_HIT_MS));
}

async function previewSound(soundId, velocity = 110) {
  if (!(await ensureAudio())) return;
  try {
    audio.play(soundId, { velocity });
    flashPad(soundId, velocity);
  } catch (error) {
    toast(`这次试听没有发出声音：${readableError(error)}`, { kind: "error", ms: 4200 });
  }
}

/* ───────────── audio engine ───────────── */

async function ensureAudio() {
  try {
    await audio.init();
    audioFailed = false;
    audioErrorShown = false;
    refreshAudioUI();
    return true;
  } catch (error) {
    audioFailed = true;
    refreshAudioUI();
    if (!audioErrorShown) {
      audioErrorShown = true;
      toast(`音频引擎未能启动：${readableError(error)}`, { kind: "error", ms: 5200 });
    }
    return false;
  }
}

function onAudioStateChanged() {
  refreshAudioUI();
}

function onVoicesChanged(count, maximum) {
  els.statVoices.textContent = pad2(count);
  els.statVoiceMax.textContent = `/ ${maximum} VOICES`;
}

function refreshAudioUI() {
  const telemetry = audio.getTelemetry();
  let state = "idle";
  if (audioFailed) state = "error";
  else if (telemetry.sampleRate && telemetry.state === "running") state = "ready";
  else if (telemetry.sampleRate && telemetry.state === "suspended") state = "suspended";
  else if (telemetry.sampleRate && telemetry.state !== "idle") state = "error";

  let label = "音频待机";
  let scopeText = "等待音频唤醒";
  let title = "点击启用或查看音频输出";
  const latency = Number.isFinite(telemetry.bufferLatencyMs) ? telemetry.bufferLatencyMs : 0;
  if (state === "ready") {
    label = `音频在线 · ${latency.toFixed(1)} ms`;
    scopeText = "即时混音输出";
    title = `Web Audio 估算缓冲 ${latency.toFixed(1)} ms（base ${telemetry.baseLatencyMs.toFixed(1)} + output ${telemetry.outputLatencyMs.toFixed(1)}）`;
  } else if (state === "suspended") {
    label = "音频挂起";
    scopeText = "点击任意处恢复";
    title = "音频上下文被浏览器暂停，点击任意处恢复";
  } else if (state === "error") {
    label = "音频不可用";
    scopeText = "音频不可用";
    title = "音频尚未启动；点击重试";
  }

  els.audioChip.dataset.state = state;
  els.audioChipText.textContent = label;
  els.audioChip.title = title;
  els.audioChip.setAttribute("aria-label", title);
  els.statLatency.textContent = telemetry.sampleRate && (state === "ready" || state === "suspended")
    ? latency.toFixed(1)
    : "--";
  els.scopeNote.textContent = scopeText;
  els.statVoices.textContent = pad2(telemetry.activeVoices);
  els.statVoiceMax.textContent = `/ ${telemetry.maxVoices} VOICES`;
}

function setupScope() {
  const canvas = els.scope;
  const context2d = canvas.getContext("2d");
  if (!context2d) return;
  const waveform = new Uint8Array(512);
  let width = 0;
  let height = 0;
  let pixelRatio = 1;

  function ensureSize() {
    const nextWidth = Math.max(1, Math.round(canvas.clientWidth));
    const nextHeight = Math.max(1, Math.round(canvas.clientHeight));
    const nextRatio = Math.min(2, window.devicePixelRatio || 1);
    if (nextWidth !== width || nextHeight !== height || nextRatio !== pixelRatio) {
      width = nextWidth;
      height = nextHeight;
      pixelRatio = nextRatio;
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      context2d.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    }
  }

  function frame(now) {
    ensureSize();
    context2d.clearRect(0, 0, width, height);
    context2d.lineCap = "round";
    context2d.lineJoin = "round";

    // 低对比度基线，不冒充音频波形。
    context2d.save();
    context2d.strokeStyle = "rgba(146, 153, 126, 0.19)";
    context2d.lineWidth = 1;
    context2d.setLineDash([2, 7]);
    context2d.beginPath();
    context2d.moveTo(0, height / 2);
    context2d.lineTo(width, height / 2);
    context2d.stroke();
    context2d.restore();

    const telemetry = audio.getTelemetry();
    let data = null;
    if (audio.isReady() && telemetry.state === "running") data = audio.getWaveform(waveform);

    if (data) {
      context2d.save();
      context2d.beginPath();
      for (let i = 0; i < data.length; i += 1) {
        const x = (i / (data.length - 1)) * width;
        const y = height / 2 - ((data[i] - 128) / 128) * (height * 0.43);
        if (i === 0) context2d.moveTo(x, y);
        else context2d.lineTo(x, y);
      }
      context2d.strokeStyle = "#d9ff57";
      context2d.lineWidth = 1.35;
      context2d.shadowColor = "rgba(217, 255, 87, 0.55)";
      context2d.shadowBlur = 9;
      context2d.stroke();
      context2d.restore();
    } else {
      context2d.save();
      context2d.beginPath();
      const points = 90;
      for (let i = 0; i < points; i += 1) {
        const t = i / (points - 1);
        const envelope = Math.sin(t * Math.PI);
        const x = t * width;
        const y = height / 2
          + Math.sin(t * 19 + now * 0.00078) * envelope * Math.min(10, height * 0.17);
        if (i === 0) context2d.moveTo(x, y);
        else context2d.lineTo(x, y);
      }
      context2d.strokeStyle = "rgba(217, 255, 87, 0.34)";
      context2d.lineWidth = 1.2;
      context2d.setLineDash([2, 4]);
      context2d.stroke();
      context2d.restore();
    }
    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);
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
      toast(`收到的蓝牙 MIDI 数据无法解码：${readableError(error)}`, { kind: "error", ms: 4200 });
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
    toast(`音频出错，这一击没有出声也没有记入验收：${readableError(error)}`, { kind: "error", ms: 4500 });
  } else {
    toast("音频还没唤醒：这一击没有出声，也没有写入验收日志。点击顶部「音频待机」即可启用。", { kind: "warning", ms: 4500 });
  }
}

function onAcceptedHit(hit, voice) {
  const entry = roster.find((item) => item.key === hit.stickKey && !item.removed);
  if (entry) {
    entry.hits += 1;
    entry.lastVelocity = hit.velocity;
    entry.lastSoundId = hit.soundId;
    entry.lastNote = hit.note;
    entry.lastAt = hit.timeMs;
    updateDeviceLive(entry);
  }
  flashPad(hit.soundId, hit.velocity);
  if (typeof voice?.activeVoices === "number") els.statVoices.textContent = pad2(voice.activeVoices);
  els.liveSub.textContent = `${pad2(hit.stickId)} 号槌 · ${hit.toneName} · vel ${hit.velocity}`;
  if (accept.mode) recordAcceptance(hit);
}

/* ───────────── roster rendering ───────────── */

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

const EMPTY_ROSTER_HTML = `
  <div class="empty-roster">
    <div class="empty-art" aria-hidden="true">
      <svg viewBox="0 0 120 72" fill="none" stroke="currentColor" stroke-linecap="round">
        <path d="M8 58c8-17 19-35 36-43M112 58c-8-17-19-35-36-43" stroke-width="1.5" stroke-dasharray="2 6" opacity=".55"/>
        <circle cx="60" cy="39" r="16" stroke-width="3"/>
        <circle cx="60" cy="39" r="4.5" fill="currentColor" stroke="none"/>
        <path d="M23 12 48 31M97 12 72 31" stroke-width="4"/>
        <circle cx="23" cy="12" r="4" fill="currentColor" stroke="none"/>
        <circle cx="97" cy="12" r="4" fill="currentColor" stroke="none"/>
      </svg>
    </div>
    <h3>鼓槌席位还空着</h3>
    <p>接入蓝牙鼓槌开始现场演奏。没有硬件时，也可以让两只模拟鼓槌先跑一遍同一条解码与混音管线。</p>
    <div class="empty-actions">
      <button class="btn btn-primary btn-sm connect-trigger" type="button"><span data-connect-label>接入蓝牙鼓槌</span></button>
      <button class="btn btn-ghost btn-sm demo-trigger" type="button"><span data-demo-label>模拟双槌演示</span></button>
    </div>
    <span class="empty-protocol">BLE-MIDI GATT <span>·</span> 标准 UUID <span>·</span> 支持 2 只以上</span>
  </div>
`;

function deviceTemplate(entry) {
  const drum = entry.lastSoundId ? DRUM_BY_ID[entry.lastSoundId] : null;
  const accent = drum?.color ?? "#d9ff57";
  const percentage = entry.lastSoundId ? Math.max(0, Math.min(100, (entry.lastVelocity / 127) * 100)) : 0;
  const stateLabel = STATE_LABELS[entry.state] ?? entry.state;
  const options = [
    `<option value="auto"${entry.soundPref === "auto" ? " selected" : ""}>自动（按 GM 音符）</option>`,
    ...DRUMS.map((item) => `<option value="${item.id}"${entry.soundPref === item.id ? " selected" : ""}>${item.name}</option>`),
  ].join("");
  const message = entry.state === "error"
    ? `<p class="device-message">${escapeHtml(entry.error || "连接失败，请重试。")}</p>
       <button class="reconnect-device" type="button" data-action="reconnect">重试连接</button>`
    : entry.state === "disconnected"
      ? `<p class="device-message">连接意外中断，席位仍保留。${entry.reconnectTimer ? "正在准备自动重连…" : ""}</p>
         <button class="reconnect-device" type="button" data-action="reconnect">${entry.reconnectTimer ? "立即重连" : "重新连接"}</button>`
      : "";
  const nameSuffix = entry.simulated ? '<span class="sim-chip">SIM</span>' : "";
  const subline = entry.simulated
    ? "BLE 模拟器 · 同一解码 / 混音管线"
    : (entry.name || "BLE 设备");

  return `
    <article class="device-card" role="listitem" data-key="${escapeHtml(entry.key)}" data-stick="${entry.number}"
      data-state="${entry.state}" data-simulated="${entry.simulated}" style="--device-accent:${accent}">
      <div class="device-top">
        <span class="stick-id" aria-hidden="true">${pad2(entry.number)}</span>
        <div class="device-meta">
          <strong class="device-name">鼓槌 ${pad2(entry.number)}${nameSuffix}</strong>
          <span class="device-sub">${escapeHtml(subline)}</span>
        </div>
        <span class="state-badge"><i aria-hidden="true"></i>${stateLabel}</span>
        <button class="remove-device" type="button" data-action="remove" aria-label="移除并断开鼓槌 ${pad2(entry.number)}" title="移除">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"></path></svg>
        </button>
      </div>
      <div class="device-reading">
        <span class="last-sound" data-role="lastSound">${drum ? drum.name : "等待第一击"}</span>
        <span class="last-detail" data-role="lastDetail">${entry.lastSoundId ? `${velocityTier(entry.lastVelocity)}力度 · vel ${entry.lastVelocity}` : "READY FOR HIT"}</span>
      </div>
      <div class="velocity-track" aria-hidden="true"><span class="velocity-fill" style="width:${percentage.toFixed(1)}%"></span></div>
      <div class="device-bottom">
        <label class="tone-select">
          <span>音色</span>
          <select data-role="tone" aria-label="鼓槌 ${pad2(entry.number)} 的音色">${options}</select>
        </label>
        <div class="device-numbers" aria-label="鼓槌 ${pad2(entry.number)} 的敲击统计">
          <span><b data-role="hits">${entry.hits}</b> 击</span>
          <span>VEL <b data-role="vel">${entry.lastVelocity || "--"}</b></span>
        </div>
      </div>
      ${message}
    </article>
  `;
}

function renderRoster() {
  if (!roster.length) {
    els.deviceList.innerHTML = EMPTY_ROSTER_HTML;
  } else {
    els.deviceList.innerHTML = roster.map(deviceTemplate).join("");
    const cards = [...els.deviceList.querySelectorAll(".device-card")];
    for (const entry of roster) entry.el = null;
    for (const card of cards) {
      const entry = roster.find((item) => item.key === card.dataset.key);
      if (entry) entry.el = card;
    }
  }
  refreshRosterSummary();
}

function refreshRosterSummary() {
  const online = roster.filter((entry) => entry.state === "connected").length;
  els.rosterBadge.textContent = `${online} 只在线`;
  els.rosterBadge.classList.toggle("has-online", online > 0);
  els.statOnline.textContent = pad2(online);
  const connectLabel = roster.length ? "再加入鼓槌" : "接入蓝牙鼓槌";
  const demoLabel = sim.running ? "停止模拟演示" : "模拟双槌演示";
  for (const node of document.querySelectorAll("[data-connect-label]")) node.textContent = connectLabel;
  for (const node of document.querySelectorAll("[data-demo-label]")) node.textContent = demoLabel;
}

function updateDeviceLive(entry) {
  if (!entry.el) return;
  const drum = DRUM_BY_ID[entry.lastSoundId];
  if (!drum) return;
  entry.el.style.setProperty("--device-accent", drum.color);
  const sound = entry.el.querySelector('[data-role="lastSound"]');
  const detail = entry.el.querySelector('[data-role="lastDetail"]');
  const hits = entry.el.querySelector('[data-role="hits"]');
  const velocityLabel = entry.el.querySelector('[data-role="vel"]');
  const fill = entry.el.querySelector(".velocity-fill");
  if (sound) sound.textContent = drum.name;
  if (detail) detail.textContent = `${velocityTier(entry.lastVelocity)}力度 · vel ${entry.lastVelocity}`;
  if (hits) hits.textContent = String(entry.hits);
  if (velocityLabel) velocityLabel.textContent = String(entry.lastVelocity);
  if (fill) fill.style.width = `${Math.max(0, Math.min(100, (entry.lastVelocity / 127) * 100)).toFixed(1)}%`;

  if (entry.fireTimer) clearTimeout(entry.fireTimer);
  entry.el.classList.remove("is-firing");
  void entry.el.offsetWidth;
  entry.el.classList.add("is-firing");
  entry.fireTimer = setTimeout(() => {
    if (entry.el) entry.el.classList.remove("is-firing");
    entry.fireTimer = null;
  }, 180);
}

/* ───────────── BLE connection management ───────────── */

function allocateStickNumber() {
  const number = nextStickNo;
  nextStickNo += 1;
  return number;
}

function normalizePref(value) {
  return value === "auto" || DRUM_BY_ID[value] ? value : "auto";
}

function loadDevicePrefs() {
  try {
    const raw = STORAGE?.getItem(PREF_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean = {};
    for (const [key, value] of Object.entries(parsed)) clean[key] = normalizePref(value);
    return clean;
  } catch {
    return {};
  }
}

function saveDevicePref(key, value) {
  devicePrefs[key] = value;
  try {
    STORAGE?.setItem(PREF_STORAGE_KEY, JSON.stringify(devicePrefs));
  } catch {
    // 不持久化不影响当前会话的音色切换。
  }
}

function createRealEntry(device, number) {
  const soundPref = normalizePref(devicePrefs[device.id]);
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
    soundPref,
    state: "connecting",
    error: "",
    everConnected: false,
    reconnectAttempts: 0,
    reconnectTimer: null,
    connectingPromise: null,
    intentionalDisconnect: false,
    removed: false,
    hits: 0,
    lastVelocity: 0,
    lastSoundId: null,
    lastNote: null,
    lastAt: null,
    el: null,
    fireTimer: null,
  };
}

function createSimEntry(label) {
  const number = allocateStickNumber();
  const key = `sim:${sim.generation}:${number}`;
  return {
    key,
    number,
    name: label,
    simulated: true,
    device: null,
    characteristic: null,
    notificationHandler: null,
    gattHandler: null,
    parser: new BleMidiParser(),
    soundPref: "auto",
    state: "connected",
    error: "",
    everConnected: true,
    reconnectAttempts: 0,
    reconnectTimer: null,
    connectingPromise: null,
    intentionalDisconnect: false,
    removed: false,
    hits: 0,
    lastVelocity: 0,
    lastSoundId: null,
    lastNote: null,
    lastAt: null,
    el: null,
    fireTimer: null,
  };
}

async function handleConnectClick() {
  if (!navigator.bluetooth) {
    const insecure = !window.isSecureContext;
    toast(
      insecure
        ? "Web Bluetooth 需要 HTTPS（或 localhost）安全上下文。请改用安全地址，或先跑模拟双槌。"
        : "当前浏览器没有 Web Bluetooth。请用桌面 Chrome / Edge，或先试模拟双槌。",
      { kind: "warning", ms: 5200 },
    );
    return;
  }
  if (chooserOpen) return;
  // 不 await：保留请求蓝牙选择器的用户激活；音频由同一次点击的 pointerdown 启动。
  void ensureAudio();
  chooserOpen = true;
  try {
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      // 只把服务 UUID 放进 optionalServices；特征通过服务访问。
      optionalServices: [...new Set([config.serviceUuid, BLE_MIDI_SERVICE_UUID])],
    });
    const existing = roster.find((entry) => !entry.simulated && entry.key === device.id);
    if (existing) {
      if (existing.state === "connected") {
        toast(`鼓槌 ${pad2(existing.number)} 已经在线，无需重复连接。`, { ms: 2400 });
      } else if (existing.state === "connecting" || existing.state === "reconnecting") {
        toast(`鼓槌 ${pad2(existing.number)} 正在连接中。`, { ms: 2200 });
      } else {
        retryEntry(existing);
      }
      return;
    }
    const number = allocateStickNumber();
    const entry = createRealEntry(device, number);
    roster.push(entry);
    pipeline.registerDevice(entry.key, { number, soundPref: entry.soundPref, simulated: false });
    entry.gattHandler = () => handleGattDisconnected(entry);
    device.addEventListener("gattserverdisconnected", entry.gattHandler);
    renderRoster();
    await attemptConnection(entry, "initial");
  } catch (error) {
    if (error?.name === "NotFoundError") {
      toast("已取消：没有选择鼓槌。", { kind: "warning", ms: 2600 });
    } else {
      toast(`无法发起蓝牙选择：${humanizeBleError(error, config)}`, { kind: "error", ms: 5200 });
    }
  } finally {
    chooserOpen = false;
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
  renderRoster();

  entry.connectingPromise = (async () => {
    try {
      await openGatt(entry);
      entry.everConnected = true;
      entry.state = "connected";
      entry.error = "";
      entry.reconnectAttempts = 0;
      entry.parser.reset();
      pipeline.resetGate(entry.key);
      renderRoster();
      els.liveSub.textContent = sim.running
        ? "模拟双槌 · 125 ms 交替中"
        : `${pad2(entry.number)} 号槌已入席，等待第一击`;
      if (mode !== "initial") toast(`鼓槌 ${pad2(entry.number)} 已重新连接。`, { ms: 2400 });
    } catch (error) {
      entry.error = humanizeBleError(error, config);
      if (mode === "auto" && entry.reconnectAttempts < MAX_AUTO_RECONNECT) {
        entry.state = "disconnected";
        renderRoster();
        scheduleAutoReconnect(entry);
      } else {
        entry.state = "error";
        renderRoster();
      }
    } finally {
      entry.connectingPromise = null;
    }
  })();
  return entry.connectingPromise;
}

async function openGatt(entry) {
  const device = entry.device;
  if (!device?.gatt) throw new Error("设备对象已不可用，请移除后重新接入。");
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
    entry.error = entry.error || "自动重连失败，请确认鼓槌已开机并在范围内。";
    renderRoster();
    return;
  }
  entry.reconnectAttempts += 1;
  const delay = 600 * 2 ** Math.min(entry.reconnectAttempts - 1, 2);
  entry.reconnectTimer = setTimeout(() => {
    entry.reconnectTimer = null;
    if (entry.removed || !roster.includes(entry) || entry.state !== "disconnected") return;
    void attemptConnection(entry, "auto");
  }, delay);
  renderRoster();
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
  renderRoster();
  scheduleAutoReconnect(entry);
  els.liveSub.textContent = `${pad2(entry.number)} 号槌连接中断，准备重连`;
  toast(`鼓槌 ${pad2(entry.number)} 的连接中断，正在准备自动重连。`, { kind: "warning", ms: 3200 });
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

function removeEntry(entry) {
  if (!entry || entry.removed) return;
  entry.removed = true;
  entry.intentionalDisconnect = true;
  if (entry.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }
  if (entry.fireTimer) {
    clearTimeout(entry.fireTimer);
    entry.fireTimer = null;
  }
  if (entry.characteristic && entry.notificationHandler) {
    entry.characteristic.removeEventListener("characteristicvaluechanged", entry.notificationHandler);
  }
  entry.characteristic = null;
  entry.notificationHandler = null;
  if (entry.device) {
    if (entry.gattHandler) entry.device.removeEventListener("gattserverdisconnected", entry.gattHandler);
    try {
      if (entry.device.gatt?.connected) entry.device.gatt.disconnect();
    } catch {
      // 设备已断开或浏览器拒绝清理，不需要阻断本席位移除。
    }
  }
  entry.parser.reset();
  pipeline.removeDevice(entry.key);
  const index = roster.indexOf(entry);
  if (index >= 0) roster.splice(index, 1);
  entry.el = null;
}

function handleRemoveClick(entry) {
  if (!entry) return;
  if (entry.simulated) {
    stopSimulation();
    return;
  }
  removeEntry(entry);
  renderRoster();
  els.liveSub.textContent = roster.length ? "等待下一声" : "等待第一声";
  toast(`鼓槌 ${pad2(entry.number)} 已移除。`, { ms: 2200 });
}

function handleToneChange(entry, value) {
  if (!entry || entry.removed) return;
  const soundPref = normalizePref(value);
  entry.soundPref = soundPref;
  pipeline.updateDevice(entry.key, { soundPref });
  if (!entry.simulated) saveDevicePref(entry.key, soundPref);
}

function humanizeBleError(error) {
  switch (error?.name) {
    case "NotFoundError":
      return "未发现 BLE-MIDI 服务或特征。请确认固件使用标准 UUID，或在设置里填写自定义 UUID。";
    case "NetworkError":
      return "蓝牙连接失败：设备不在范围内或 GATT 服务不可用，请靠近后重试。";
    case "SecurityError":
      return "蓝牙权限被拒绝，请在浏览器站点权限里允许蓝牙。";
    case "NotSupportedError":
      return "设备没有向外提供所需的 BLE 服务或通知特征。";
    case "InvalidStateError":
      return "蓝牙适配器不可用，请检查系统蓝牙后重试。";
    default: {
      const extra = error?.message ? `（${error.message}）` : "";
      return `连接失败${extra}。请重试。`;
    }
  }
}

function readableError(error) {
  if (!error) return "未知错误";
  return error.message || error.name || String(error);
}

/* ───────────── dual-stick simulator ───────────── */

async function handleDemoClick() {
  if (sim.busy) return;
  if (sim.running) {
    stopSimulation();
    return;
  }
  sim.busy = true;
  try {
    if (!(await ensureAudio())) return;
    startSimulation();
  } finally {
    sim.busy = false;
  }
}

function startSimulation() {
  sim.generation += 1;
  const first = createSimEntry("模拟鼓槌 A");
  const second = createSimEntry("模拟鼓槌 B");
  sim.entries = [first, second];
  for (const entry of sim.entries) {
    roster.push(entry);
    pipeline.registerDevice(entry.key, { number: entry.number, soundPref: "auto", simulated: true });
  }
  sim.running = true;
  sim.index = 0;
  sim.nextAt = performance.now() + 220;
  renderRoster();
  els.liveSub.textContent = "模拟双槌 · 125 ms 交替中";
  toast("两只模拟鼓槌入席：每 125 ms 左右交替，单槌 250 ms/击。共 8 种鼓声，含 3 种嗵鼓。", { ms: 3400 });
  runSimulationLoop();
}

function runSimulationLoop() {
  if (!sim.running) return;
  const now = performance.now();
  if (sim.nextAt < now - SIM_INTERVAL_MS) sim.nextAt = now + SIM_INTERVAL_MS;
  const delay = Math.max(0, sim.nextAt - now);
  sim.timer = setTimeout(() => {
    sim.timer = null;
    if (!sim.running) return;
    const step = DEMO_STEPS[sim.index % DEMO_STEPS.length];
    const entry = sim.entries[step.hand];
    if (!entry || entry.removed) {
      stopSimulation({ announce: false });
      return;
    }
    processPacket(entry, encodeBleMidiNoteOn(step.note, step.velocity, 10));
    sim.index += 1;
    sim.nextAt += SIM_INTERVAL_MS;
    runSimulationLoop();
  }, delay);
}

function stopSimulation({ announce = true } = {}) {
  if (sim.timer) {
    clearTimeout(sim.timer);
    sim.timer = null;
  }
  sim.running = false;
  sim.index = 0;
  const leaving = sim.entries.slice();
  sim.entries = [];
  for (const entry of leaving) removeEntry(entry);
  renderRoster();
  els.liveSub.textContent = roster.length ? "模拟已退场 · 等待下一声" : "等待第一声";
  if (announce) toast("模拟双槌已退场；真实鼓槌的席位没有受影响。", { ms: 2600 });
}

/* ───────────── acceptance dock ───────────── */

function clearAcceptanceLog() {
  accept.lines = [];
  accept.hasSim = false;
  els.acceptLines.replaceChildren();
  els.acceptEmpty.hidden = false;
  els.acceptCount.textContent = "0 行";
  els.acceptSimNote.hidden = true;
  els.acceptScroll.scrollTop = 0;
}

function setAcceptanceMode(next) {
  if (next === accept.mode) return;
  accept.mode = next;
  els.acceptToggle.setAttribute("aria-pressed", String(next));
  document.body.classList.toggle("accept-mode", next);
  if (next) {
    clearAcceptanceLog();
    accept.tag = "";
    els.acceptTag.value = "";
    els.acceptDock.hidden = false;
    toast("验收模式已开启：之后的成功敲击才会以固定 HIT 格式逐行写入。", { ms: 3000 });
  } else {
    els.acceptDock.hidden = true;
    toast("验收模式已关闭。重新开启后会开始新一轮日志。", { ms: 2600 });
  }
}

function recordAcceptance(hit) {
  let line;
  try {
    line = formatHitLine(hit);
  } catch (error) {
    toast(`HIT 日志格式异常：${readableError(error)}`, { kind: "error", ms: 4200 });
    return;
  }
  accept.lines.push(line);
  if (hit.simulated) accept.hasSim = true;
  appendAcceptanceLine(line, accept.lines.length - 1);
  els.acceptCount.textContent = `${accept.lines.length} 行`;
  els.acceptSimNote.hidden = !accept.hasSim;
  els.acceptEmpty.hidden = true;
  els.acceptScroll.scrollTop = els.acceptScroll.scrollHeight;
  // 验收模式下的浏览器控制台同样逐行输出纯固定日志，便于人工旁证。
  console.log(line);
}

function appendAcceptanceLine(line, index) {
  const tokens = line.split(",");
  const row = document.createElement("div");
  row.className = "log-line";
  const numbering = document.createElement("span");
  numbering.className = "log-no";
  numbering.textContent = String(index + 1).padStart(3, "0");
  const code = document.createElement("span");
  code.className = "log-code";
  const parts = [
    ["HIT", "hit-token"], [",", ""], [tokens[1], "log-stick"], [",", ""],
    [tokens[2], ""], [",", ""], [tokens[3], ""], [",", ""], [tokens.slice(4).join(","), "log-tone"],
  ];
  for (const [text, className] of parts) {
    if (className) {
      const span = document.createElement("span");
      span.className = className;
      span.textContent = text;
      code.append(span);
    } else {
      code.append(document.createTextNode(text));
    }
  }
  row.append(numbering, code);
  els.acceptLines.append(row);
}

function downloadAcceptanceLog() {
  if (!accept.lines.length) {
    toast("还没有 HIT 行可下载。先在验收模式下让鼓槌成功发声。", { kind: "warning", ms: 3000 });
    return;
  }
  const stamp = timestampForFile(new Date());
  const filename = accept.tag ? `${accept.tag}.log` : `hits-${stamp}.log`;
  const content = `${accept.lines.join("\n")}\n`;
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast(`已下载 ${filename}（${accept.lines.length} 行${accept.hasSim ? "，含模拟敲击，仅联调" : ""}）。`, {
    kind: accept.hasSim ? "warning" : "info",
    ms: 3800,
  });
}

async function copyAcceptanceLog() {
  if (!accept.lines.length) {
    toast("还没有可复制的 HIT 行。", { kind: "warning", ms: 2200 });
    return;
  }
  const content = `${accept.lines.join("\n")}\n`;
  try {
    await navigator.clipboard.writeText(content);
  } catch {
    const area = document.createElement("textarea");
    area.value = content;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.left = "-9999px";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) {
      toast("复制失败，请改用「下载 .log」。", { kind: "error", ms: 3000 });
      return;
    }
  }
  toast(`已复制 ${accept.lines.length} 行 HIT 日志。`, { ms: 2400 });
}

function timestampForFile(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  const second = String(date.getSeconds()).padStart(2, "0");
  return `${year}${month}${day}-${hour}${minute}${second}`;
}

/* ───────────── settings & fullscreen ───────────── */

function openSettings() {
  els.cfgService.value = config.serviceUuid;
  els.cfgChar.value = config.charUuid;
  els.cfgDebounce.value = String(config.debounceMs);
  els.cfgVolume.value = String(Math.round(config.volume * 100));
  els.cfgVolumeOutput.textContent = `${Math.round(config.volume * 100)}%`;
  els.settingsError.hidden = true;
  els.settingsError.textContent = "";
  els.settingsDialog.showModal();
}

function submitSettings(event) {
  event.preventDefault();
  const candidate = {
    serviceUuid: els.cfgService.value,
    charUuid: els.cfgChar.value,
    debounceMs: Number(els.cfgDebounce.value),
    volume: Number(els.cfgVolume.value) / 100,
  };
  const result = validateConfig(candidate);
  if (!result.ok) {
    els.settingsError.textContent = result.errors.join("；");
    els.settingsError.hidden = false;
    return;
  }
  config = result.config;
  saveConfig(STORAGE, config);
  gate.setDebounceMs(config.debounceMs);
  audio.setVolume(config.volume);
  els.settingsDialog.close();
  refreshAudioUI();
  toast("设置已应用并保存到本机。", { ms: 2400 });
}

function resetSettingsUuids() {
  els.cfgService.value = BLE_MIDI_SERVICE_UUID;
  els.cfgChar.value = BLE_MIDI_CHAR_UUID;
  els.settingsError.hidden = true;
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (error) {
    toast(`当前浏览器不允许进入全屏：${readableError(error)}`, { kind: "warning", ms: 3000 });
  }
}

function syncFullscreenButton() {
  const active = Boolean(document.fullscreenElement);
  els.fullscreenBtn.setAttribute("aria-label", active ? "退出全屏" : "全屏演出");
  els.fullscreenBtn.title = active ? "退出全屏" : "全屏演出";
}

/* ───────────── toast & input ───────────── */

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

function handleKeydown(event) {
  if (els.settingsDialog.open) return;
  if (event.key === "Escape" && accept.mode) {
    setAcceptanceMode(false);
    return;
  }
  const target = event.target;
  const editable = target && (typeof target.closest === "function"
    ? target.closest("input, textarea, select, [contenteditable='true']")
    : false);
  if (editable) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  void ensureAudio();
  if (event.repeat) return;
  const digit = /^(?:Digit|Numpad)([1-8])$/.exec(event.code);
  if (digit) {
    event.preventDefault();
    void previewSound(DRUMS[Number(digit[1]) - 1].id, 110);
    return;
  }
  if (event.code === "KeyF") {
    event.preventDefault();
    void toggleFullscreen();
  }
}

function bindEvents() {
  // 捕获阶段：页面上的任意一次真实用户操作，都尽早在此调用栈里创建并恢复 AudioContext。
  window.addEventListener("pointerdown", () => { void ensureAudio(); }, { capture: true, passive: true });
  window.addEventListener("keydown", handleKeydown, { capture: true });

  document.addEventListener("click", (event) => {
    const connectTrigger = event.target.closest?.(".connect-trigger");
    if (connectTrigger) {
      void handleConnectClick();
      return;
    }
    const demoTrigger = event.target.closest?.(".demo-trigger");
    if (demoTrigger) void handleDemoClick();
  });

  els.padGrid.addEventListener("click", (event) => {
    const pad = event.target.closest?.(".pad");
    if (pad?.dataset.sound) void previewSound(pad.dataset.sound, 110);
  });

  els.deviceList.addEventListener("change", (event) => {
    const select = event.target.closest?.('select[data-role="tone"]');
    if (!select) return;
    const card = select.closest(".device-card");
    const entry = roster.find((item) => item.key === card?.dataset.key && !item.removed);
    if (entry) handleToneChange(entry, select.value);
  });

  els.deviceList.addEventListener("click", (event) => {
    const control = event.target.closest?.("button[data-action]");
    if (!control) return;
    const card = control.closest(".device-card");
    const entry = roster.find((item) => item.key === card?.dataset.key && !item.removed);
    if (!entry) return;
    if (control.dataset.action === "remove") handleRemoveClick(entry);
    else if (control.dataset.action === "reconnect") retryEntry(entry);
  });

  els.audioChip.addEventListener("click", async () => {
    if (await ensureAudio()) {
      const telemetry = audio.getTelemetry();
      toast(
        `音频在线：Web Audio 估算缓冲 ${telemetry.bufferLatencyMs.toFixed(1)} ms（base ${telemetry.baseLatencyMs.toFixed(1)} + output ${telemetry.outputLatencyMs.toFixed(1)}）。`,
        { ms: 3200 },
      );
    }
  });

  els.acceptToggle.addEventListener("click", () => setAcceptanceMode(!accept.mode));
  els.closeAcceptBtn.addEventListener("click", () => setAcceptanceMode(false));
  els.acceptTag.addEventListener("change", () => {
    if (accept.lines.length) {
      els.acceptTag.value = accept.tag;
      toast("当前日志已有内容。请先清空或重新开启验收模式，再切换测试标签。", { kind: "warning", ms: 3400 });
    } else {
      accept.tag = els.acceptTag.value;
    }
  });
  els.downloadLogBtn.addEventListener("click", downloadAcceptanceLog);
  els.copyLogBtn.addEventListener("click", () => { void copyAcceptanceLog(); });
  els.clearLogBtn.addEventListener("click", () => {
    clearAcceptanceLog();
    toast("验收日志已清空；测试标签保持不变。", { ms: 2200 });
  });

  els.settingsBtn.addEventListener("click", openSettings);
  els.settingsClose.addEventListener("click", () => els.settingsDialog.close());
  els.settingsCancel.addEventListener("click", () => els.settingsDialog.close());
  els.settingsForm.addEventListener("submit", submitSettings);
  els.cfgVolume.addEventListener("input", () => {
    els.cfgVolumeOutput.textContent = `${els.cfgVolume.value}%`;
  });
  els.resetUuidsBtn.addEventListener("click", resetSettingsUuids);
  els.fullscreenBtn.addEventListener("click", () => { void toggleFullscreen(); });
  document.addEventListener("fullscreenchange", syncFullscreenButton);
  syncFullscreenButton();
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  const register = () => navigator.serviceWorker.register("./sw.js").catch(() => {});
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

function pad2(value) {
  return String(Math.max(0, Math.trunc(Number(value) || 0))).padStart(2, "0");
}

initApp();
