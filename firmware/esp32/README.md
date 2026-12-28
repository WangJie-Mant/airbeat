# ESP32 参考固件：MPU6050 → BLE‑MIDI → 响槌 AIRBEAT

这是方向 C 的鼓槌端参考实现：每只鼓槌一块 **ESP32 + MPU6050**，MicroPython 运行，通过**标准 BLE‑MIDI GATT**广播，电脑端响槌 APP 用 Web Bluetooth 连接。烧录流程沿用课件的 **MicroPython 固件 → 用 Thonny 上传 → 蓝牙测试**。

> **验证状态说明**：本目录通过 CPython 语法编译与纯逻辑自测（`ble_packet`、`hit_detector`）。真机联调环境为 ESP32-S3 + MPU6050（WHO_AM_I `0x70`）+ MicroPython 1.19.1，已实际跑通固件入口：传感器初始化、1 秒零漂校准、BLE-MIDI 广播成功；并修复了 MicroPython 不支持 `bytearray[::-1]` 的兼容问题。当前配置已改用真机验证的 `SCL=GPIO4、SDA=GPIO5`。射频另一端 APP 的联动与各人手感门限仍需在对应硬件上复测。

## 1. 物料与接线

- ESP32 开发板 ×2（要求至少两只鼓槌；4 只可覆盖 4 种不同 GM 音色）
- MPU6050 模块 ×2（6 轴：3 轴加速度 + 3 轴陀螺仪，I²C 地址 `0x68`）
- USB 数据线（给 ESP32 供电并烧录；敲击时建议接充电宝/电脑，注意线缆固定，避免甩动）

