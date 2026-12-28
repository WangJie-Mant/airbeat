"""MPU6050 冲量检测状态机（与硬件无关，可在 PC 上自测）。

输入 a_norm 是“减去静止零漂后的三轴加速度向量模长”，单位 g。
规则：
  1. 同时超过幅值门限（默认 0.22 g）和上升急度门限（默认 21.5 g/s）才算候选；
  2. 在 10 ms 的峰值窗口内保留最大值，窗口结束后用峰值映射 40–127 的 velocity；
  3. 发声后吸收 80 ms，再等幅值回到 0.10 g 以下才重新待命；
  4. 缓慢挥手/走动的急度低于门限，不会被误认为一记敲击。
"""

try:
    from utime import ticks_diff
except ImportError:  # CPython 自测路径
    def ticks_diff(a, b):
        return a - b


def note_for_velocity(zones, velocity, fallback_note):
    """Return the GM note for the highest velocity zone reached.

    ``zones`` is an ascending sequence of ``(min_velocity, midi_note)``.
    With no matching zone, ``fallback_note`` preserves the old single-tone
    behaviour for existing configurations.
    """
    note = fallback_note
    for min_velocity, zone_note in zones:
        if velocity >= min_velocity:
            note = zone_note
    return note


class ImpactDetector:
    def __init__(
        self,
        hit_g=0.22,
        hit_jerk=21.5,
        rearm_g=0.10,
        absorb_ms=80,
        peak_window_ms=10,
        velocity_min_g=0.30,
        velocity_max_g=3.40,
        velocity_min=40,
        velocity_max=127,
    ):
        if velocity_max_g <= velocity_min_g:
            raise ValueError("velocity_max_g must be greater than velocity_min_g")
        if velocity_min < 1 or velocity_max > 127 or velocity_min > velocity_max:
            raise ValueError("velocity limits must be within 1..127")
        self.hit_g = float(hit_g)
        self.hit_jerk = float(hit_jerk)
        self.rearm_g = float(rearm_g)
        self.absorb_ms = int(absorb_ms)
        self.peak_window_ms = int(peak_window_ms)
        self.velocity_min_g = float(velocity_min_g)
        self.velocity_max_g = float(velocity_max_g)
        self.velocity_min = int(velocity_min)
        self.velocity_max = int(velocity_max)
        self._armed = True
        self._last_ms = None
        self._last_a = 0.0
        self._peak = 0.0
        self._candidate_until = None
        self._absorb_until = 0

    def _to_velocity(self, peak_g):
        span = self.velocity_max_g - self.velocity_min_g
        ratio = (peak_g - self.velocity_min_g) / span
        if ratio < 0.0:
            ratio = 0.0
        if ratio > 1.0:
            ratio = 1.0
        return int(self.velocity_min + ratio * (self.velocity_max - self.velocity_min) + 0.5)

    def update(self, a_norm, now_ms):
        """Feed one sample. Return MIDI velocity (1..127) when a hit is confirmed, else None."""
        a_norm = float(a_norm)
        if a_norm < 0.0:
            a_norm = -a_norm
        if self._last_ms is None:
            self._last_ms = now_ms
            self._last_a = a_norm
            return None
        dt = ticks_diff(now_ms, self._last_ms)
        if dt <= 0:
            return None
        jerk = (a_norm - self._last_a) * 1000.0 / dt if dt <= 250 else 0.0
        self._last_a = a_norm
        self._last_ms = now_ms

        if self._candidate_until is not None:
            if a_norm > self._peak:
                self._peak = a_norm
            if ticks_diff(now_ms, self._candidate_until) >= 0:
                peak = self._peak
                self._peak = 0.0
                self._candidate_until = None
                self._armed = False
                self._absorb_until = now_ms + self.absorb_ms
                return self._to_velocity(peak)
            return None

        if not self._armed:
            if (
                ticks_diff(now_ms, self._absorb_until) >= 0
                and a_norm <= self.rearm_g
            ):
                self._armed = True
            return None

        if a_norm >= self.hit_g and jerk >= self.hit_jerk:
            self._peak = a_norm
            self._candidate_until = now_ms + self.peak_window_ms
        return None
