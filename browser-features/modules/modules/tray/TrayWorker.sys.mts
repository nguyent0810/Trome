/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * ChromeWorker that owns the Windows notification-area icon.
 *
 * The icon reports clicks to a window procedure, here a js-ctypes callback.
 * On the main thread Windows may call it from inside Gecko's own message
 * pump, which crashes; this thread runs its own message loop from JS, where
 * such calls are safe. The loop blocks the worker, so WindowsTray.sys.mts
 * talks to it with Win32 messages (types.ts) and it answers with postMessage.
 */

import {
  type TrayWorkerEvent,
  type TrayWorkerInit,
  WM_TRAY_CLOSE,
  WM_TRAY_MENU,
} from "./types.ts";

// js-ctypes values are untyped, and ChromeWorker globals have no typings here.
// deno-lint-ignore no-explicit-any
type CType = any;
const scope = globalThis as unknown as {
  ctypes: CType;
  onmessage: ((event: MessageEvent<TrayWorkerInit>) => void) | null;
  postMessage(message: TrayWorkerEvent): void;
  close(): void;
};

const WM_NULL = 0x0000;
const WM_CONTEXTMENU = 0x007b;
const WM_LBUTTONUP = 0x0202;
const WM_RBUTTONUP = 0x0205;
const WM_ICON = 0x8001; // WM_APP + 1
const NIM_ADD = 0;
const NIM_DELETE = 2;
const NIF_MESSAGE_ICON_TIP = 0x1 | 0x2 | 0x4;
const TPM_RIGHTBUTTON_NONOTIFY_RETURNCMD = 0x2 | 0x80 | 0x100;

