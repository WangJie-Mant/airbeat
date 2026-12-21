"""CPython self-test for the pure-MicroPython pieces (no Bluetooth/hardware needed).

Run:  python3 firmware/esp32/selftest.py
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from ble_packet import advertisement_payloads, note_on_packet, uuid128_le
from hit_detector import ImpactDetector


def feed(detector, start_ms, values, step_ms=5):
    outputs = []
    t = start_ms
    for value in values:
        v = detector.update(value, t)
        if v is not None:
            outputs.append((t, v))
        t += step_ms
    return outputs, t


def pulse(values, index, samples):
    for offset, sample in enumerate(samples):
        if index + offset < len(values):
            values[index + offset] = sample


def main():
    assert note_on_packet(72, 99, 1) == bytes((0x80, 0x80, 0x90, 0x48, 0x63))
    assert note_on_packet(36, 112, 10) == bytes((0x80, 0x80, 0x99, 0x24, 0x70))
    assert len(uuid128_le("03b80e5a-ede8-4b33-a751-6ce34ec4c700")) == 16
    adv, resp = advertisement_payloads("03b80e5a-ede8-4b33-a751-6ce34ec4c700", "AIRBEAT-01")
    assert len(adv) <= 31 and len(resp) <= 31 and b"AIRBEAT-01" in resp

    detector = ImpactDetector()
    rest = [0.02] * 1300
    slow_wave = []
    for i in range(500):
        t = i * 0.005
        slow_wave.append(1.8 * max(0.0, __import__("math").sin(2 * 3.141592653589793 * 1.8 * t)))
    assert feed(detector, 0, rest)[0] == []
    assert feed(detector, 6500, slow_wave)[0] == [], "slow wave must not trigger"

    # Four deliberate impacts, one every 250 ms. Peak amplitudes vary light/mid/heavy.
    values = [0.02] * 700
    # candidate onset must jump at least 1.45 g in 5 ms to pass the jerk gate.
    pulses = [
        (100, (0.02, 2.0, 1.25, 0.5, 0.2, 0.08, 0.02)),      # light peak 2.0 g
        (150, (0.02, 2.8, 4.1, 2.0, 0.8, 0.3, 0.08, 0.02)),  # heavy peak 4.1 g
        (200, (0.02, 2.3, 3.2, 1.7, 0.5, 0.15, 0.03, 0.02)), # medium peak 3.2 g
        (250, (0.02, 1.8, 2.6, 1.5, 0.6, 0.2, 0.05, 0.02)),  # light-ish peak 2.6 g
    ]
    for start_index, samples in pulses:
        pulse(values, start_index, samples)
    outputs = []
    detector = ImpactDetector()
    for t, value in enumerate(values):
        v = detector.update(value, t * 5)
        if v is not None:
            outputs.append((t * 5, v))
    assert len(outputs) == 4, outputs
    assert all(v >= 40 for _, v in outputs)
    # 4 hits in 750 ms = spacing 250 ms, thresholds 4 hits/s.
    speed = (len(outputs) - 1) / ((outputs[-1][0] - outputs[0][0]) / 1000.0)
    assert speed >= 4.0, speed

    # Single hit emits once (not once per ringing sample).
    one = [0.02] * 100
    pulse(one, 20, (0.02, 2.5, 3.5, 1.4, 0.5, 0.15, 0.04, 0.02))
    one_det = ImpactDetector()
    one_out = []
    for t, value in enumerate(one):
        v = one_det.update(value, t * 5)
        if v is not None:
            one_out.append(v)
    assert len(one_out) == 1, one_out
    print("ble_packet: PASS")
    print("hit_detector: PASS (four 250 ms impacts -> velocities %s; one isolated -> %s)" % (
        [v for _, v in outputs], one_out[0]
    ))


if __name__ == "__main__":
    main()
