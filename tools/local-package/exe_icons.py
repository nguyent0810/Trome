"""Put the Trome icons into the packaged Windows executables.

A local package is an artifact build: floorp.exe and private_browsing.exe
come prebuilt from the Floorp-Runtime release, so their embedded icons are
Floorp's even though --with-branding points at Trome. Windows shows the
icon embedded in the exe on the taskbar, the desktop and in shortcuts, so
this replaces those icon groups with the ones in the Trome branding folder.

It uses the Win32 resource-update API (kernel32 BeginUpdateResourceW), so no
extra tool is needed. Only tools/local-package/package-windows.sh runs it,
on dist/bin before `mach package`.

    python -I exe_icons.py <dist/bin> <branding dir>
"""

import struct
import sys
from pathlib import Path

RT_ICON = 3
RT_GROUP_ICON = 14
LANG_NEUTRAL = 0

# Icon group IDs from Floorp-Runtime: toolkit/xre/nsNativeAppSupportWin.h,
# browser/app/splash.rc and browser/app/pbproxy/pbproxy.rc.
EXE_ICON_GROUPS = {
    "floorp.exe": {
        1: "firefox.ico",  # IDI_APPICON
        2: "document.ico",  # IDI_DOCUMENT
        3: "newwindow.ico",  # IDI_NEWWINDOW
        4: "newtab.ico",  # IDI_NEWTAB
        5: "pbmode.ico",  # IDI_PBMODE
        6: "document_pdf.ico",  # IDI_DOCUMENT_PDF
        32512: "firefox.ico",  # IDI_APPLICATION
    },
    "private_browsing.exe": {
        1: "pbmode.ico",  # IDI_APPICON
    },
}

# Image IDs are allocated from here so they never clash with the IDs the
# compiled exe already uses (those are small consecutive numbers).
FIRST_NEW_IMAGE_ID = 20000


def parse_ico(data):
    """Split an .ico file into its images.

    Returns a list of (directory_entry_without_offset, image_bytes), where
    the entry is the 12-byte GRPICONDIRENTRY prefix (width, height, colors,
    reserved, planes, bit count, bytes in resource).
    """
    if len(data) < 6:
        raise ValueError("not an .ico file: too short")
    reserved, kind, count = struct.unpack_from("<HHH", data, 0)
    if reserved != 0 or kind != 1 or count == 0:
        raise ValueError("not an .ico file: bad header")
    images = []
    for index in range(count):
        offset = 6 + 16 * index
        if offset + 16 > len(data):
            raise ValueError("not an .ico file: truncated directory")
        (width, height, colors, res, planes, bits, size, image_offset) = (
            struct.unpack_from("<BBBBHHII", data, offset)
        )
        image = data[image_offset:image_offset + size]
        if len(image) != size:
            raise ValueError("not an .ico file: truncated image")
        entry = struct.pack("<BBBBHHI", width, height, colors, res, planes,
                            bits, size)
        images.append((entry, image))
    return images


def group_resource(images, first_id):
    """Build an RT_GROUP_ICON resource for images given IDs from first_id."""
    out = struct.pack("<HHH", 0, 1, len(images))
    for index, (entry, _image) in enumerate(images):
        out += entry + struct.pack("<H", first_id + index)
    return out


def plan_updates(groups, read_ico):
    """Return the resource writes for one exe as (type, id, bytes) tuples.

    groups maps an icon group ID to an .ico file name; read_ico(name) returns
    that file's bytes. Each group gets its own fresh image IDs.
    """
    writes = []
    next_id = FIRST_NEW_IMAGE_ID
    for group_id, ico_name in groups.items():
        images = parse_ico(read_ico(ico_name))
        for index, (_entry, image) in enumerate(images):
            writes.append((RT_ICON, next_id + index, image))
        writes.append((RT_GROUP_ICON, group_id,
                       group_resource(images, next_id)))
        next_id += len(images)
    return writes


def apply_updates(exe_path, writes):  # pragma: no cover - Windows only
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.BeginUpdateResourceW.restype = wintypes.HANDLE
    kernel32.BeginUpdateResourceW.argtypes = [wintypes.LPCWSTR, wintypes.BOOL]
    kernel32.UpdateResourceW.restype = wintypes.BOOL
    kernel32.UpdateResourceW.argtypes = [
        wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, wintypes.WORD,
        ctypes.c_void_p, wintypes.DWORD,
    ]
    kernel32.EndUpdateResourceW.restype = wintypes.BOOL
    kernel32.EndUpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.BOOL]

    handle = kernel32.BeginUpdateResourceW(str(exe_path), False)
    if not handle:
        raise OSError(ctypes.get_last_error(), f"cannot open {exe_path}")
    ok = False
    try:
        for res_type, res_id, data in writes:
            buffer = ctypes.create_string_buffer(data, len(data))
            if not kernel32.UpdateResourceW(handle, res_type, res_id,
                                            LANG_NEUTRAL, buffer, len(data)):
                raise OSError(ctypes.get_last_error(),
                              f"cannot write resource {res_type}/{res_id}")
        ok = True
    finally:
        if not kernel32.EndUpdateResourceW(handle, not ok) and ok:
            raise OSError(ctypes.get_last_error(), f"cannot save {exe_path}")


def brand_executables(bin_dir, branding_dir, apply=apply_updates):
    bin_dir, branding_dir = Path(bin_dir), Path(branding_dir)
    branded = []
    for exe_name, groups in EXE_ICON_GROUPS.items():
        exe = bin_dir / exe_name
        if not exe.is_file():
            continue
        writes = plan_updates(groups,
                              lambda name: (branding_dir / name).read_bytes())
        apply(exe, writes)
        branded.append(exe_name)
    if "floorp.exe" not in branded:
        raise FileNotFoundError(f"floorp.exe not found in {bin_dir}")
    return branded


def main(argv):
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[-1].strip(), file=sys.stderr)
        return 2
    branded = brand_executables(argv[1], argv[2])
    print("Trome icons set in: " + ", ".join(branded))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
