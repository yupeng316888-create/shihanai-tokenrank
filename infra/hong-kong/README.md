# 阿里云香港服务器独立部署说明

本服务设计为与 `shihanai.com`（视瀚AI）**完全物理隔离**的独立进程与数据库：

- **独立系统用户**：`tokenrank`（无法读写 `/srv/shihanai` 或 `/etc/shihanai`）
- **独立发布目录**：`/srv/tokenrank/releases/<timestamp>` -> `/srv/tokenrank/current`
- **独立配置**：`/etc/tokenrank/tokenrank.env`
- **独立数据库**：`/var/lib/shihanai-tokenrank/tokenrank.db`（Node 原生 SQLite WAL 模式，与 `shihanai.com` 数据库零共享）
- **独立端口**：`127.0.0.1:3100`
- **资源上限**：`MemoryMax=512M`、`CPUQuota=50%`
- **Nginx 挂载**：仅通过 `nginx-tokenrank.inc` 接管 `/tokenrank` 前缀，不修改 `shihanai-api.service` 的 `/` 或 `/assets/` 路由。

## 首次上线步骤（需在确认服务器信息后执行）

1. 上传打包产物并在香港服务器执行 `infra/hong-kong/install-release.sh <tarball>`。
2. 将迁移好的 `data/tokenrank.db` 复制到 `/var/lib/shihanai-tokenrank/tokenrank.db`（属主 `tokenrank:tokenrank`），重启 `shihanai-tokenrank`。
3. 将 `nginx-tokenrank.inc` 复制到 `/etc/nginx/snippets/shihanai-tokenrank.inc` 并在 `shihanai.conf` 的 HTTPS `server {}` 内 `include /etc/nginx/snippets/shihanai-tokenrank.inc;`。
4. 执行 `nginx -t && systemctl reload nginx`（无需重启 `shihanai-api.service`）。
5. 建议每日 cron 运行一次 `infra/hong-kong/backup-db.sh` 保留最近 14 份冷备。
