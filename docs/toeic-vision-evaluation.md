# Đánh giá TOEIC Vision trước khi fine-tuning

Bộ đầu tiên: `.local/vision-holdout-20261211/`. Tất cả dữ liệu nằm ngoài luồng lưu câu hỏi; không gọi API lưu đề, database, migration hoặc dịch vụ câu hỏi.

## Mốc so sánh

`baseline/source.zip` lưu 41 file của pipeline trước khi xem kết quả trên bộ mới. `baseline/manifest.json` ghi SHA-256 từng file và Git HEAD. Working tree có những thay đổi chưa commit từ các lượt sửa trước, vì vậy Git HEAD một mình không đại diện cho phiên bản chạy thực tế. Snapshot không chứa `.env` hoặc khóa bí mật.

`runs/baseline/runtime.json` ghi model đã cài và digest, phiên bản Python và biến môi trường liên quan. `report.json` ghi context, token và thời gian từng phản hồi. Không tự tải model hoặc training trong quá trình đánh giá.

## Bộ dữ liệu và phạm vi nhãn

- 30 vùng tài liệu riêng từ PDF HAU Sample Test 2018 và TOEIC Hong Kong Examinee Handbook, chưa dùng ở các lượt sửa trước.
- 5 ảnh giảm chất lượng có chủ đích và 2 vùng ghép nhiều tài liệu: tổng cộng 37 trường hợp, không phải 37 tài liệu độc lập.
- Các biến thể giảm chất lượng được tạo bằng resize 55%, Gaussian blur 0.45, grayscale và JPEG quality 45; đây là mô phỏng scan, không thay thế đánh giá scan thực tế.
- Ảnh gốc được render từ PDF ở scale 2.7. `cases.json` có nguồn, số trang, tọa độ crop, hash ảnh/PDF, loại tài liệu và mốc nội dung/cấu trúc mong đợi.
- `references/*.native.txt` chỉ là text layer nguồn để đối chiếu, không phải bản JSON chuẩn đã duyệt.
- Nhãn được viết và đối chiếu nguồn trước inference. Các cách phân loại hợp lý nhưng mơ hồ được khai báo sẵn bằng `allowed_types`; không nới tiêu chí theo kết quả model.
- Nhãn hiện tại là **mốc kiểm tra đã đối chiếu**, chưa phải bản chép JSON đầy đủ để fine-tuning. Không dùng kết quả AI chưa duyệt làm đáp án chuẩn.

`excluded-sources.json` chặn hai PDF ETS/HAU đã dùng để điều chỉnh pipeline trước đây theo hash. `overlap-audit.json` kiểm tra chuỗi 15 từ giữa tài liệu mới và hai nguồn cũ. Một phần nhãn chung của mẫu khảo sát khách sạn trùng template cũ; tên khách, bình luận và vị trí dấu X được chấm theo nguồn mới. Không coi bộ này là kiểm tra ngoài miền toàn diện: chỉ có hai nguồn PDF và vẫn chứa các dạng TOEIC quen thuộc.

## Tách tập và chống lẫn dữ liệu

Phiên bản này chỉ có `test`. Mọi crop, cặp tài liệu và ảnh giảm chất lượng thuộc cùng PDF đều nằm chung tập. Công cụ từ chối nếu cùng source hash xuất hiện ở train và test/validation.

Sau lần chạy đầu, nếu dùng kết quả để sửa code hoặc prompt, các mẫu này trở thành dữ liệu hồi quy cho phiên bản tiếp theo. Muốn công bố chất lượng trên mẫu chưa xem, phải lấy tài liệu nguồn mới. Không xuất bộ này sang dữ liệu train.

`seal.json` khóa hash nhãn và danh sách loại trừ. Khi cần sửa lỗi nhãn, tạo phiên bản dữ liệu mới, lưu lý do và giữ báo cáo cũ. Không chỉnh nhãn sau khi xem output rồi ghi đè kết quả đầu tiên.

## Chạy lại có kiểm soát

Ví dụ trên PowerShell ở thư mục repository (đường dẫn Python/dependency tùy máy):

```powershell
$env:PYTHONPATH = "$PWD/.tmp/pdf-ai-test-deps"
$env:TESSDATA_PREFIX = "$PWD/.tmp/tessdata"
python scripts/toeic_vision_benchmark.py verify .local/vision-holdout-20261211
python scripts/toeic_vision_benchmark.py run .local/vision-holdout-20261211
```

`run` kiểm tra ảnh, PDF, nhãn và các file baseline, sau đó chạy lần lượt trên model local. Thư mục `runs/baseline` phải chưa tồn tại: không ghi đè hoặc tự chọn lần chạy tốt nhất. Để đánh giá phiên bản tiếp theo, tạo bản benchmark/run riêng và giữ nguyên kết quả gốc. Không xóa kết quả để chạy lại.

`verify` mặc định chỉ kiểm tra bộ dữ liệu đã khóa. Thêm `--baseline-code` nếu muốn kiểm tra mã hiện tại còn giống mốc gốc; sau khi sửa pipeline, phép kiểm tra mã gốc sẽ báo khác biệt đúng dự kiến.

