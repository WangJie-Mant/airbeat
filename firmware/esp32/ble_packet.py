"""BLE-MIDI 5 字节 note-on 包与 128 位 UUID 小端字节序。

该模块只依赖 Python 内建类型，可在 CPython 上运行自测，也可原样上传到 MicroPython。
对应课件第 7–9 页：
    80 80 90 48 63  =  C4 note-on, channel 1, velocity 99
    80 80 99 24 70  =  底鼓 note-on, channel 10, velocity 112
"""


def note_on_packet(note, velocity, channel=10, timestamp_ticks=0):
    """Return a 5-byte BLE-MIDI note-on packet (0x80, 0x80 headers when timestamp is 0)."""
    note = int(note)
    velocity = int(velocity)
    channel = int(channel)
    timestamp_ticks = int(timestamp_ticks)
    if not 0 <= note <= 127:
        raise ValueError("note must be 0..127")
    if not 1 <= velocity <= 127:
        raise ValueError("velocity must be 1..127")
    if not 1 <= channel <= 16:
        raise ValueError("channel must be 1..16")
    if not 0 <= timestamp_ticks <= 0x1FFF:
        raise ValueError("timestamp_ticks must be 0..8191")
    header1 = 0x80 | ((timestamp_ticks >> 7) & 0x3F)
    header2 = 0x80 | (timestamp_ticks & 0x7F)
    status = 0x90 | ((channel - 1) & 0x0F)
    return bytes((header1, header2, status, note, velocity))


def uuid128_le(uuid_text):
    """Turn 'XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX' into its 16-byte little-endian form."""
    cleaned = uuid_text.replace("-", "")
    if len(cleaned) != 32:
        raise ValueError("UUID must contain 32 hexadecimal digits")
    # Build manually instead of bytes.fromhex(): works across older MicroPython builds too.
    raw = bytearray(16)
    for index in range(16):
        raw[index] = int(cleaned[index * 2:index * 2 + 2], 16)
    # MicroPython rejects extended slices such as raw[::-1].
    reversed_raw = bytearray(16)
    for index in range(16):
        reversed_raw[index] = raw[15 - index]
    return bytes(reversed_raw)


def advertisement_payloads(service_uuid, local_name):
    """Legacy advertising data: flags + 128-bit service UUID; scan response: complete name."""
    flags = bytes((0x02, 0x01, 0x06))
    uuid_ad = bytes((17, 0x07)) + uuid128_le(service_uuid)
    advertisement = flags + uuid_ad
    if len(advertisement) > 31:
        raise ValueError("legacy advertising payload exceeds 31 bytes")
    name_bytes = str(local_name).encode("utf-8")[:28]
    response = bytes((len(name_bytes) + 1, 0x09)) + name_bytes
    if len(response) > 31:
        raise ValueError("scan response exceeds 31 bytes")
    return advertisement, response
