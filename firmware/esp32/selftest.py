"""CPython self-test for the pure-MicroPython pieces (no Bluetooth/hardware needed).

Run:  python3 firmware/esp32/selftest.py
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from ble_packet import advertisement_payloads, note_on_packet, uuid128_le
from hit_detector import ImpactDetector, note_for_velocity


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

    # Four deliberate impacts, one every 250 ms. Under the new sensitivity and
    # force calibration these cover closed hat, snare and kick via velocity.
    values = [0.02] * 700
    pulses = [
        (100, (0.02, 0.38, 0.25, 0.12, 0.05, 0.02)),             # light peak 0.38 g -> closed hat
        (150, (0.02, 2.4, 2.0, 1.0, 0.3, 0.08, 0.02)),            # heavy peak 2.4 g -> kick
        (200, (0.02, 1.2, 0.8, 0.3, 0.1, 0.03, 0.02)),            # medium peak 1.2 g -> snare
        (250, (0.02, 0.65, 0.4, 0.2, 0.08, 0.02)),                # light-mid peak 0.65 g -> snare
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
    zones = ((0, 42), (48, 38), (88, 36))
    notes = [note_for_velocity(zones, v, 36) for _, v in outputs]
    assert notes == [42, 36, 38, 38], notes
    assert len(set(notes)) == 3, notes
    assert note_for_velocity(zones, 0, 36) == 42
    assert note_for_velocity(zones, 47, 36) == 42
    assert note_for_velocity(zones, 48, 36) == 38
    assert note_for_velocity(zones, 87, 36) == 38
    assert note_for_velocity(zones, 88, 36) == 36
    assert note_for_velocity(zones, 127, 36) == 36
    assert note_for_velocity((), 100, 36) == 36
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

    # A gentle free-hand stroke peaking at only 0.42 g (below the former
    # 0.55 g trigger gate) now produces exactly one closed-hat hit.
    soft = [0.02] * 100
    pulse(soft, 20, (0.02, 0.42, 0.25, 0.10, 0.04, 0.02))
    soft_det = ImpactDetector()
    soft_out = []
    for t, value in enumerate(soft):
        v = soft_det.update(value, t * 5)
        if v is not None:
            soft_out.append(v)
    assert len(soft_out) == 1, soft_out
    assert 40 <= soft_out[0] < 48, soft_out
    assert note_for_velocity(zones, soft_out[0], 36) == 42
    print("ble_packet: PASS")
    print("hit_detector: PASS (four 250 ms impacts -> velocities %s, notes %s; gentle 0.42 g stroke -> %s)" % (
        [v for _, v in outputs], notes, soft_out[0]
    ))


if __name__ == "__main__":
    main()
