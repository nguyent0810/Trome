# SPDX-License-Identifier: MPL-2.0
"""Start a packaged Trome headless and check that its own UI came up.

Usage: python smoke.py <path to floorp.exe> <path to the MAR's meta.json>

A release reaches users through the updater, so a package whose browser does
not start, or starts without Trome's sidebar, must not be published. Neither
must one whose IDs differ from meta.json: the update manifest is written from
it, and installed copies would download the same update again and again.
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time

PORT = 2828
START_TIMEOUT = 90
UI_TIMEOUT = 45

PROBE = """
const done = arguments[arguments.length - 1];
const { NoranekoConstants } = ChromeUtils.importESModule(
  "resource://noraneko/modules/NoranekoConstants.sys.mjs");
done({
  ids: {
    version: Services.appinfo.version,
    buildid: Services.appinfo.appBuildID,
    noraneko_version: NoranekoConstants.version2,
    noraneko_buildid: NoranekoConstants.buildID2,
  },
  panels: [...document.querySelectorAll(".panel-sidebar-panel")].map(e => e.id),
});
"""


class Marionette:
    def __init__(self, sock):
        self.sock, self.buffer, self.last_id = sock, b"", 0
        self._read()  # greeting

    def _receive(self):
        chunk = self.sock.recv(65536)
        if not chunk:
            raise ConnectionError("Trome closed the connection")
        self.buffer += chunk

    def _read(self):
        while b":" not in self.buffer:
            self._receive()
        size, self.buffer = self.buffer.split(b":", 1)
        while len(self.buffer) < int(size):
            self._receive()
        packet = self.buffer[: int(size)]
        self.buffer = self.buffer[int(size):]
        return json.loads(packet)

    def call(self, name, params):
        self.last_id += 1
        data = json.dumps([0, self.last_id, name, params]).encode()
        self.sock.sendall(str(len(data)).encode() + b":" + data)
        _, _, error, result = self._read()
        if error:
            raise RuntimeError(f"{name}: {error['message']}")
        return result


def connect(process):
    deadline = time.monotonic() + START_TIMEOUT
    while time.monotonic() < deadline:
        try:
            sock = socket.create_connection(("127.0.0.1", PORT), 2)
            sock.settimeout(60)
            return Marionette(sock)
        except OSError:
            time.sleep(0.5)
    raise TimeoutError(f"Trome did not start (exit code {process.poll()})")


def check(exe, meta):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        process = subprocess.Popen(
            [exe, "--headless", "--marionette", "--remote-allow-system-access",
             "--no-remote", "--profile", profile],
            env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"},
        )
        try:
            client = connect(process)
            client.call("WebDriver:NewSession", {})
            client.call("Marionette:SetContext", {"value": "chrome"})
            deadline = time.monotonic() + UI_TIMEOUT
            while True:
                state = client.call("WebDriver:ExecuteAsyncScript", {
                    "script": PROBE, "args": [], "sandbox": "system",
                })["value"]
                if "social-messenger" in state["panels"]:
                    break
                if time.monotonic() > deadline:
                    raise TimeoutError(f"No Trome sidebar: {state}")
                time.sleep(1)
            expected = {name: meta[name] for name in state["ids"]}
            if state["ids"] != expected:
                raise ValueError(f"IDs {state['ids']}, expected {expected}")
            print("Trome started:", state)
            client.call("Marionette:Quit", {"flags": ["eForceQuit"]})
            process.wait(30)
        finally:
            if process.poll() is None:
                process.kill()


if __name__ == "__main__":
    with open(sys.argv[2], encoding="utf-8") as file:
        check(sys.argv[1], json.load(file))
