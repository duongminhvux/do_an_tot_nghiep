# Docker CPU và CUDA

## Cài trên máy mới

Cần Docker Desktop ở chế độ **Linux containers** (Windows/macOS), hoặc Docker
Engine + Compose v2 trên Linux. Launcher dùng Node.js LTS 22 hoặc 24; không cần
cài pnpm, Python, PostgreSQL, Redis, Ollama hay CUDA trực tiếp trên máy.
Nên cấp Docker ít nhất 12 GB RAM, khuyến nghị 16 GB và khoảng 25 GB ổ trống
cho bản đầy đủ CPU. Lần đầu cần Internet để tải image, thư viện và model nghe/nói.
Đây là mức khuyến nghị, không phải cam kết chạy trên mọi cấu hình phần cứng.

Từ thư mục chứa `docker-compose.yml`:

```sh
node scripts/docker-up.mjs --init --mode cpu --bootstrap-admin
```

Windows có thể dùng `powershell -ExecutionPolicy Bypass -File .\start.ps1 --mode cpu --bootstrap-admin`;
Linux/macOS dùng `sh ./start.sh --mode cpu --bootstrap-admin`.
Script tự tạo `.env` bằng secret ngẫu nhiên **khi file chưa tồn tại**. Không ghi đè
`.env`, mật khẩu hay volume cũ. Nếu đã tự sao chép `.env.example`, phải thay các
giá trị `CHANGE_...` trước khi dùng; `--init` không sửa file đó.

`--bootstrap-admin` là yêu cầu gán quyền rõ ràng, dùng cho lần cài đầu: tạo hoặc
giữ nguyên tài khoản `DEFAULT_ADMIN_EMAIL`, rồi gán vai trò SUPER_ADMIN đầu tiên.
Mật khẩu của tài khoản mới nằm ở `DEFAULT_ADMIN_PASSWORD` trong `.env` riêng;
không có mật khẩu dùng chung. Tài khoản đã tồn tại không bị đổi mật khẩu. Công cụ
từ chối bootstrap thêm một người nếu đã có SUPER_ADMIN khác đang hoạt động.
Không cần bật gửi email để dùng tài khoản khởi tạo này.

Sau khi thành công: người học `http://localhost:3000`, quản trị
`http://localhost:3001`, API `http://localhost:5000/api/health`.
Máy mới có database trống; code không bao gồm đề thi/media/database của máy khác.
Muốn giữ dữ liệu phải chuyển cả các database và kho media bằng luồng sao lưu/khôi phục.

Những lần sau chỉ cần:

```sh
node scripts/docker-up.mjs --mode cpu
node scripts/docker-up.mjs --mode cpu --check
```

Phải chạy trong thư mục repo chứa `scripts/docker-up.mjs`. Nếu đứng ở thư mục
cha thì `cd` vào repo trước. Với bản cài đã dùng Compose riêng, tiếp tục chọn
đúng file bằng `--compose-file PATH`; launcher từ chối đổi host PostgreSQL của
một project đang có để tránh mở nhầm database trống.
Sau khi khởi động thành công với cấu hình riêng, launcher nhớ lựa chọn trong
`.local/docker-installation.json` cho lần chạy mặc định kế tiếp. Có thể dùng
`node scripts/docker-up.mjs --no-build` để chạy lại bằng image đã build.

Launcher nhận cả `docker compose` và `docker-compose` v2, build trước khi start
để các worker dùng chung image có thể chạy trên máy chưa có image. Khi thiếu
Buildx và builder tích hợp trong Compose, launcher tạo Dockerfile tương thích trong `.tmp/docker/`, giữ nguyên
Dockerfile gốc và cache Torch/BuildKit trên máy hỗ trợ. `pnpm-lock.yaml` được dùng
với `--frozen-lockfile`; không tự chọn phiên bản thư viện mới khi build.
Migration chạy trước API; launcher đợi healthcheck hoàn tất rồi mới báo sẵn sàng.

Nếu trùng cổng, sửa `*_PUBLISHED_PORT`, `RABBITMQ_MANAGEMENT_PORT` trong `.env`.
PostgreSQL của bản Docker đầy đủ chỉ dùng mạng nội bộ Docker, không chiếm cổng
5432 của Windows/macOS/Linux. `PG_PUBLISHED_PORT` dành cho `compose.infra.yml`
khi backend chạy trực tiếp trên máy; đổi cổng đó nếu đã cài PostgreSQL riêng.
Nếu đổi cổng web/API, sửa đồng bộ `FRONTEND_URL`, `ADMIN_URL`,
`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_ARENA_SOCKET_URL`, `MEDIA_PUBLIC_BASE_URL`,
rồi chạy launcher để build lại frontend. Địa chỉ localhost chỉ dùng trên chính
máy đó; truy cập từ máy khác cần cấu hình hostname/IP, origin và bind phù hợp.