Bản chạy đầy đủ sau sửa nằm ở `runs/pipeline-final/`, có snapshot và hash mã riêng. Các kiểm chứng bổ sung nằm ở `pipeline-followup` và `borders-final`; kết quả xác minh mới nhất được tổng hợp tại `runs/fixed-results-final/`, kèm provenance của từng mẫu và snapshot mã cuối. Có thể tổng hợp lại báo cáo mà giữ nguyên baseline:

```powershell
python scripts/toeic_vision_benchmark.py summarize .local/vision-holdout-20261211 --run-name pipeline-final
```

Pipeline mới dùng biểu diễn bảng gọn ở giao tiếp với model, rồi mở rộng về schema chung trước validation/Tiptap. Ô có định dạng trộn vẫn hỗ trợ biểu diễn rich text. Khung khảo sát được tách phần ma trận đánh giá khỏi các panel thông tin/bình luận theo hình học và dấu hiệu khảo sát. Nếu model dựng sai ô gộp, bước đọc lại có giới hạn dùng các hàng đo từ ảnh; annotation `r1`, `r2` bên lề ảnh đọc lại chỉ phục vụ căn hàng, không được coi là nội dung nguồn.

Kiểu `bordered` được giữ khi các hàng/ô khớp với lưới đường kẻ đo được từ ảnh. Bảng không có lưới nguồn khớp giữ kiểu hiện tại. Bộ cuối gồm 165 test pipeline Python, 8 test đánh giá và 15 test chuyển đổi/renderer.

Chỗ trống có số và timestamp hội thoại có kiểm tra độ đầy đủ riêng; nếu thiếu, pipeline đọc lại ảnh bằng schema gọn, không tự suy ra số hoặc điền đáp án. Các tiêu đề/nhãn tài liệu rõ ràng được ưu tiên hơn từ khóa xuất hiện trong phần nội dung. Phiên bản cache đã đổi để tránh lấy lại bản dựng cũ.

Để tạo lại báo cáo tổng hợp từ output đã có mà không chạy GPU:

```powershell
python scripts/toeic_vision_benchmark.py summarize .local/vision-holdout-20261211
node scripts/render-toeic-vision.mjs .local/vision-holdout-20261211/runs/baseline
python tests/test_toeic_vision_benchmark.py
```

Pipeline chỉ nhận ảnh nguồn và OCR/hints được tạo từ chính ảnh. Nhãn mong đợi chỉ dùng sau inference để chấm điểm.

## Đọc kết quả

- `runs/baseline/report.json`: output kiểm tra từng mẫu, thời gian và các phản hồi inference thành công.
- `evaluation.json`, `evaluation.md`: số mẫu lỗi theo nhóm, kết quả theo loại khó, median/p95 thời gian và số lần đọc lại.
- `rendered-preview.html`: bản dựng từ Tiptap JSON, đối chiếu ảnh nguồn và mốc chưa đạt.
- `inference.log`, `*.call-*.raw.json`: dấu vết lỗi, retry và phản hồi model. Phản hồi lỗi trước khi có response không được tính trong `successful_provider_calls`.

Một mẫu chỉ đạt nếu schema hợp lệ và tất cả kiểm tra được khai báo đều đạt. Văn bản thiếu chứa chữ số được đánh dấu thêm `numeric_checkpoints`, nhưng chỉ số này chưa phân biệt bỏ sót với đọc sai số. Các mốc không kiểm tra toàn bộ câu chữ, nội dung dư hoặc mọi thuộc tính trình bày. Không suy ra độ chính xác toàn văn từ tỷ lệ đạt mốc. Không tính CER/WER khi chưa có bản chép toàn văn đã duyệt.

Phép kiểm tra văn bản chuẩn hóa khoảng trắng nhưng vẫn so sánh chữ hoa và dấu câu. Ví dụ tiêu đề `Train Schedule` có thể không đạt mốc `TRAIN SCHEDULE` dù vẫn đủ từ. Phải đối chiếu ảnh/output để phân biệt lỗi mất thông tin với khác biệt cách trình bày, trước khi dùng số liệu để quyết định fine-tuning.

## Quyết định fine-tuning

Trước hết xem lỗi trên ảnh và raw JSON. Lỗi converter, thứ tự node hoặc chuẩn hóa xác định được nên sửa ở pipeline và kiểm tra hồi quy. Với lỗi đọc ảnh/ghép nội dung lặp lại ở nhiều nguồn dù ảnh đủ rõ, thu thập **nguồn train riêng**, duyệt JSON đầu ra đầy đủ rồi thử adapter LoRA trên model huấn luyện tương thích. Giữ validation/test theo PDF nguồn, và so sánh cả lỗi chữ/số, cấu trúc, thời gian và số lần đọc lại.

Chỉ thay model mặc định khi thử nghiệm có bằng chứng cải thiện trên tài liệu chưa dùng để điều chỉnh. Bộ checkpoint hiện tại và bản GGUF Ollama đang chạy không tự tạo thành một quy trình training.
