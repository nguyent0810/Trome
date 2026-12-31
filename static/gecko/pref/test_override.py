"""Run with python3 -m unittest discover -s static/gecko/pref -p test_override.py.

Requires Bash, sed and Node.js; evaluates generated preferences, not Gecko.
"""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parent
POLICIES = ROOT.parent / "distribution" / "policies.json"
# On Windows, a bare "bash" resolves to WSL's System32 bash before PATH; use
# the bash on PATH (Git Bash) so the fixture paths stay valid.
BASH = shutil.which("bash") or "bash"


class OverrideTests(unittest.TestCase):
    def run_fixture(self, ini, initial=""):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copy2(ROOT / "override.sh", root / "override.sh")
            (root / "override.ini").write_text(ini, encoding="utf-8")
            output = root / "firefox.js"
            output.write_text(initial, encoding="utf-8")
            outputs = []
            values = []
            for _ in range(3):
                subprocess.run(
                    [BASH, str(root / "override.sh"), str(output)],
                    check=True, capture_output=True, text=True,
                )
                outputs.append(output.read_text(encoding="utf-8"))
                result = subprocess.run(
                    ["node", "-e", """
const vm = require('node:vm');
const fs = require('node:fs');
const values = {};
const record = (name, value) => { values[name] = value; };
vm.runInNewContext(fs.readFileSync(process.argv[1], 'utf8'), {
  pref: record, lockPref: record,
});
console.log(JSON.stringify(values));
""", str(output)],
                    check=True, capture_output=True, text=True,
                )
                values.append(json.loads(result.stdout))
            self.assertEqual(outputs[0], outputs[1])
            self.assertEqual(outputs[1], outputs[2])
            return values[0]

    def test_repository_json_defaults(self):
        values = self.run_fixture((ROOT / "override.ini").read_text())
        self.assertEqual(json.loads(values["floorp.splitView.config"]), {
            "layout": "horizontal", "maxPanes": 4,
        })
        self.assertEqual(json.loads(values["floorp.splitView.paneSizes"]), {
            "flexRatios": [0.5, 0.5], "gridColRatio": 0.5, "gridRowRatio": 0.5,
        })
        self.assertEqual(json.loads(values["floorp.memory.idleReclaim"]), {
            "enabled": True, "idleThresholdSec": 300, "pollIntervalSec": 60,
            "minIntervalSec": 1800, "minResidentMB": 400,
            "reclaimOnGhostWindows": True,
        })
        self.assertEqual(json.loads(values["floorp.tabs.autoUnload"]), {
            "enabled": True, "mode": "balanced", "memoryThresholdMB": 0,
            "minInactiveMinutes": 10,
            "excludePatterns": [
                "zalo.me", "messenger.com", "mail.google.com",
                "web.whatsapp.com", "web.telegram.org", "app.slack.com",
            ],
        })

    def test_trome_defaults(self):
        values = self.run_fixture((ROOT / "override.ini").read_text())
        expected = {
            "sidebar.revamp": True,
            "sidebar.verticalTabs": True,
            "dom.security.https_first": True,
            "dom.security.https_only_mode": False,
            "browser.contentblocking.category": "standard",
            "browser.newtabpage.activity-stream.feeds.section.topstories": False,
            "browser.shell.checkDefaultBrowser": False,
            "datareporting.usage.uploadEnabled": False,
            "browser.newtabpage.activity-stream.asrouter.userprefs.cfr.features": False,
        }
        for name, value in expected.items():
            self.assertEqual(values.get(name), value, name)

    def test_r6_lighter_defaults(self):
        values = self.run_fixture((ROOT / "override.ini").read_text())
        expected = {
            # Firefox AI features off; Translations does not use the ML engine.
            "browser.ml.chat.enabled": False,
            "browser.ml.linkPreview.enabled": False,
            "browser.tabs.groups.smart.enabled": False,
            "browser.ml.enable": False,
            # Translations stays available on demand.
            "browser.translations.automaticallyPopup": False,
            "browser.sessionstore.interval": 30000,
            "browser.newtabpage.activity-stream.discoverystream.shortcuts"
            ".personalization.enabled": False,
            "browser.mini-window.enabled": True,
            "browser.tabs.notes.enabled": True,
        }
        for name, value in expected.items():
            self.assertEqual(values.get(name), value, name)
        # Never weakened: security and the on-demand translation feature.
        for name in ("browser.translations.enable", "fission.autostart",
                     "browser.safebrowsing.malware.enabled",
                     "browser.safebrowsing.phishing.enabled",
                     "security.sandbox.content.level", "app.update.auto"):
            self.assertNotIn(name, values, name)

    def test_each_pref_is_set_once(self):
        names = []
        for line in (ROOT / "override.ini").read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                names.append(line.split("=", 1)[0].strip().lstrip("@"))
        duplicates = sorted({name for name in names if names.count(name) > 1})
        self.assertEqual(duplicates, [])

    def test_bundled_policies_install_ublock(self):
        policies = json.loads(POLICIES.read_text(encoding="utf-8"))
        ublock = policies["policies"]["ExtensionSettings"]["uBlock0@raymondhill.net"]
        self.assertEqual(ublock["installation_mode"], "normal_installed")
        self.assertTrue(ublock["install_url"].startswith(
            "https://addons.mozilla.org/firefox/downloads/latest/"))

    def test_override_installs_bundled_policies(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "pref").mkdir()
            (root / "distribution").mkdir()
            shutil.copy2(ROOT / "override.sh", root / "pref" / "override.sh")
            (root / "pref" / "override.ini").write_text("a.b = 1\n")
            (root / "distribution" / "policies.json").write_text('{"policies":{}}')
            prefs = root / "app" / "browser" / "defaults" / "preferences"
            prefs.mkdir(parents=True)
            (prefs / "firefox.js").write_text("")
            for _ in range(2):
                subprocess.run(
                    [BASH, str(root / "pref" / "override.sh"),
                     str(prefs / "firefox.js")],
                    check=True, capture_output=True, text=True,
                )
            installed = root / "app" / "distribution" / "policies.json"
            self.assertEqual(installed.read_text(), '{"policies":{}}')

    def test_existing_preferences_and_replacement_metacharacters(self):
        ini = r'''test.json = "{\"key\":\"a&b|c\"}"
@test.locked = "{\"key\":1}"
test.path = "C:\\Temp\\file"
test.quote = "say "hello" today"
test.empty = ""
test.bool = true
test.number = 42'''
        expected = {
            "test.json": '{"key":"a&b|c"}',
            "test.locked": '{"key":1}',
            "test.path": r"C:\Temp\file",
            "test.quote": 'say "hello" today',
            "test.empty": "", "test.bool": True, "test.number": 42,
        }
        self.assertEqual(self.run_fixture(ini), expected)
        initial = '\n'.join(
            f'{"pref" if name == "test.locked" else "lockPref"}'
            f'("{name}", "old");' for name in expected
        ) + '\n'
        self.assertEqual(self.run_fixture(ini, initial), expected)


if __name__ == "__main__":
    unittest.main()
