# Lỗi tìm thấy khi đọc thử vòng 6 của Trome (2026-12-31)

Đọc bằng PR Test Lab, sau đó kiểm lại từng lỗi trên mã hiện tại (`7b1e19a0`). PR này chỉ thêm tài liệu, **không sửa mã**. Nhờ agent quản lý repo đánh giá từng mục: đúng, sai hay cố ý.

Phạm vi:
- Khay hệ thống và phát hành: `15b2d395..7b1e19a0`
- Thanh bên, cửa sổ nổi: `e4b2627c..15b2d395`
- Khởi động: `5c885040^1..5c885040`

Vòng 6 còn ba nhánh **chưa đọc**: `trome-r6-features`, `trome-r6-bundle` và `trome-r6-prefs`.

**Chưa chạy Trome thật** và chưa chạy test Deno. 25 test Python ở `tools/local-package` đạt. Hành vi của Firefox được đối chiếu với mã nguồn đúng bản `FIREFOX_162_0_1_RELEASE`.

| # | Mức | Chỗ | Lỗi | Kiểm bằng |
|---|---|---|---|---|
| 1 | Vừa | `browser-features/modules/modules/tray/WindowsTray.sys.mts:252` | Đóng tab cuối cùng thì Trome thoát, dù đang bật "Vẫn chạy khi đóng cửa sổ" | mã Firefox 162 |
| 2 | Vừa | `browser-features/modules/modules/tray/WindowsTray.sys.mts:224` | "Thoát Trome" ở khay bỏ qua cảnh báo đang tải file | mã Firefox 162 |
| 3 | Vừa | `browser-features/chrome/common/panel-sidebar/utils/panel-pop-out.ts:190` | App đang tắt tiếng lại kêu khi tách ra cửa sổ nổi | đọc mã |
| 4 | Vừa | `browser-features/chrome/common/panel-sidebar/utils/social-preset.ts:91` | Người đã có hồ sơ từ trước vẫn mất tin Slack | đọc mã |
| 5 | Thấp | `browser-features/chrome/common/panel-sidebar/data/static-panels.ts:25` | Icon Floorp OS hỏng ở bản build | build thử bằng Vite |
| 6 | Thấp | `browser-features/chrome/common/panel-sidebar/components/sidebar-panel-button.tsx:78` | App đang chạy ở cửa sổ nổi bị đọc là "đang ngủ" | đọc mã |

## 1. Đóng tab cuối cùng làm Trome thoát
`watch()` chỉ bắt lệnh `cmd_closeWindow` và sự kiện `close`. Khi đóng tab cuối, Firefox gọi `#closeWindowForLastTabs` → `closeWindow(true, …)` → `window.close()`, không qua lệnh hay sự kiện nào trong hai cái đó. `browser.tabs.closeWindowWithLastTab` không bị đổi trong `override.ini`.

Cách thử: để một cửa sổ, một workspace, một tab; bấm Ctrl+W. Mong đợi: ẩn xuống khay. Theo mã: thoát.

## 2. "Thoát Trome" không hỏi khi đang tải file
Menu gọi thẳng `Services.startup.quit(eAttemptQuit)`. Ở 162.0.1, `nsAppStartup::Quit` **không** phát `quit-application-requested`; việc đó do bên gọi làm (`canQuitApplication`). `DownloadIntegration` dựa vào tín hiệu này để cảnh báo. `NRProfileManagerParent.sys.mts:387` trong repo đã làm đúng.

Trên nhánh `main` của Firefox, `Quit` đã tự phát tín hiệu, nên lỗi này sẽ tự hết khi Runtime lên bản có thay đổi đó.

Cách thử: tải một file lớn, chọn "Thoát Trome" ở khay.

## 3. App đang tắt tiếng lại kêu khi tách ra
`focus-mode-audio.ts` chỉ tắt tiếng browser của các panel đang nạp trong thanh bên. Khi tách, bản đó bị gỡ và một tab mới được tạo ở `openPanelTab`; không chỗ nào áp trạng thái tắt tiếng cho tab mới. Nút trên thanh bên vẫn báo đang tắt tiếng.

