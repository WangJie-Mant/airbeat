"""Standard BLE-MIDI GATT peripheral for MicroPython ESP32.

Service:        03B80E5A-EDE8-4B33-A751-6CE34EC4C700
Characteristic: 7772E5DB-3868-4112-A1A9-F2669D106BF3
The characteristic is Read / Write-Without-Response / Notify, matching the
standard BLE-MIDI characteristic so Web Bluetooth's startNotifications() works.
"""

import bluetooth
from ble_packet import advertisement_payloads, note_on_packet

_IRQ_CENTRAL_CONNECT = 1
_IRQ_CENTRAL_DISCONNECT = 2
_IRQ_GATTS_WRITE = 3

_FLAG_READ = 0x0002
_FLAG_WRITE_NO_RESPONSE = 0x0004
_FLAG_NOTIFY = 0x0010

SERVICE_UUID_TEXT = "03b80e5a-ede8-4b33-a751-6ce34ec4c700"
CHAR_UUID_TEXT = "7772e5db-3868-4112-a1a9-f2669d106bf3"


class BleMidiServer:
    def __init__(self, name="AIRBEAT-01"):
        self.name = str(name)[:28]
        self._connection = None
        self._advertising = False
        self._service = (
            bluetooth.UUID(SERVICE_UUID_TEXT),
            ((bluetooth.UUID(CHAR_UUID_TEXT), _FLAG_READ | _FLAG_WRITE_NO_RESPONSE | _FLAG_NOTIFY),),
        )
        self._advertisement, self._scan_response = advertisement_payloads(
            SERVICE_UUID_TEXT, self.name
        )
        self._ble = bluetooth.BLE()
        self._ble.active(True)
        self._ble.irq(self._irq)
        handles = self._ble.gatts_register_services((self._service,))
        self._char_handle = handles[0][0]
        # A small buffer allows centrals/desktop tools to read the characteristic value.
        self._ble.gatts_set_buffer(self._char_handle, 64, True)
        self._advertise()

    def _irq(self, event, data):
        if event == _IRQ_CENTRAL_CONNECT:
            self._connection = data[0]
            self._advertising = False
        elif event == _IRQ_CENTRAL_DISCONNECT:
            self._connection = None
            self._advertise()
        elif event == _IRQ_GATTS_WRITE:
            # GC handles CCCD subscription internally; no application-level payload is needed.
            pass

    def _advertise(self):
        if self._connection is not None:
            return
        self._advertising = True
        self._ble.gap_advertise(
            100_000,
            self._advertisement,
            resp_data=self._scan_response,
        )

    @property
    def connected(self):
        return self._connection is not None

    def send_note(self, note, velocity, channel=10):
        """Send one note-on notification. Returns False when no central is connected."""
        if self._connection is None:
            return False
        packet = note_on_packet(note, velocity, channel)
        try:
            self._ble.gatts_notify(self._connection, self._char_handle, packet)
            return True
        except OSError:
            return False
