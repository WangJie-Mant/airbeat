# ESP32 参考固件：MPU6050 → BLE‑MIDI → 响槌 AIRBEAT

这是方向 C 的鼓槌端参考实现：每只鼓槌一块 **ESP32 + MPU6050**，MicroPython 运行，通过**标准 BLE‑MIDI GATT**广播，电脑端响槌 APP 用 Web Bluetooth 连接。烧录流程沿用课件的 **MicroPython 固件 → 用 Thonny 上传 → 蓝牙测试**。

> **验证状态说明**：当前开发环境没有 ESP32/MPU6050/蓝牙适配器。本目录通过了 CPython 语法编译与纯逻辑自测（`ble_packet`、`hit_detector`），GATT 广播和真实射频/时序需在你的板子上实测；门限参数需按实物调校。不要把本参考固件当作已实测硬件结果。

## 1. 物料与接线

- ESP32 开发板 ×2（要求至少两只鼓槌；4 只可覆盖 4 种不同 GM 音色）
- MPU6050 模块 ×2（6 轴：3 轴加速度 + 3 轴陀螺仪，I²C 地址 `0x68`）
- USB 数据线（给 ESP32 供电并烧录；敲击时建议接充电宝/电脑，注意线缆固定，避免甩动）

| MPU6050 引脚 | ESP32 引脚（默认配置） | 说明 |
|---|---|---|
| VCC | 3V3 | 3.3 V 供电 |
| GND | GND | 共地 |
| SCL | GPIO22 | I²C 时钟，默认 `I2C(0)` |
| SDA | GPIO21 | I²C 数据 |
| AD0 | GND | 选择地址 `0x68`；若接 3V3 改成 `0x69` 并同步改 `MPU6050_ADDR` |
| INT | 不接 | 本固件用轮询（约 200 Hz），不需要中断引脚 |

不同 ESP32 型号的默认 I²C 引脚可能不同；可在 `config.py` 改 `I2C_SCL_PIN` / `I2C_SDA_PIN`。不要接 5 V 到 MPU6050 的 3.3 V 供电脚。

## 2. 需要上传到板子的文件

不要只上传 `main.py`。将以下六个文件一起放到 ESP32 根目录（`/`），它们在同一目录里互相 import：

```text
config.py
mpu6050.py
hit_detector.py
ble_packet.py
ble_midi.py
main.py
```

`selftest.py` 只给电脑 CPython 用，不必上传。`__pycache__` 不用上传。

## 3. 烧录与运行步骤（Thonny）

