"""ESP32 + MPU6050 reference firmware for the 响槌 AIRBEAT direction C app.

Upload config.py, mpu6050.py, hit_detector.py, ble_packet.py, ble_midi.py and
main.py to the board root (Thonny), then reset. Keep the board still for the
first second while the six axis zero drift is measured.
"""

import math
import time
from machine import I2C, Pin

import config
from ble_midi import BleMidiServer
from hit_detector import ImpactDetector
from mpu6050 import MPU6050


def main():
    i2c = I2C(
        0,
        scl=Pin(config.I2C_SCL_PIN),
        sda=Pin(config.I2C_SDA_PIN),
        freq=config.I2C_FREQ,
    )
    mpu = MPU6050(i2c, config.MPU6050_ADDR)
    identity = mpu.initialize()
    print("MPU6050 WHO_AM_I=0x%02X" % identity)
    print("保持静止 1 秒：测量六轴零漂平均值并作为初始参考点……")
    ax_b, ay_b, az_b, gx_b, gy_b, gz_b = mpu.calibrate(
        config.CALIBRATION_MS, config.CALIBRATION_PERIOD_MS
    )
    print("校准完成，开始检测。保持鼓槌静止时再上电校准效果最好。")

    detector = ImpactDetector(
        hit_g=config.HIT_G,
        hit_jerk=config.HIT_JERK,
        rearm_g=config.REARM_G,
        absorb_ms=config.ABSORB_MS,
        peak_window_ms=config.PEAK_WINDOW_MS,
        velocity_min_g=config.VELOCITY_MIN_G,
        velocity_max_g=config.VELOCITY_MAX_G,
        velocity_min=config.VELOCITY_MIN,
        velocity_max=config.VELOCITY_MAX,
    )
    ble = BleMidiServer(config.DEVICE_NAME)
    print("BLE-MIDI 广播中：%s / 通道 %d / 音符 %d" % (
        config.DEVICE_NAME, config.MIDI_CHANNEL, config.MIDI_NOTE
    ))
    print("请用响槌 AIRBEAT（Chrome / Edge）选择此设备。")

    next_sample = time.ticks_ms()
    while True:
        now = time.ticks_ms()
        if time.ticks_diff(now, next_sample) >= 0:
            ax, ay, az, _temp, gx, gy, gz = mpu.read_raw()

            # 逐轴减去静止零漂：初始位置的六轴读数被归一为 (0,0,0) 参考。
            ax_g = (ax - ax_b) / config.ACC_LSB_PER_G
            ay_g = (ay - ay_b) / config.ACC_LSB_PER_G
            az_g = (az - az_b) / config.ACC_LSB_PER_G
            # 陀螺仪读数转弧度每秒（课件第 5 页）。方向 C 不需要欧拉角，
            # 因而不做磁力计缺失会漂移的 yaw，也不让俯仰接近万向节锁。
            _gx_rad = (gx - gx_b) * config.GYRO_RAD_PER_LSB
            _gy_rad = (gy - gy_b) * config.GYRO_RAD_PER_LSB
            _gz_rad = (gz - gz_b) * config.GYRO_RAD_PER_LSB

            a_norm = math.sqrt(ax_g * ax_g + ay_g * ay_g + az_g * az_g)
            velocity = detector.update(a_norm, now)
            if velocity is not None and ble.connected:
                if ble.send_note(config.MIDI_NOTE, velocity, config.MIDI_CHANNEL):
                    print("hit velocity=%d" % velocity)

            next_sample += config.LOOP_MS
            if time.ticks_diff(next_sample, time.ticks_ms()) < 0:
                next_sample = time.ticks_ms() + config.LOOP_MS
        # Polling loop yields; sensor data is read every ~5 ms (≈200 Hz).
        time.sleep_ms(1)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("已停止；重新运行 main.py 会重新校准。")