Để thử cài mới mà không đụng volume của bản đang dùng:

```sh
node scripts/docker-up.mjs --init --env-file .env.local --project-name vocalearn-demo --check
# Sửa các cổng/URL trong .env.local trước khi chạy song song với bản cũ.
node scripts/docker-up.mjs --env-file .env.local --project-name vocalearn-demo --bootstrap-admin
```

Các lệnh quản lý trực tiếp phải dùng cùng `--env-file` và `--project-name` nếu
đã chọn riêng. Xem log bằng `docker compose logs --tail=100`; dừng bằng
`docker compose stop`. Không dùng `down -v` để sửa lỗi: lệnh đó xóa dữ liệu volume.
Nếu launcher báo lỗi healthcheck, kiểm tra `docker compose ps -a` và log service
tương ứng; không xóa database hoặc đổi secret trên volume đang có.

CPU là chế độ cài mới mặc định, không yêu cầu NVIDIA. CUDA chỉ dành cho máy có
GPU NVIDIA tương thích và Docker hỗ trợ GPU. Windows/Linux x86-64 là môi trường
kiểm chứng; Apple Silicon/ARM64 chưa được kiểm chứng toàn bộ model Python. Có thể
thử `DOCKER_DEFAULT_PLATFORM=linux/amd64` với Docker Desktop có giả lập, chấp nhận
chạy chậm hơn. Không có đảm bảo CUDA trên macOS.

## Hai chế độ chạy

```powershell
# Web, Admin, API, PostgreSQL, Redis, RabbitMQ và TTS trên CPU.
node scripts/docker-up.mjs --mode cpu

# Các dịch vụ trên cùng ASR, Ollama và PDF AI. Chọn CPU/CUDA từ .env.
node scripts/docker-up.mjs --mode full

# Lần đầu cần dùng PDF AI hoặc phụ đề cần model chia câu:
node scripts/docker-up.mjs --mode full --pull-models
```

Hai chế độ dùng chung project, cấu hình và volume. Khi chuyển về CPU, launcher
dừng ASR, các tiến trình ASR nền và Ollama/PDF AI của chính project đó. Phụ đề
có dấu câu vẫn dùng được với trình nhập SRT/VTT, còn ASR và các tác vụ cần model
Qwen cần chế độ full. Build TTS/ASR CPU và CUDA có tag riêng. Dùng `--no-build`
khi image của chế độ đã chọn đã có sẵn.

Để chạy trực tiếp, đặt `KOKORO_DEVICE=cpu` hoặc `KOKORO_DEVICE=cuda` trong `.env` rồi chạy
`docker compose up -d --build`. Compose chọn đúng image Torch và cấp GPU NVIDIA cho cấu hình CUDA.
`TORCH_CUDA_VARIANT` mặc định là `cu126`. ASR và AI vẫn theo profile Compose của chúng.
Chế độ hạ tầng cho backend chạy trên máy dùng `compose.infra.yml` với cùng cách chọn TTS.

### CUDA trong chế độ full

Ví dụ bật GPU cho TTS và ASR:

```dotenv
ASR_DEVICE=cuda
ASR_COMPUTE_TYPE=float16
KOKORO_DEVICE=cuda
TORCH_VERSION=2.7.1
TORCH_CUDA_VARIANT=cu126
```

```powershell
node scripts/docker-up.mjs --mode full --check
node scripts/docker-up.mjs --mode full
```

Launcher đọc `KOKORO_DEVICE` và `ASR_DEVICE` để chọn cấu hình build và cấp GPU.
Có thể chọn CPU cho một trong hai service. Lệnh kiểm tra GPU bên trong Docker trước khi build.
Máy cần NVIDIA driver và Docker GPU support (Docker Desktop dùng WSL2 trên Windows,
NVIDIA Container Toolkit trên Linux). Không tự chuyển về CPU nếu GPU không hoạt động.

Các lệnh khác:

```powershell
# Tự chọn CPU/CUDA theo .env; cho phép cả hai device đều cpu.
pnpm dev:docker:auto
# Chỉ build/start riêng ASR; các service khác được giữ nguyên.
node scripts/docker-up.mjs --cuda asr-service
# Hạ tầng Docker khi Node/Next chạy trên host.
pnpm dev:infra:cuda
# Xem lệnh đã chọn, không build/chạy container.
node scripts/docker-up.mjs --cuda --dry-run
# Kiểm tra cấu hình Compose và GPU, chưa build/start service.
node scripts/docker-up.mjs --cuda --check
```