| MPU6050 引脚 | ESP32-S3 引脚（已验证配置） | 说明 |
|---|---|---|
| VCC | 3V3 | 3.3 V 供电 |
| GND | GND | 共地 |
| SCL | GPIO4 | I²C 时钟，默认 `I2C(0)` |
| SDA | GPIO5 | I²C 数据 |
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
   MPU6050 WHO_AM_I=0x70
   保持静止 1 秒：测量六轴零漂平均值并作为初始参考点……
   校准完成，开始检测。保持鼓槌静止时再上电校准效果最好。
   BLE-MIDI 广播中：AIRBEAT-01 / 通道 10 / 力度音色 ((0, 42), (48, 38), (88, 36))
   请用响槌 AIRBEAT（Chrome / Edge）选择它。
   ```

6. 电脑端用 Chrome/Edge 打开响槌 APP（`npm start`），点「接入蓝牙鼓槌」，选择 `AIRBEAT-01`；第二块板重复一次选 `AIRBEAT-02`。卡片显示「已连接」后轻敲，APP 应出对应鼓声并更新卡片/日志。

若浏览器搜索不到设备：确认板子在另一块板/串口仍在广播、未与其他 BLE central 配对占用、系统蓝牙/Chrome 站点权限已开、APP 使用 HTTPS 或 localhost；先用手机 BLE 扫描工具看广播名和服务 UUID `03b80e5a-ede8-4b33-a751-6ce34ec4c700`。若服务发现失败，核对固件的 UUID 是否与 APP 设置一致。

## 4. 两只槌的配置示例

同一套固件复制到每块板，按需修改 `STICK_ID`、`DEVICE_NAME`：

| 鼓槌编号 | `STICK_ID` | `DEVICE_NAME` | `MIDI_CHANNEL` | `MIDI_NOTE`（兜底） |
|---|---|---|---|---|
| 01 | `1` | `"AIRBEAT-01"` | `10` | `36` |
| 02 | `2` | `"AIRBEAT-02"` | `10` | `36` |
| 03（可选） | `3` | `"AIRBEAT-03"` | `10` | `36` |
| 04（可选） | `4` | `"AIRBEAT-04"` | `10` | `36` |

### 单槌三种鼓声：`VELOCITY_NOTE_ZONES`

`config.py` 默认配置：

```python
VELOCITY_NOTE_ZONES = (
    (0, 42),    # velocity 40–47：闭镲
    (48, 38),   # velocity 48–87：军鼓
    (88, 36),   # velocity 88–127：底鼓
)
```

每命中一次，固件按检测到的 `velocity` 选对应 GM 音符，再发标准 BLE-MIDI note-on。APP 卡片音色保持「自动（按 GM 音符）」就得到闭镲/军鼓/底鼓三种声音。若把这张表改为空元组 `()`，固件退回每击都发送 `MIDI_NOTE`。

`MIDI_CHANNEL=10` 对应任务书建议的状态字节 `0x99`。APP 以连接席位分配的**槌编号**写日志，以蓝牙设备 ID 记住该槌的音色设置。APP 下拉里的「力度鼓组」是网页端软件方案：即使板端 `VELOCITY_NOTE_ZONES=()` 且始终保持同一 `MIDI_NOTE`，也会按 velocity 在本地选这三种鼓声；固定选某个鼓名时每击都发该单音，适合多槌分工。

## 5. 固件算法（与课件对应）

### 5.1 六轴零漂校准

`mpu6050.py::calibrate()` 在静止状态以约 5 ms 间隔采样约 1 秒，累加加速度 `ax,ay,az` 与陀螺仪 `gx,gy,gz` 原始值，再求六轴均值。`main.py` 每次读数逐轴**减去**该均值：课件的「一开始测出 1 秒内六轴数据漂移平均值并记录下来，此后每个轴减去均值」；初始化后的静止位置即 `(0,0,0)` 参考。注意重新上电/按 RST 会重新校准；改变安装姿态要重新校准。

换算：

- 加速度 `(raw - acc_bias) / 8192.0` → g（±4 g 量程，`ACC_LSB_PER_G=8192`；正负方向都保留足够冲击峰值裕量）
- 陀螺仪 `(raw - gyro_bias) * 0.001064` → rad/s（课件第 5 页、±500 °/s）
- 本方向不需要姿态角/欧拉角，因而不计算依赖磁力计的 yaw（避免漂移），也不让俯仰角逼近 ±90° 的万向节锁。陀螺仪六轴数据用于完整校准流程与后续扩展；C 方向撞识别用扣除零漂后的三轴加速度向量模长。

### 5.2 撞识别状态机 `hit_detector.py`

`a_norm = sqrt(ax_g² + ay_g² + az_g²)`。仅当同时满足：

- **幅值** `a_norm ≥ HIT_G`（默认 0.22 g；静止噪声实测上限约 0.0163 g）；
- **上升急度** `(本次 a_norm − 上次 a_norm)×1000/dt ≥ HIT_JERK`（默认 21.5 g/s；静止噪声实测最大急度约 4.6 g/s，同时仍拒绝 1.8 Hz 合成慢摆）；

才进入候选，并在 `PEAK_WINDOW_MS=10 ms` 窗口保留最大峰值。窗口结束立即把峰值由 `VELOCITY_MIN_G..VELOCITY_MAX_G`（0.30–3.40 g）线性映射到 MIDI `velocity` 40–127；低于 0.30 g 的新增轻触保底为最小力度 40。随后按 `VELOCITY_NOTE_ZONES` 选择音符，进入 `ABSORB_MS=80 ms` 吸收期；之后需等 `a_norm ≤ REARM_G=0.10 g` 才重新待命。回零门限从 0.3 g 下调到 0.10 g，避免持续晃动时长时间锁在吸收/等待状态。这样一次敲击的余振、反弹不会重复触发，同时 250 ms 间隔的 4 击/秒滚奏可在下一次冲击前重新武装。检击门限和力度刻度分开，全部集中在 `config.py` 顶部，便于真机调参。

轻/中/重三档依赖真实加速度峰值：本参考映射只保证单调，具体三档平均 velocity 与门限是否区分必须在实机上按 B4 协议测；必要时调 `VELOCITY_MIN_G/VELOCITY_MAX_G` 或 `HIT_G/HIT_JERK`。过低的 `HIT_G` 会增加挥手/放下的误触发风险；过高会漏掉轻击。调参轨迹：初版 `HIT_G=1.45 g、HIT_JERK=120 g/s` → 真机反馈“只有敲桌才响”后 `0.55 g / 35 g/s` → 反馈“整块面包板晃动/敲桌仍常不触发”后再降到 `0.22 g / 21.5 g/s`、回零 `0.10 g`。同时把力度映射从 1.45–4.8 g 重新标定到 0.30–3.40 g：实测峰值约 0.568 g 起进入军鼓力度（velocity 48），约 1.993 g 起进入底鼓力度（velocity 88），使中等挥动也能打到多种鼓声；低于 0.30 g 保底闭镲力度 40。MPU6050 从 ±2 g 换到 ±4 g，避免竖直方向正向量程太小而削顶。

### 5.2.1 真机 I²C 掉线恢复

真机手持敲击时出现过 `OSError: [Errno 19] ENODEV`（`mpu6050.read_raw`）：线缆接触/供电在冲击瞬间不稳会让旧固件直接退出。现版把 I²C 时钟降到 100 kHz，并在 `main.py` 中：

- `read_raw_retry()` 先对瞬时总线错误重试最多 3 次（间隔 5 ms）；
- 仍失败时保留 BLE 广播与连接，打印“正在重新初始化并校准，BLE 保持运行”，重新创建 I²C/MPU6050、重新校准并清零检击状态；
- 启动/校准期间的 `OSError` 也由 `prepare_sensor()` 捕获，每 500 ms 重试并提示检查接线和供电。

软件恢复只能处理瞬时通信故障；若串口持续打印 ENODEV，应重新插紧/焊接 SDA、SCL、GND、VCC，缩短杜邦线并确认传感器供电稳定。恢复后的首秒仍需保持静止完成校准，恢复期间漏掉的敲击不会伪造为 HIT。

100 kHz 实测（ESP32-S3，连续3000 ms）：MPU6050 原始读取1699次=566.3 Hz、0错误；按主循环同样的5 ms锚定节拍实测600次/3000 ms=200.0 Hz、0错误。该数据只证明固件采样调度有裕量，不代替敲击检出率或动作→出声延迟验收。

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

本环境结果：`py_compile: PASS`；`ble_packet: PASS`；`hit_detector: PASS`，四记 250 ms 间隔冲击给出 `[42, 99, 65, 50]`，对应音符 `[闭镲42, 底鼓36, 军鼓38, 军鼓38]`；峰值仅 0.42 g 的合成轻挥可检出一次并给出 `43`（闭镲区）；缓慢 1.8 Hz 大摆仍被拒，三档音符分区边界全部通过。该自测不执行 `ble_midi.py`/`mpu6050.py`（需要真实硬件）。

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