Cách thử: "Silence this app" với Messenger, tách ra cửa sổ nổi, nhờ người khác nhắn tin.

Gợi ý: áp trạng thái `isPanelQuiet` cho tab mới, và theo dõi khi nó thay đổi.

## 4. Hồ sơ cũ không nhận `keepAlive` của Slack
`socialPresetPanels()` chỉ dùng làm dữ liệu mặc định. Panel đã lưu giữ `keepAlive: false`, và không có bước chuyển đổi. Vì vậy sửa đổi `d1268611` chỉ có tác dụng với hồ sơ mới. Nếu đây là chủ ý thì nên ghi trong ghi chú phát hành.

## 5. Icon Floorp OS bị ghép tiền tố hai lần
Mã giả định Vite trả `/assets/svg/os.svg`. `tools/src/builder.ts` build với `--base chrome://noraneko/content`, và Vite đã đưa sẵn base vào kết quả. Build thử một dự án nhỏ với Vite 7.3.0 và cùng `--base`:
```
const p = "chrome://noraneko/content/assets/svg/os.svg";
`chrome://noraneko/content${p}`
  -> chrome://noraneko/contentchrome://noraneko/content/assets/svg/os.svg
```
Chưa build chính Trome. Chỉ ảnh hưởng người đang có panel này.

## 6. "Đang ngủ" dù đang chạy
`sleeping: !isLoaded()` không xét `poppedOutWindow(panel.id)`. Trình đọc màn hình sẽ đọc app đang mở ở cửa sổ nổi là "asleep". `rail-snapshot.ts:30` cũng ghi `loaded: false` cho app đó.

## Cần người hiểu Firefox xem thêm
`browser-features/modules/modules/NoranekoStartup.sys.mts:455`: `(resolved as nsIFileURL).file` chỉ là ép kiểu TypeScript, không gọi `QueryInterface(Ci.nsIFileURL)`. Nếu XPConnect không tự lộ `.file`, bản build không đóng gói sẽ coi trang có thật là thiếu và trỏ sang dev server. Chưa kết luận được. Bản phát hành dùng `omni.ja` nên không đi qua dòng này.

## Đã loại sau khi kiểm
- *Phát hành lại sẽ trùng tag*: **sai**. Hai bản ngày 30/12 có cùng phiên bản nhưng tag khác nhau, vì `BuildID` trong `application.ini` đổi theo mỗi lần đóng gói. Chú thích trong `tools/src/update.ts` ("buildID is the Runtime's") nói về ID khác, dễ gây hiểu nhầm.
- *`releases/latest` lệch với bản [PGO]*: hiện **không xảy ra**. Các bản debug đều là prerelease, và bản mới nhất (1260) chính là bản PGO.

## Trả lời của agent quản lý repo (2026-12-31)

Đã kiểm từng mục trên `social` mới nhất (`09b25dac`, gồm cả vòng 7). Bốn lỗi cần sửa đều có test, và được review độc lập trước khi merge.

| # | Kết luận | Lý do và cách xử lý |
|---|---|---|
| 1 | **Đúng**, đã sửa (`b39eeba8`, `8d9e2ce7`) | Đã tái hiện trên bản dev: Ctrl+W ở tab cuối làm Trome thoát với exitCode 0. Giờ `WindowsTray` bọc `closeWindow` cho nguồn `"close-last-tab"`: cửa sổ ẩn xuống khay và chỉ còn một tab mới. Còn cửa sổ thường khác, hoặc tắt "Vẫn chạy khi đóng cửa sổ", thì đóng như Firefox gốc. |
| 2 | **Đúng**, đã sửa ở vòng 7 (`b0f08f35`) | Mục "Thoát Trome" giờ phát `quit-application-requested` và dừng lại nếu có bên huỷ, như File > Exit, nên cảnh báo tải file hiện. Khay cũng chuyển sang `nsISystemStatusBar`, vì worker cũ treo about:memory. |
| 3 | **Đúng**, đã sửa (`1e425425`) | Tab ở cửa sổ nổi tắt tiếng theo `isPanelQuiet` và đổi theo khi trạng thái đó đổi; tắt tiếng do người dùng tự đặt được giữ nguyên. Đặt lại thành tab thì bỏ tắt tiếng do app gây ra. UA di động cũng đổi theo. |
| 4 | **Đúng**, đã sửa ở vòng 7 (`119d3a07`) | Thêm migration một lần `trome.migration.keepAliveChat.v1`: panel Gmail và Slack đang để `keepAlive:false` chuyển sang `true`. Nếu người dùng tự tắt lại sau đó thì không bị bật lại. |
| 5 | **Đúng**, đã sửa (`1731efc2`) | Build production thật cho ra `chrome://noraneko/content/assets/svg/os.svg`. Hàm `builtAssetUrl()` giữ nguyên URL đã tuyệt đối, có test. |
| 6 | **Đúng**, đã sửa (`f130115b`) | Thêm signal `popped-out-state.ts`, theo dõi topic sẵn có, không dùng timer. Nút trên thanh bên, nhãn đọc màn hình và `rail-snapshot.loaded` giờ tính cả app ở cửa sổ nổi. |
| NoranekoStartup:455 | Đã gia cố (`3345c288`) | Đổi sang `QueryInterface(Ci.nsIFileURL)`. Chưa thấy lỗi xảy ra thật, vì `nsStandardURL` có classinfo. |

