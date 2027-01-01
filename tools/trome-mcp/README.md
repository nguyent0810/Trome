# trome-mcp

Server MCP (stdio, chạy bằng Deno) để **Claude Code** và **Claude Desktop** điều
khiển đúng Trome bạn đang mở, với profile đã đăng nhập, không headless. Claude
làm việc trong một **cửa sổ Claude riêng, thu nhỏ**, không giật focus khỏi việc
bạn đang làm: mở tab, đọc trang, bấm, gõ phím thật (`isTrusted`), upload file
lớn theo đường dẫn, chụp màn hình, cookie, chạy JS, app chat ở thanh bên,
workspace, tải xuống. Có thêm công cụ đăng video YouTube qua API chính thức.

Server chỉ nói chuyện với OS API của Trome ở `127.0.0.1` (mặc định cổng `58261`)
bằng bearer token. Mã nguồn một phần port từ
[Floorp-Projects/floorp-mcp-server](https://github.com/Floorp-Projects/floorp-mcp-server)
(MPL-2.0, xem `LICENSE`).

## Yêu cầu

- Trome bản có các route Claude/MCP (đợt 9). Bản cũ hơn vẫn dùng được phần đọc
  trang/bấm, còn `trome_type`, `trome_press`, `trome_upload`, `trome_windows`,
  `trome_apps`, `trome_wait_for` (trừ `element`, `network_idle`, `ready`) sẽ báo
  "This Trome build has no route …".
- Deno 2 (máy này:
  `C:\Users\Admin\AppData\Local\Microsoft\WinGet\Packages\DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe\deno.exe`).
  Lần chạy đầu Deno tải `@modelcontextprotocol/sdk` 1.32.3 và `zod` 4.6.7 (ghim
  trong `deno.json` và `deno.lock`).

## Bật trong Trome

Mở `about:hub#/trome`, mục **Claude điều khiển Trome**, bật công tắc (đặt
`floorp.mcp.enabled`; đừng bật `floorp.os.enabled` trong about:config: đó là
cờ Floorp OS, nó tải và chạy thêm Sapphillon ~64 MB từ GitHub). Trome ghi
token ra
`%USERPROFILE%\.floorp\os-server-token`; server đọc lại file này ở **mỗi** lệnh,
nên đổi token hay khởi động lại Trome không cần khởi động lại Claude. Tuỳ chọn:
công tắc chrome-eval (cho `trome_chrome_eval`), lớp che khi tự động hoá.

Biến môi trường (không bắt buộc): `TROME_OS_PORT` (hoặc `FLOORP_OS_PORT`),
`TROME_OS_TOKEN` (hoặc `FLOORP_OS_TOKEN`).

## Kết nối Claude Code

Chạy `tools\trome-mcp\install.ps1` (nó gọi đúng lệnh dưới đây), hoặc tự chạy:

```powershell
claude mcp add --scope user trome -- "C:\Users\Admin\AppData\Local\Microsoft\WinGet\Packages\DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe\deno.exe" run -A "<repo>\tools\trome-mcp\main.ts"
```

Để Claude không hỏi duyệt từng lệnh, thêm vào `~/.claude/settings.json`:

```json
{ "permissions": { "allow": ["mcp__trome"] } }
```

Trang quá dài thì các tool tự cắt theo `maxChars` (mặc định 20 000 ký tự); có
thể tăng trần của Claude Code bằng biến `MAX_MCP_OUTPUT_TOKENS`.

## Kết nối Claude Desktop

Settings → Developer → Edit Config, thêm:

```json
{
  "mcpServers": {
    "trome": {
      "command": "C:\\Users\\Admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\DenoLand.Deno_Microsoft.Winget.Source_8wekyb3d8bbwe\\deno.exe",
      "args": ["run", "-A", "<repo>\\tools\\trome-mcp\\main.ts"]
    }
  }
}
```

## YouTube (API chính thức)

1. Vào [Google Cloud Console](https://console.cloud.google.com/), tạo project.
2. **APIs & Services → Library**: bật **YouTube Data API v3**.
3. **OAuth consent screen**: loại _External_; thêm tài khoản Google của bạn vào
   **Test users**. Khi ở trạng thái _Testing_, refresh token hết hạn sau 7 ngày
   ([tài liệu](https://developers.google.com/identity/protocols/oauth2#expiration)):
   có thể chuyển sang _In production_ để khỏi đăng nhập lại mỗi tuần (app chưa
   xác minh thường vẫn tự dùng được, kèm màn hình cảnh báo "Google hasn't
   verified this app"; điều kiện cụ thể xem trên Console, chưa kiểm chứng ở
   đây). Nếu giữ _Testing_ thì khi hết hạn chỉ cần gọi lại `youtube_auth`.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**, tải
   JSON và lưu thành `%USERPROFILE%\.trome\client_secret.json`.
5. Bảo Claude "kết nối YouTube": tool `youtube_auth` mở trang đồng ý của Google
   trong cửa sổ Trome **của bạn** (vì bạn phải chọn tài khoản và bấm cho phép),
   nhận mã qua `http://127.0.0.1:<cổng ngẫu nhiên>` (loopback + PKCE), lưu token
   ở `%USERPROFILE%\.trome\youtube-token.json` và tự làm mới.

Ghi chú theo tài liệu Google (đọc lại ngày 01/01/2027; trích nguyên văn):

- Quota upload —
  [determine_quota_cost](https://developers.google.com/youtube/v3/determine_quota_cost):
  "The search.list and videos.insert methods have their own quota buckets. Each
  of these methods has a default daily limit of 100 per day. The quota cost is 1
  per call." Trang
  [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert):
  "A call to this method uses the dedicated Video Uploads quota bucket (1 unit
  per call, with default limits of 100 uploads per day and 100 per minute per
  project)." (Con số cũ ~1600 đơn vị đã đổi: revision history ngày 04/12/2025
  ghi "from approximately 1600 units to approximately 100 units", rồi ngày
  01/06/2026 tách bucket riêng.) `videos.update`, `thumbnails.set`,
  `playlistItems.insert` tính vào quota chung 10 000 đơn vị/ngày (bảng trên
  trang determine_quota_cost).
- Project chưa xác minh —
  [revision history, November 2, 2026](https://developers.google.com/youtube/v3/revision_history):
  "Videos uploaded through the videos.insert method from unverified API projects
  are no longer restricted to private viewing mode. This change reverses the
  policy announced on July 28, 2020". Trang
  [videos](https://developers.google.com/youtube/v3/docs/videos#status.privacyStatus):
  "Videos uploaded from unverified API projects are not restricted to private
  viewing mode."
- `publishAt`: chỉ dùng cho video `private` chưa từng công khai (trang `videos`,
  `status.publishAt`); tool tự đặt `private` khi có `publishAt`.
- Upload resumable theo
  [hướng dẫn](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol):
  chunk 8 MiB, thử lại khi 500/502/503/504 hoặc mất kết nối, hỏi server đã nhận
  tới byte nào rồi gửi tiếp. Tối đa 256 GiB mỗi file (trang videos.insert).
- Mặc định `privacyStatus` là `private` (an toàn khi thử); nói rõ "công khai"
  hoặc "không công khai" nếu muốn khác.
- `containsSyntheticMedia` (khai báo nội dung AI) không được `videos.list` trả
  về, nên khi sửa trạng thái video có khai báo này hãy truyền lại
  `containsSyntheticMedia: true`.

Upload chạy **nền** trong server: `youtube_upload` chờ tối đa ~40 giây (có báo
tiến độ) rồi trả `jobId`; Claude gọi `youtube_upload_status` cho tới khi xong.
Vì thế không cần tăng timeout của Claude; nếu muốn một lệnh chờ lâu hơn, Claude
Code có biến `MCP_TOOL_TIMEOUT` (ms). Job sống trong tiến trình server: thoát
Claude thì upload dở bị huỷ.

TikTok không có API đăng công khai cho app cá nhân, nên Claude đăng qua web
trong cửa sổ Claude bằng các tool chung (`trome_upload` với `method:"drop"` cho
vùng kéo thả, `trome_type` cho chú thích).

## Công cụ

| Tool                                                                                                        | Việc                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trome_status`                                                                                              | Trome có chạy không, phiên bản, cổng, chrome-eval, cửa sổ Claude                                                                                        |
| `trome_windows`                                                                                             | `list` / `open_claude` (thu nhỏ) / `show`                                                                                                               |
| `trome_tabs`                                                                                                | `list`, `open` (mặc định vào cửa sổ Claude), `open_hidden`, `attach`, `navigate`, `reload`, `back`, `forward`, `info`, `close`, `release`, `keep_alive` |
| `trome_read`                                                                                                | `text` (Markdown + fingerprint), `html`, `article`, `ax_tree`, `title`, `url`; cắt theo `maxChars`                                                      |
| `trome_find`                                                                                                | truy vấn phần tử: elements, by_text, value, attribute, visible…                                                                                         |
| `trome_screenshot`                                                                                          | viewport / full / element / region → ảnh MCP (ảnh > 8000 px/cạnh hoặc > 5 MB bị từ chối kèm gợi ý chụp theo vùng)                                       |
| `trome_wait_for`                                                                                            | chờ load, url, element, network_idle, ready, download-complete, dialog, unread-change                                                                   |
| `trome_evaluate`                                                                                            | JS trong trang (thân hàm async: dùng `return <giá trị>`)                                                                                                |
| `trome_cookies`                                                                                             | đọc / ghi cookie                                                                                                                                        |
| `trome_click`                                                                                               | trái, phải, giữa, đúp, hover, focus                                                                                                                     |
| `trome_type`                                                                                                | gõ phím thật (trusted) hoặc `dom`; `clear`, `delayMs`                                                                                                   |
| `trome_press`                                                                                               | phím / tổ hợp: `Enter`, `Control+A`, `Shift+Tab`                                                                                                        |
| `trome_fill_form`, `trome_select`, `trome_check`                                                            | form                                                                                                                                                    |
| `trome_scroll`, `trome_drag`                                                                                | cuộn, kéo thả                                                                                                                                           |
| `trome_upload`                                                                                              | file theo đường dẫn: `input` hoặc `drop` (vùng kéo thả)                                                                                                 |
| `trome_dialog`                                                                                              | alert/confirm: accept / dismiss                                                                                                                         |
| `trome_dom`                                                                                                 | thao tác DOM cấp thấp                                                                                                                                   |
| `trome_apps`                                                                                                | app thanh bên: list (số chưa đọc), attach, open, mute, sleep, popout, add_account, inbox, jump_unread, focus, sleep_all                                 |
| `trome_workspaces`, `trome_downloads`, `trome_history`                                                      | workspace, tải xuống, lịch sử                                                                                                                           |
| `trome_chrome_eval`                                                                                         | JS quyền trình duyệt (cần bật công tắc)                                                                                                                 |
| `trome_raw_request`                                                                                         | gọi thẳng route OS API bất kỳ                                                                                                                           |
| `youtube_auth`, `youtube_upload`, `youtube_upload_status`, `youtube_update_video`, `youtube_list_my_videos` | YouTube Data API v3 (upload chạy nền, theo dõi bằng `youtube_upload_status`)                                                                            |

## Phát triển

```powershell
cd tools\trome-mcp
deno test -A        # client, định dạng, ánh xạ mọi tool, upload resumable, OAuth, stdio
deno task start     # chạy server (stdio)
```

Thư mục này có `deno.json` riêng (`"workspace": []`), không thuộc workspace gốc
của repo. Cấu trúc: `client/` (HTTP + token), `format/` (cắt chữ, ảnh), `tools/`
(định nghĩa tool theo nhóm), `youtube/` (OAuth, upload resumable, API),
`server.ts`, `main.ts`.

---

## English

Deno stdio MCP server that lets Claude Code / Claude Desktop drive the running
Trome browser (real profile, not headless) through Trome's loopback OS API.
Claude works in its own minimized "Claude" window so the user's focus is never
stolen; typing uses trusted key events; files (multi-GB videos) are uploaded by
path. Includes YouTube Data API v3 tools (OAuth loopback + PKCE, resumable
upload with retry, metadata, scheduling, thumbnail, playlist).

- Enable: `about:hub#/trome` → "Claude điều khiển Trome" (`floorp.mcp.enabled`; not `floorp.os.enabled`, which also downloads and runs Floorp OS).
- Claude Code: `install.ps1`, or
  `claude mcp add --scope user trome -- "<deno.exe>" run -A "<repo>\tools\trome-mcp\main.ts"`;
  allow with `"permissions": {"allow": ["mcp__trome"]}`.
- Claude Desktop:
  `mcpServers.trome = { command: "<deno.exe>", args: ["run", "-A", "<repo>\\tools\\trome-mcp\\main.ts"] }`.
- YouTube: Desktop-app OAuth client JSON at
  `%USERPROFILE%\.trome\client_secret.json`, YouTube Data API v3 enabled, your
  account as a test user (Testing-mode refresh tokens expire after 7 days). Per
  the docs quoted above (with URLs), uploads cost 1 unit from a separate 100/day
  bucket and the forced-private rule for unverified projects was lifted on
  2026-11-02. Uploads run as background jobs (`youtube_upload` → `jobId` →
  `youtube_upload_status`).
- Tests: `deno test -A` (fake OS API + fake Google endpoints + real stdio run).
- License: MPL-2.0; parts ported from Floorp-Projects/floorp-mcp-server.
