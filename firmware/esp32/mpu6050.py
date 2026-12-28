"""Minimal MPU6050 driver for MicroPython ESP32 (I2C, polled).

加速度量程设为 ±4 g：原始加速度 ÷ 8192 得 g；陀螺仪原始值 × 0.001064 得 rad/s。
六轴静止均值在开机后 1 秒内测得并保存，后续逐轴扣除（零漂/初始参考点）。
"""

from micropython import const
import struct
import utime

_WHO_AM_I = const(0x75)
_PWR_MGMT_1 = const(0x6B)
_SMPLRT_DIV = const(0x19)
_CONFIG = const(0x1A)
_GYRO_CONFIG = const(0x1B)
_ACCEL_CONFIG = const(0x1C)
_ACCEL_XOUT_H = const(0x3B)


class MPU6050:
    def __init__(self, i2c, address=0x68):
        self.i2c = i2c
        self.address = address

    def _write(self, register, value):
        self.i2c.writeto_mem(self.address, register, bytes((value & 0xFF,)))

    def who_am_i(self):
        return self.i2c.readfrom_mem(self.address, _WHO_AM_I, 1)[0]

    def initialize(self):
        """Wake, 1 kHz internal rate, DLPF ~184/188 Hz, ±4 g, ±500 °/s."""
        self._write(_PWR_MGMT_1, 0x00)
        utime.sleep_ms(50)
        self._write(_SMPLRT_DIV, 0x00)
        self._write(_CONFIG, 0x01)
        self._write(_GYRO_CONFIG, 0x08)   # FS_SEL=1 -> ±500 dps
        self._write(_ACCEL_CONFIG, 0x08)  # AFS_SEL=1 -> ±4 g, 8192 LSB/g
        utime.sleep_ms(20)
        return self.who_am_i()

    def read_raw(self):
        """Return (ax, ay, az, temperature, gx, gy, gz) as signed 16-bit raw counts."""
        data = self.i2c.readfrom_mem(self.address, _ACCEL_XOUT_H, 14)
        return struct.unpack(">7h", data)

    def calibrate(self, duration_ms=1000, period_ms=5):
        """Average all six axes over ~duration_ms while the board is stationary."""
        sums = [0, 0, 0, 0, 0, 0]
        count = 0
        start = utime.ticks_ms()
        next_sample = start
        while utime.ticks_diff(utime.ticks_ms(), start) < duration_ms:
            now = utime.ticks_ms()
            if utime.ticks_diff(now, next_sample) >= 0:
                ax, ay, az, _temp, gx, gy, gz = self.read_raw()
                sums[0] += ax
                sums[1] += ay
                sums[2] += az
                sums[3] += gx
                sums[4] += gy
                sums[5] += gz
                count += 1
                next_sample += period_ms
                if utime.ticks_diff(next_sample, utime.ticks_ms()) < 0:
                    next_sample = utime.ticks_ms()
            utime.sleep_ms(1)
        if count == 0:
            raise RuntimeError("MPU6050 calibration got no samples")
        return tuple(total / count for total in sums)