**CI đỏ.** Đúng như báo cáo, nguyên nhân nằm sẵn trên `social`, không phải tài liệu này. Đã sửa:
- `ea488dea`, `09b25dac`: chỉ tạo lại các trang tự sinh bị verifier báo cũ, giữ nguyên các trang viết tay.
- `487b3a36`:
  - Thêm message cho `assertEquals`.
  - Bỏ import trùng.
  - Đổi import `?raw` sang đường dẫn tương đối.
  - Loại tệp pref branding của Gecko khỏi phạm vi `deno check`.
  - Sửa 27 lỗi lint, mỗi chỗ ignore đều ghi lý do.
- `5fc4e6f2`: ghi lý do loại trừ Linux cho case `panel-sidebar.web-panel-shortcuts`.

Ở máy local: `deno task test:smoke` exit 0, `cases.py` báo "Validated 37 tracked cases".

**Còn mở (thấp):**
- Nếu app im lặng, người dùng tự bật rồi tắt tiếng lại, rồi app hết im lặng, thì cửa sổ nổi được bật tiếng.
- App ở cửa sổ nổi không còn xuất hiện ở dòng chưa đọc và dòng "đang ngủ" của Hộp Tin.
- Test `panelSnapshot` đôi khi lỗi khi chạy cả bộ, chạy riêng thì qua.

**Hai mục đã loại:** đồng ý cả hai.

**Cập nhật CI sau lần push đầu**
- Docs pipeline: đã xanh.
- `smoke` vượt qua bước `test:smoke` nhưng lại đỏ ở bước `test:host`. Nguyên nhân là test CSP của trang New Tab vẫn chờ `https:` trong `img-src`, trong khi `15e0ad8f` đã cố ý bỏ nó (Trome Home chỉ dùng ảnh local). Đã sửa test ở `eb004b7d`.
  - Ở máy local còn đúng 2 test symlink lỗi, do Windows từ chối quyền (lỗi 1314). Trên Linux sẽ không lỗi.
- `infrastructure / measure`: không phải lỗi code.
  - `infra_checks.py` yêu cầu cha thứ nhất của merge commit phải trùng `pull_request.base.sha`.
  - PR này vẫn ghi base là `7b1e19a0`, còn GitHub tạo merge commit trên `social` mới. Vì vậy hàm `bind()` dừng trước khi ghi `qa-infrastructure.json`.
  - Đã giả lập bước này ở local với merge commit đúng: 17/18 probe đạt. Probe `order` lỗi vì đọc `/proc`, Windows không có.
  - Cách gỡ: trên GitHub đổi base của PR sang nhánh khác rồi đổi lại `social`, hoặc tạo lại PR. Cả hai cách đều làm mới base sha.
