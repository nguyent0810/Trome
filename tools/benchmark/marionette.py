"""Minimal Marionette client (Firefox remote protocol 3), stdlib only.

Used to read Trome's own state: startup timestamps, the social sidebar API
and about:memory dumps. Start the browser with -marionette and the pref
marionette.port; set remote.prefs.recommended=false so Marionette does not
change any other preference.
"""

import json
import socket
import time


class Marionette:
    def __init__(self, port, timeout=60):
        self.socket = socket.create_connection(("127.0.0.1", port), timeout=5)
        self.socket.settimeout(timeout)
        self.buffer = b""
        self.sequence = 0
        if self._receive().get("marionetteProtocol") != 3:
            raise RuntimeError("Expected Marionette protocol 3")
        self.command("WebDriver:NewSession", {})

    @classmethod
    def connect(cls, port, deadline_s=60, alive=lambda: True):
        end = time.monotonic() + deadline_s
        while time.monotonic() < end and alive():
            try:
                return cls(port)
            except OSError:
                time.sleep(0.25)
        raise TimeoutError("Marionette did not answer")

    def _receive(self):
        while True:
            if b":" in self.buffer:
                prefix, body = self.buffer.split(b":", 1)
                length = int(prefix)
                if len(body) >= length:
                    self.buffer = body[length:]
                    return json.loads(body[:length])
            packet = self.socket.recv(1 << 16)
            if not packet:
                raise ConnectionError("Marionette connection closed")
            self.buffer += packet

    def command(self, name, parameters=None):
        self.sequence += 1
        body = json.dumps([0, self.sequence, name, parameters or {}]).encode()
        self.socket.sendall(str(len(body)).encode() + b":" + body)
        response = self._receive()
        if not isinstance(response, list) or response[:2] != [1, self.sequence]:
            raise RuntimeError(f"Unexpected Marionette response: {response}")
        if response[2]:
            raise RuntimeError(f"{name}: {response[2]}")
        return response[3]

    def chrome(self, script_timeout_ms=180000):
        self.command("Marionette:SetContext", {"value": "chrome"})
        self.command("WebDriver:SetTimeouts", {"script": script_timeout_ms})
        # A slow script must time out in the browser, not in the socket.
        self.socket.settimeout(script_timeout_ms / 1000 + 30)

    def script(self, source, *args):
        result = self.command("WebDriver:ExecuteScript",
                              {"script": source, "args": list(args)})
        return result.get("value") if isinstance(result, dict) else result

    def close(self):
        try:
            self.socket.close()
        except OSError:
            pass
