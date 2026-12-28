# 每只鼓槌复制同一套固件，只改下面几项。第一只建议 36，第二只建议 38。

# 本机是 ESP32-S3，实际 MPU6050 接在 SCL=GPIO4、SDA=GPIO5。
I2C_SCL_PIN = 4
I2C_SDA_PIN = 5
# 长杜邦线/手持敲击更看重稳定通信，100 kHz 足以支撑 200 Hz 采样。
I2C_FREQ = 100_000
MPU6050_ADDR = 0x68

STICK_ID = 1
DEVICE_NAME = "AIRBEAT-01"
MIDI_CHANNEL = 10
MIDI_NOTE = 36              # 未配置下方力度分区时的兜底音符

# 单槌力度鼓组：轻击→闭镲(42)，中击→军鼓(38)，重击→底鼓(36)。
# 每项为 (达到该 MIDI 力度, 发送的 GM 音符)，阈值需按从小到大排列。
VELOCITY_NOTE_ZONES = (
    (0, 42),
    (48, 38),
    (88, 36),
)

CALIBRATION_MS = 1000
CALIBRATION_PERIOD_MS = 5
LOOP_MS = 5
# MPU6050 加速度计 AFS_SEL=1：±4 g，8192 LSB/g。±2 g 在竖直敲击时
# 很容易碰到正向量程上限；±4 g 保留正负两个方向的冲击峰值。
ACC_LSB_PER_G = 8192.0
GYRO_RAD_PER_LSB = 0.001064   # 课件第 5 页给出的 ±500 dps 换算系数

# ImpactDetector 的门限与力度映射；真机实测后调低门限，让轻挥也能命中。
# 更灵敏的手持/面包板档位：静止噪声实测 norm ≤0.017 g、jerk ≤5 g/s，
# 0.22 g / 21.5 g/s 留出足够噪声裕量，同时开始捕捉轻微挥动。
HIT_G = 0.22
HIT_JERK = 21.5
# 吸收期后回落到 0.10 g 即重新待命；旧值0.3 g在持续晃动时容易一直锁住。
REARM_G = 0.10
ABSORB_MS = 80
PEAK_WINDOW_MS = 10
# 力度刻度也按真机可达峰值重新标定：0.30..3.40 g → velocity 40..127。
# 由此峰值约 <0.568 g 为闭镲(40..47)，0.568..约1.992 g 为军鼓(48..87)，
# ≥约1.993 g 为底鼓(88..127)。低于0.30 g 的新增轻触保底 velocity 40。
VELOCITY_MIN_G = 0.30
VELOCITY_MAX_G = 3.40
VELOCITY_MIN = 40
VELOCITY_MAX = 127
