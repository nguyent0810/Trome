"""Tests for exe_icons.py: run with
    python -I -m unittest discover -s tools/local-package -p "test_*.py"
"""

import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import exe_icons  # noqa: E402

BRANDING = (Path(__file__).resolve().parents[2] / "static" / "gecko" /
            "branding" / "trome")


def make_ico(sizes):
    """An .ico whose images are fake payloads of the given byte sizes."""
    header = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    directory, payload = b"", b""
    for index, size in enumerate(sizes):
        directory += struct.pack("<BBBBHHII", 16 * (index + 1),
                                 16 * (index + 1), 0, 0, 1, 32, size, offset)
        payload += bytes([index + 1]) * size
        offset += size
    return header + directory + payload


class ParseIcoTest(unittest.TestCase):
    def test_splits_images_and_keeps_their_bytes(self):
        images = exe_icons.parse_ico(make_ico([10, 20]))
        self.assertEqual(len(images), 2)
        self.assertEqual(images[0][1], b"\x01" * 10)
        self.assertEqual(images[1][1], b"\x02" * 20)
        width, _h, _c, _r, _p, bits, size = struct.unpack("<BBBBHHI",
                                                          images[1][0])
        self.assertEqual((width, bits, size), (32, 32, 20))

    def test_rejects_non_ico(self):
        for bad in [b"", b"PNG.....", struct.pack("<HHH", 0, 2, 1)]:
            with self.assertRaises(ValueError):
                exe_icons.parse_ico(bad)

    def test_rejects_truncated_image(self):
        with self.assertRaises(ValueError):
            exe_icons.parse_ico(make_ico([10])[:-1])

    def test_real_trome_icons_parse(self):
        names = {n for g in exe_icons.EXE_ICON_GROUPS.values()
                 for n in g.values()}
        for name in names:
            with self.subTest(name=name):
                self.assertTrue(exe_icons.parse_ico((BRANDING / name)
                                                    .read_bytes()))


class PlanTest(unittest.TestCase):
    def test_each_group_gets_fresh_non_clashing_image_ids(self):
        icos = {"a.ico": make_ico([5, 6]), "b.ico": make_ico([7])}
        writes = exe_icons.plan_updates({1: "a.ico", 2: "b.ico"},
                                        icos.__getitem__)
        icons = [w for w in writes if w[0] == exe_icons.RT_ICON]
        groups = {w[1]: w[2] for w in writes
                  if w[0] == exe_icons.RT_GROUP_ICON}
        ids = [w[1] for w in icons]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertTrue(all(i >= exe_icons.FIRST_NEW_IMAGE_ID for i in ids))
        # Group 2 points at the image written for b.ico.
        count = struct.unpack_from("<H", groups[2], 4)[0]
        image_id = struct.unpack_from("<H", groups[2], 6 + 12)[0]
        self.assertEqual(count, 1)
        self.assertEqual(dict((w[1], w[2]) for w in icons)[image_id],
                         b"\x01" * 7)

    def test_group_resource_layout(self):
        images = exe_icons.parse_ico(make_ico([3, 4]))
        group = exe_icons.group_resource(images, 20000)
        self.assertEqual(len(group), 6 + 14 * 2)
        self.assertEqual(struct.unpack_from("<HHH", group, 0), (0, 1, 2))
        self.assertEqual(struct.unpack_from("<H", group, 6 + 12)[0], 20000)
        self.assertEqual(struct.unpack_from("<H", group, 6 + 14 + 12)[0],
                         20001)


class BrandExecutablesTest(unittest.TestCase):
    def test_brands_present_exes_and_requires_floorp_exe(self):
        with tempfile.TemporaryDirectory() as tmp:
            bin_dir = Path(tmp)
            (bin_dir / "floorp.exe").write_bytes(b"MZ")
            seen = {}
            branded = exe_icons.brand_executables(
                bin_dir, BRANDING,
                apply=lambda exe, writes: seen.setdefault(exe.name, writes))
            self.assertEqual(branded, ["floorp.exe"])
            groups = {w[1] for w in seen["floorp.exe"]
                      if w[0] == exe_icons.RT_GROUP_ICON}
            self.assertEqual(groups, {1, 2, 3, 4, 5, 6, 32512})

            (bin_dir / "floorp.exe").unlink()
            with self.assertRaises(FileNotFoundError):
                exe_icons.brand_executables(bin_dir, BRANDING,
                                            apply=lambda *_: None)


if __name__ == "__main__":
    unittest.main()
