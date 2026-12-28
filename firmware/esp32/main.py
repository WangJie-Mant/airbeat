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
from hit_detector import ImpactDetector, note_for_velocity
from mpu6050 import MPU6050


def make_detector():
    return ImpactDetector(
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


def prepare_sensor():
    """Create/configure the sensor and recalibrate; retry after bus errors.

    Tapping an unshielded stick can briefly interrupt I2C.  Returning instead
    of letting OSError escape keeps BLE running and lets the board recover
    automatically once the wiring/contact is stable again.
    """
    while True:
        try:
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
            bias = mpu.calibrate(
                config.CALIBRATION_MS, config.CALIBRATION_PERIOD_MS
            )
            print("校准完成，开始检测。保持鼓槌静止时再上电校准效果最好。")
            return mpu, bias
        except OSError as error:
            print(
                "MPU6050 I2C异常（%s）；500 ms后重试，请检查接线和供电。"
                % error
            )
            time.sleep_ms(500)


def read_raw_retry(mpu):
    """Absorb up to two short bus glitches before asking main() to reinit."""
    last_error = None
    for _ in range(3):
        try:
            return mpu.read_raw()
        except OSError as error:
            last_error = error
            time.sleep_ms(5)
    raise last_error


def main():
    mpu, bias = prepare_sensor()
    ax_b, ay_b, az_b, gx_b, gy_b, gz_b = bias
    detector = make_detector()
    zones = getattr(config, "VELOCITY_NOTE_ZONES", ())
    ble = BleMidiServer(config.DEVICE_NAME)
    print("BLE-MIDI 广播中：%s / 通道 %d / 力度音色 %s" % (
        config.DEVICE_NAME, config.MIDI_CHANNEL, zones or config.MIDI_NOTE
    ))
    print("请用响槌 AIRBEAT（Chrome / Edge）选择此设备。")

    next_sample = time.ticks_ms()
    while True:
        now = time.ticks_ms()
        if time.ticks_diff(now, next_sample) >= 0:
            try:
                ax, ay, az, _temp, gx, gy, gz = read_raw_retry(mpu)
            except OSError as error:
                print(
                    "MPU6050 读取中断（%s）；正在重新初始化并校准，BLE 保持运行。"
                    % error
                )
                mpu, bias = prepare_sensor()
                ax_b, ay_b, az_b, gx_b, gy_b, gz_b = bias
                detector = make_detector()
                next_sample = time.ticks_ms()
                continue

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
                note = note_for_velocity(zones, velocity, config.MIDI_NOTE)
                if ble.send_note(note, velocity, config.MIDI_CHANNEL):
                    print("hit velocity=%d note=%d" % (velocity, note))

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