function run({ exePath, tooltip }: TrayWorkerInit): void {
  const { ctypes } = scope;
  const user32 = ctypes.open("user32.dll");
  const shell32 = ctypes.open("shell32.dll");
  const kernel32 = ctypes.open("kernel32.dll");
  const abi = ctypes.winapi_abi;
  const {
    voidptr_t: PTR,
    int32_t: INT,
    uint32_t: UINT,
    uintptr_t: WPARAM,
    intptr_t: LPARAM,
    char16_t: WCHAR,
  } = ctypes;
  const WSTR = WCHAR.ptr;

  const WNDPROC = ctypes.FunctionType(ctypes.stdcall_abi, LPARAM, [
    PTR,
    UINT,
    WPARAM,
    LPARAM,
  ]).ptr;
  const WNDCLASSW = new ctypes.StructType("WNDCLASSW", [
    { style: UINT },
    { lpfnWndProc: WNDPROC },
    { cbClsExtra: INT },
    { cbWndExtra: INT },
    { hInstance: PTR },
    { hIcon: PTR },
    { hCursor: PTR },
    { hbrBackground: PTR },
    { lpszMenuName: WSTR },
    { lpszClassName: WSTR },
  ]);
  const NOTIFYICONDATAW = new ctypes.StructType("NOTIFYICONDATAW", [
    { cbSize: UINT },
    { hWnd: PTR },
    { uID: UINT },
    { uFlags: UINT },
    { uCallbackMessage: UINT },
    { hIcon: PTR },
    { szTip: WCHAR.array(128) },
    { dwState: UINT },
    { dwStateMask: UINT },
    { szInfo: WCHAR.array(256) },
    { uVersion: UINT },
    { szInfoTitle: WCHAR.array(64) },
    { dwInfoFlags: UINT },
    { guidItem: UINT.array(4) },
    { hBalloonIcon: PTR },
  ]);
  const POINT = new ctypes.StructType("POINT", [{ x: INT }, { y: INT }]);
  const MSG = new ctypes.StructType("MSG", [
    { hwnd: PTR },
    { message: UINT },
    { wParam: WPARAM },
    { lParam: LPARAM },
    { time: UINT },
    { pt: POINT },
  ]);

  const u = (name: string, ...types: CType[]) =>
    user32.declare(name, abi, ...types);
  const GetModuleHandleW = kernel32.declare("GetModuleHandleW", abi, PTR, WSTR);
  const ExtractIconExW = shell32.declare(
    "ExtractIconExW",
    abi,
    UINT,
    WSTR,
    INT,
    PTR.ptr,
    PTR.ptr,
    UINT,
  );
  const Shell_NotifyIconW = shell32.declare(
    "Shell_NotifyIconW",
    abi,
    INT,
    UINT,
    NOTIFYICONDATAW.ptr,
  );
  const RegisterClassW = u("RegisterClassW", ctypes.uint16_t, WNDCLASSW.ptr);
  const UnregisterClassW = u("UnregisterClassW", INT, WSTR, PTR);
  const RegisterWindowMessageW = u("RegisterWindowMessageW", UINT, WSTR);
  // deno-fmt-ignore
  const CreateWindowExW = u(
    "CreateWindowExW", PTR, UINT, WSTR, WSTR, UINT,
    INT, INT, INT, INT, PTR, PTR, PTR, PTR,
  );
  const DestroyWindow = u("DestroyWindow", INT, PTR);
  const DefWindowProcW = u("DefWindowProcW", LPARAM, PTR, UINT, WPARAM, LPARAM);
  const GetMessageW = u("GetMessageW", INT, MSG.ptr, PTR, UINT, UINT);
  const DispatchMessageW = u("DispatchMessageW", LPARAM, MSG.ptr);
  const PostMessageW = u("PostMessageW", INT, PTR, UINT, WPARAM, LPARAM);
  const PostQuitMessage = u("PostQuitMessage", ctypes.void_t, INT);
  const SetForegroundWindow = u("SetForegroundWindow", INT, PTR);
  const GetCursorPos = u("GetCursorPos", INT, POINT.ptr);
  const TrackPopupMenuEx = u(
    "TrackPopupMenuEx",
    INT,
    PTR,
    UINT,
    INT,
    INT,
    PTR,
    PTR,
  );
  const DestroyIcon = u("DestroyIcon", INT, PTR);

  const instance = GetModuleHandleW(null);
  const className = WCHAR.array()("TromeTrayWindow");
  const taskbarCreated = RegisterWindowMessageW("TaskbarCreated");
  const data = NOTIFYICONDATAW();

  const showMenu = (hwnd: CType, menu: CType) => {
    let command = 0;
    try {
      const point = POINT();
      GetCursorPos(point.address());
      // Without a foreground owner the menu ignores clicks outside it.
      SetForegroundWindow(hwnd);
      command = TrackPopupMenuEx(
        menu,
        TPM_RIGHTBUTTON_NONOTIFY_RETURNCMD,
        point.x,
        point.y,
        hwnd,
        null,
      );
      PostMessageW(hwnd, WM_NULL, 0, 0);
    } finally {
      // The main thread frees the menu and accepts the next one on this.
      scope.postMessage({ type: "menu-closed", command });
    }
  };

  // Referenced until the loop ends: Windows calls it.
  const wndProc = WNDPROC(
    (hwnd: CType, message: number, wParam: CType, lParam: CType) => {
      switch (message) {
        case WM_ICON: {
          const mouse = Number(lParam.toString()) & 0xffff;
          if (mouse === WM_LBUTTONUP) {
            scope.postMessage({ type: "activate" });
          } else if (mouse === WM_RBUTTONUP || mouse === WM_CONTEXTMENU) {
            scope.postMessage({ type: "menu" });
          }
          return LPARAM(0);
        }
        case WM_TRAY_MENU:
          showMenu(hwnd, PTR(wParam));
          return LPARAM(0);
        case WM_TRAY_CLOSE:
          PostQuitMessage(0);
          return LPARAM(0);
        case taskbarCreated:
          // Explorer restarted and lost every icon.
          Shell_NotifyIconW(NIM_ADD, data.address());
          break;
      }
      return DefWindowProcW(hwnd, message, wParam, lParam);
    },
    null,
    LPARAM(0),
  );

  const windowClass = WNDCLASSW();
  windowClass.lpfnWndProc = wndProc;
  windowClass.hInstance = instance;
  windowClass.lpszClassName = className;
  if (!RegisterClassW(windowClass.address())) {
    throw new Error(`RegisterClassW failed: ${ctypes.winLastError}`);
  }
  // A hidden top-level window: message-only windows do not receive the
  // TaskbarCreated broadcast.
  // deno-fmt-ignore
  const hwnd = CreateWindowExW(
    0, className, "Trome tray", 0, 0, 0, 0, 0, null, null, instance, null,
  );
  if (hwnd.isNull()) {
    throw new Error(`CreateWindowExW failed: ${ctypes.winLastError}`);
  }

  const small = PTR.array(1)();
  ExtractIconExW(exePath, 0, null, small.addressOfElement(0), 1);
  data.cbSize = NOTIFYICONDATAW.size;
  data.hWnd = hwnd;
  data.uID = 1;
  data.uFlags = NIF_MESSAGE_ICON_TIP;
  data.uCallbackMessage = WM_ICON;
  data.hIcon = small[0];
  data.szTip = tooltip.slice(0, 127);

  try {
    if (!Shell_NotifyIconW(NIM_ADD, data.address())) {
      throw new Error("Shell_NotifyIconW failed");
    }
    scope.postMessage({
      type: "ready",
      hwnd: ctypes.cast(hwnd, WPARAM).value.toString(),
    });
    const message = MSG();
    while (GetMessageW(message.address(), null, 0, 0) > 0) {
      DispatchMessageW(message.address());
    }
  } finally {
    Shell_NotifyIconW(NIM_DELETE, data.address());
    if (!small[0].isNull()) DestroyIcon(small[0]);
    DestroyWindow(hwnd);
    UnregisterClassW(className, instance);
    user32.close();
    shell32.close();
    kernel32.close();
  }
}

scope.onmessage = (event) => {
  try {
    run(event.data);
  } catch (error) {
    scope.postMessage({ type: "failed", message: String(error) });
  }
  scope.close();
};