Nếu cần chạy cả ASR CUDA và AI bằng Docker Compose trực tiếp, bật các profile và thêm
override ASR. TTS vẫn lấy `KOKORO_DEVICE` từ `.env`.

```powershell
docker compose --profile asr --profile ai -f docker-compose.yml -f compose.asr-cuda.yml up -d --build
```

### Gán tên miền

Thêm `--domain` vào lệnh của chế độ đã chọn để bật Nginx edge. Khai báo tên máy
chủ và URL theo cấu hình truy cập thực tế, ví dụ với cổng edge mặc định trên máy:

```dotenv
WEB_HOSTS=localhost
ADMIN_HOSTS=admin.localhost
API_HOSTS=api.localhost
FRONTEND_URL=http://localhost:8080
ADMIN_URL=http://admin.localhost:8080
NEXT_PUBLIC_API_URL=http://api.localhost:8080/api
NEXT_PUBLIC_ARENA_SOCKET_URL=http://api.localhost:8080/arena
MEDIA_PUBLIC_BASE_URL=http://api.localhost:8080/media
CORS_ALLOWED_ORIGINS=http://localhost:8080,http://admin.localhost:8080
```

```powershell
node scripts/docker-up.mjs --mode cpu --domain
node scripts/docker-up.mjs --mode full --domain
```

Với tên miền công khai, trỏ DNS hoặc reverse proxy HTTPS về edge và đổi các URL
trên sang tên miền tương ứng. Nếu bật đăng nhập Google hoặc gửi link kích hoạt
quản trị, cập nhật thêm `GOOGLE_CALLBACK_URL` hoặc `ADMIN_WEB_URL`. Nếu dùng Cloudflare Tunnel, cấu hình Public
Hostnames hướng tới `http://edge:8080`, đặt `CLOUDFLARE_TUNNEL_TOKEN` trong `.env`
và dùng `--tunnel` thay cho `--domain`. Giữ `PUBLIC_BIND_ADDRESS=127.0.0.1`
khi tunnel hoặc reverse proxy trên cùng máy truy cập origin. Build lại frontend
khi đổi các URL `NEXT_PUBLIC_*`.

## Giữ cache PyTorch/CUDA

TTS cài Torch và TorchAudio cùng phiên bản vào layer riêng, trước `requirements.txt`
và code ứng dụng. Bộ cài kiểm tra phiên bản và biến thể `cpu`/`cu126` đã có; chỉ cài
khi thiếu hoặc khác bản. Sau khi cài dependency, build kiểm tra lại Torch và CUDA
runtime, tránh dependency kéo nhầm Torch CPU/CUDA hoặc nâng phiên bản ngoài ý muốn.
Không dùng `torch.cuda.is_available()` trong build vì GPU chỉ được cấp lúc chạy;
TTS kiểm tra điều này khi khởi động.

Cache pip của CPU/CUDA được tách riêng bằng BuildKit cache mounts. Sửa code không
cài lại Torch; sửa dependency khác cũng giữ layer Torch. Chuyển CPU ↔ CUDA dùng lại
layer đã build trước đó khi cache còn. Lần đầu của mỗi biến thể vẫn cần tải package.
Không xóa build cache (`docker builder prune`/`docker system prune`) nếu muốn giữ nó.
Cache nằm trong Docker builder, độc lập với PyTorch cài trên Windows/host.

ASR dùng faster-whisper/CTranslate2, không cần PyTorch. Image GPU chứa CUDA 12 và
cuDNN 9; cache package và volume model hiện có vẫn được dùng lại.

TTS cài sẵn pipeline ngôn ngữ `en_core_web_sm` 3.8.0 từ spaCy trong image và
kiểm tra tải pipeline ngay khi build. Đây là dependency cho Misaki; máy mới không
cần tự cài spaCy/model bằng tay. Các trọng số lớn Kokoro/Whisper vẫn tải lần đầu
vào volume model, không mất khi tạo lại container.

Kiểm tra sau khi khởi động:

```powershell
Invoke-RestMethod http://localhost:8001/health
Invoke-RestMethod http://localhost:8002/health
```

Kiểm thử lựa chọn thiết bị, bộ cài Torch và cấu hình Compose:

```powershell
node --test tests/docker-devices.mjs
python -m unittest discover -s services/tts-service -p test_install_torch.py
node --test tests/docker-compose-devices.mjs
```

Tài liệu tham chiếu: [Compose GPU](https://docs.docker.com/compose/how-tos/gpu-support/),
[Docker build cache](https://docs.docker.com/build/cache/optimize/),
[PyTorch 2.7.1 wheels](https://pytorch.org/get-started/previous-versions/),
[faster-whisper CUDA requirements](https://github.com/SYSTRAN/faster-whisper/tree/v1.1.1#gpu).