1. 在电脑安装 [Thonny](https://thonny.org/)；若课件要求，先按课程教程准备好串口驱动/开发环境。
2. USB 连接 ESP32。Thonny 右下角解释器选 **MicroPython (ESP32)**；菜单 `运行 → 配置解释器` 中先为本板安装/确认 MicroPython ESP32 固件（不同板子的下载模式和 Flash 按钮按 Thonny 提示操作）。
3. 用 Thonny 打开 `firmware/esp32/` 下上述六个文件，逐个 `文件 → 保存副本` 到 `MicroPython 设备` 根目录；或升级 Thonny 后直接上传整个目录的这六个文件。**注意每块板子单独修改 `config.py` 再上传。**
4. 点工具栏红色停止/重启（或按板上 RST）。第一次启动请**把板子静置在桌面约 1 秒**，不要晃。
5. Thonny Shell 应出现：

   ```text
   MPU6050 WHO_AM_I=0x68
   保持静止 1 秒：测量六轴零漂平均值并作为初始参考点……
   校准完成，开始检测。保持鼓槌静止时再上电校准效果最好。
   BLE-MIDI 广播中：AIRBEAT-01 / 通道 10 / 音符 36
   请用响槌 AIRBEAT（Chrome / Edge）选择它。
   ```

6. 电脑端用 Chrome/Edge 打开响槌 APP（`npm start`），点「接入蓝牙鼓槌」，选择 `AIRBEAT-01`；第二块板重复一次选 `AIRBEAT-02`。卡片显示「已连接」后轻敲，APP 应出对应鼓声并更新卡片/日志。

若浏览器搜索不到设备：确认板子在另一块板/串口仍在广播、未与其他 BLE central 配对占用、系统蓝牙/Chrome 站点权限已开、APP 使用 HTTPS 或 localhost；先用手机 BLE 扫描工具看广播名和服务 UUID `03b80e5a-ede8-4b33-a751-6ce34ec4c700`。若服务发现失败，核对固件的 UUID 是否与 APP 设置一致。

## 4. 两只槌的配置示例

同一套固件复制到每块板，改这几行：

| 鼓槌编号 | `STICK_ID` | `DEVICE_NAME` | `MIDI_CHANNEL` | `MIDI_NOTE` | 自动映射音色 |
|---|---|---|---|---|---|
| 01 | `1` | `"AIRBEAT-01"` | `10` | `36` | 底鼓 |
| 02 | `2` | `"AIRBEAT-02"` | `10` | `38` | 军鼓 |
| 03（可选） | `3` | `"AIRBEAT-03"` | `10` | `42` | 闭镲 |
| 04（可选） | `4` | `"AIRBEAT-04"` | `10` | `46` | 开镲 |

其它 GM 音符：49 吊镲、50 高嗵鼓、48 中嗵鼓、47/45 低嗵鼓类。APP 的每只槌「音色」下拉也可改成任意固定内置音色；那样固件 `MIDI_NOTE` 不再决定音色。若两只板都保留默认 36，第二只槌可在 APP 卡片里改选「军鼓」，或者给第二块板改 `MIDI_NOTE=38` 走自动映射。

`MIDI_CHANNEL=10` 对应任务书建议的状态字节 `0x99`。不要把通道和设备编号混淆；APP 以连接席位分配的**槌编号**写日志，以蓝牙设备 ID 记住该槌的音色设置。

## 5. 固件算法（与课件对应）

### 5.1 六轴零漂校准

`mpu6050.py::calibrate()` 在静止状态以约 5 ms 间隔采样约 1 秒，累加加速度 `ax,ay,az` 与陀螺仪 `gx,gy,gz` 原始值，再求六轴均值。`main.py` 每次读数逐轴**减去**该均值：课件的「一开始测出 1 秒内六轴数据漂移平均值并记录下来，此后每个轴减去均值」；初始化后的静止位置即 `(0,0,0)` 参考。注意重新上电/按 RST 会重新校准；改变安装姿态要重新校准。

换算：

- 加速度 `(raw - acc_bias) / 16384.0` → g（±2 g 量程，`ACC_LSB_PER_G=16384`）
- 陀螺仪 `(raw - gyro_bias) * 0.001064` → rad/s（课件第 5 页、±500 °/s）
- 本方向不需要姿态角/欧拉角，因而不计算依赖磁力计的 yaw（避免漂移），也不让俯仰角逼近 ±90° 的万向节锁。陀螺仪六轴数据用于完整校准流程与后续扩展；C 方向撞识别用扣除零漂后的三轴加速度向量模长。

### 5.2 撞识别状态机 `hit_detector.py`

`a_norm = sqrt(ax_g² + ay_g² + az_g²)`。仅当同时满足：

- **幅值** `a_norm ≥ HIT_G`（默认 1.45 g）；
- **上升急度** `(本次 a_norm − 上次 a_norm)×1000/dt ≥ HIT_JERK`（默认 120 g/s，避免类似 1.8 Hz 缓慢挥手被当成敲击）；

才进入候选，并在 `PEAK_WINDOW_MS=8 ms` 窗口保留最大峰值。窗口结束立即把峰值由 `VELOCITY_MIN_G..VELOCITY_MAX_G`（1.45–4.8 g）线性映射到 MIDI `velocity` 40–127，然后进入 `ABSORB_MS=80 ms` 吸收期；之后需等 `a_norm ≤ REARM_G=0.5 g` 才重新待命。这样一次敲击的余振、反弹不会重复触发，同时 250 ms 间隔的 4 击/秒滚奏可在下一次冲击前重新武装。门限全部在 `config.py` 顶部，便于真机调参。

轻/中/重三档依赖真实加速度峰值：本参考映射只保证单调，具体三档平均 velocity 与门限是否区分必须在实机上按 B4 协议测；必要时调 `VELOCITY_MIN_G/VELOCITY_MAX_G` 或 `HIT_G/HIT_JERK`。过低的 `HIT_G` 会增加挥手/放下的误触发风险；过高会漏掉轻击。

### 5.3 BLE‑MIDI 广播

- Service UUID：`03B80E5A-EDE8-4B33-A751-6CE34EC4C700`
- Characteristic UUID：`7772E5DB-3868-4112-A1A9-F2669D106BF3`
- 属性 Read / Write Without Response / Notify；广播 flags + 128 位 service UUID，扫描响应内放 `AIRBEAT-01` 等名称。
- 命中向已连接的 central 发送 5 字节通知 `note_on_packet(note, velocity, channel)`：头 `0x80 0x80`（时间戳留空，符合课件「时间戳部分可不填，全零」）、状态 `0x90 | (channel-1)`（通道 10 即 `0x99`）、音符、力度。例：底鼓/112 → `80 80 99 24 70`。
- 主循环 `LOOP_MS=5` ms 轮询读数（约 200 Hz），检测到便立即 `gatts_notify`，不做离线攒批；连到 APP 后 APP 负责统一主机时钟的 B8 HIT 日志。
- `ble_packet.py` 的打包逻辑与 JS `encodeBleMidiNoteOn` 完全同规则；PC 自测验证了 `80 80 90 48 63` 与 `80 80 99 24 70`。`ble_midi.py` 使用 MicroPython `bluetooth.BLE`、`gap_advertise`、`gatts_register_services`、`gatts_notify`。

## 6. 自测（电脑上，不需硬件）

```bash
cd airbeat
python3 -m py_compile firmware/esp32/*.py
python3 firmware/esp32/selftest.py
```

本环境结果：`py_compile: PASS`；`ble_packet: PASS`；`hit_detector: PASS`，四记 250 ms 间隔冲击给出 `[54, 109, 85, 70]`，单个孤立冲击为 `93`，缓慢 1.8 Hz 大摆被拒。该自测不执行 `ble_midi.py`/`mpu6050.py`（需要真实硬件）。

## 7. 上真机后的调参顺序

1. 先看串口是否打印 `WHO_AM_I`/校准/广播；用 BLE 扫描器确认服务 UUID 与名称。
2. 静止时确认没有 `hit` 打印、APP 无误触发（先跑 B3）。
3. 轻敲、中敲、重敲各观察串口 `velocity`，调整三个力度门限/范围（B4）。
4. 连续快速敲，确认每击都有 `hit` 且不重复（B5、B2），若重触发多就略增 `ABSORB_MS`（仍要小于 250 ms）；若滚奏漏检就略降 `HIT_G` 或 `HIT_JERK` 后复测误触发。
5. 按 [docs/验收指南.md](../../docs/验收指南.md) 收集真实日志并运行审计脚本，再测 B7 端到端延迟。

## 8. 常见问题

- **`ImportError: no module named 'bluetooth'`**：当前解释器/固件不是支持 BLE 的 ESP32 MicroPython；在 Thonny 给 ESP32 安装官方 MicroPython 固件。
- **串口没有广播**：看是否 IE 或异常重启；`ble_midi.py` 的 `gap_advertise` API 随 MicroPython 版本略有差异，以本固件版本文档为准；确认 `bluetooth.BLE().active(True)` 没抛异常。
- **WHO_AM_I 不是 0x68**：部分兼容模块返回 0x70/0x68 附近值，先确认 I²C 扫描地址（`i2c.scan()`）与 `MPU6050_ADDR`；若一直读不到数据检查接线、上拉和供电。
- **一上电就误触发**：上电时没有静止校准，或固定/晃动线缆；重新上电并静置 1 秒校准，必要时提高 `HIT_G/HIT_JERK`。
- **Chrome 能连但收不到通知**：确认 characteristic UUID 与 APP 设置一致、固件确实调用了 `gatts_notify`，且 central 已调用 `startNotifications()`；不同 MicroPython 版本的 GATT 行为需实机确认。
