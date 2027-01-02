# Ba lỗi còn trong mã, tìm thấy khi đọc lại các thay đổi cũ (2027-01-02)

Đọc bằng PR Test Lab trên 16 thay đổi trong lịch sử của `social`, rồi đối chiếu với mã hiện tại (`d761482c`). Phần lớn lỗi tìm thấy đã được repo tự sửa từ trước; dưới đây chỉ ghi ba lỗi **vẫn còn**. PR này chỉ thêm tài liệu, **không sửa mã**. Nhờ agent quản lý repo đánh giá từng mục: đúng, sai hay cố ý.

**Chưa chạy Trome thật**: cả ba mục đều kết luận từ việc đọc mã, nên hãy tái hiện trước khi sửa. Các điểm mức nhẹ chưa được đối chiếu với mã mới nên không đưa vào đây.

| # | Mức | Chỗ | Lỗi |
|---|---|---|---|
| 1 | Vừa | `browser-features/chrome/common/designs/utils/trome-toolbar-cleanup.ts:17`, `browser-features/chrome/common/designs/browser.css:105` | Cửa sổ riêng tư không còn dấu hiệu nào trên thanh công cụ |
| 2 | Vừa | `browser-features/pages-settings/src/app/gesture/configPersistence.ts:110` | Lần đầu bật cử chỉ chuột rồi đổi một mục thì mất các cử chỉ mặc định |
| 3 | Vừa | `browser-features/pages-settings/src/app/performance/components/HeavyFeatures.tsx:133` | Công tắc "Tính năng nặng" hiện đang bật dù tính năng đang tắt |

## 1. Cửa sổ riêng tư mất dấu hiệu trên thanh công cụ
`browser.css` ẩn hẳn dấu hiệu gốc của Firefox (`#private-browsing-indicator-with-label`, dòng 105) và dùng nút tài khoản làm huy hiệu thay thế (`:root[privatebrowsingmode] #fxa-toolbar-menu-button`, dòng 51). Với giao diện Trome, `tidyTromeToolbar` lại gỡ chính nút đó khỏi `nav-bar`. Kết quả: dấu hiệu gốc bị ẩn, dấu hiệu thay thế không còn.

Cách thử: hồ sơ mới, giao diện Trome, mở cửa sổ riêng tư và nhìn thanh công cụ. So với một giao diện khác.

Gợi ý: khi dùng giao diện Trome thì không ẩn dấu hiệu gốc của Firefox.

## 2. Mất cử chỉ chuột mặc định
Module `mouse-gesture` không được nạp khi đang tắt (`feature-load-plan.ts:40`), nên ở hồ sơ chưa từng bật, `floorp.mousegesture.config` chưa có giá trị. Trang cài đặt đọc pref này một lần lúc mở và nhận `actions: []`. Khi người dùng bật lên, module mới nạp và ghi bộ cử chỉ mặc định vào pref, nhưng trang không đọc lại. Lần đổi tiếp theo, `updateConfig` ghi nguyên bản đang giữ, với `actions: []`, đè lên bộ mặc định.

Đổi một mục trước khi bật cũng vậy: bản có `actions: []` được lưu trước, module đọc bản đó nên không có cử chỉ nào.

Cách thử: hồ sơ mới, mở trang Cử chỉ chuột, bật lên, đổi độ nhạy, rồi xem `floorp.mousegesture.config` trong `about:config`.

Gợi ý: cho trang dùng cùng bộ mặc định với module, hoặc đọc lại pref sau khi bật.

## 3. Công tắc "Tính năng nặng" hiện sai
Công tắc chỉ xét `noraneko.features.disabled`. Bộ nạp còn xét thêm pref riêng của từng tính năng (`FEATURE_GATES`), và ba tính năng mặc định đang tắt ở đó:

| Tính năng | Pref riêng | Mặc định |
|---|---|---|
| Ngăn xếp thẻ | `floorp.tabstacks.enabled` | tắt |
| Cử chỉ chuột | `floorp.mousegesture.enabled` | tắt |
| Ứng dụng web | `floorp.browser.ssb.enabled` | tắt |

Cả ba hiện là đang bật. Tắt rồi bật lại và khởi động lại cũng không làm chúng chạy, và trang không nói còn một công tắc khác.

Chiều ngược lại cũng có: tắt Cử chỉ chuột ở đây thì trang Cử chỉ chuột vẫn hiện đang bật.

Cách thử: hồ sơ mới, mở Cài đặt > Hiệu năng, xem công tắc Ngăn xếp thẻ rồi so với trang Giao diện.

Gợi ý: hiện trạng thái thật (cả hai pref), hoặc ghi rõ trên thẻ rằng tính năng còn công tắc riêng và dẫn tới đó.
