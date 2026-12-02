# VocaLearn — PostgreSQL rebuild worktree

Chạy trên máy mới với Docker Desktop/Engine (Linux containers), Compose v2 và
Node.js LTS 22/24:

```sh
node scripts/docker-up.mjs --init --bootstrap-admin
```

Launcher tạo `.env` riêng với secret ngẫu nhiên nếu chưa có, build các image,
migrate database và chờ healthcheck. Quản trị: `http://localhost:3001`, người học:
`http://localhost:3000`. Tài khoản khởi tạo nằm trong các biến `DEFAULT_ADMIN_*`
của `.env`. Không ghi đè cấu hình hoặc mật khẩu cũ. Những lần sau bỏ `--init
--bootstrap-admin`. Xem [hướng dẫn Docker](DOCKER.md) để đổi cổng, bật GPU/AI,
khắc phục lỗi hoặc chuyển dữ liệu sang máy khác.

Eight isolated NestJS service roles, Next.js user/admin, PostgreSQL 17, Redis, RabbitMQ,
SeaweedFS, ASR and TTS. Root `.env` only. See [PostgreSQL workflows](docs/README_POSTGRES_V8.md) for workflows,
known limitations and a migration-readiness checklist.

Domain / Cloudflare Tunnel configuration: [infra/DEPLOYMENT.md](infra/DEPLOYMENT.md).
Current production assessment: [infra/PRODUCTION_REVIEW.md](infra/PRODUCTION_REVIEW.md).
