#!/bin/sh
set -eu

SERVER=""
ASSET_BASE=""
MEMBER_ID=""
API_KEY=""
GATEWAY_KEY=""
UPGRADE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --upgrade) UPGRADE=1; shift ;;
    --server) SERVER="$2"; shift 2 ;;
    --asset-base) ASSET_BASE="$2"; shift 2 ;;
    --member-id) MEMBER_ID="$2"; shift 2 ;;
    --api-key) API_KEY="$2"; shift 2 ;;
    --gateway-key) GATEWAY_KEY="$2"; shift 2 ;;
    *) echo "未知参数: $1" >&2; exit 1 ;;
  esac
done

if [ -z "$ASSET_BASE" ] || { [ "$UPGRADE" -eq 0 ] && { [ -z "$SERVER" ] || [ -z "$MEMBER_ID" ] || [ -z "$API_KEY" ] || [ -z "$GATEWAY_KEY" ]; }; }; then
  echo "接入参数不完整，请回到榜单重新复制专属命令。" >&2
  exit 1
fi

if [ "$UPGRADE" -eq 1 ]; then
  if [ ! -s "$HOME/.wenzhou-token-rank/config.json" ] && [ -s "$HOME/.local/share/wenzhou-token-rank/config.json" ]; then
    mkdir -p "$HOME/.wenzhou-token-rank"
    chmod 700 "$HOME/.wenzhou-token-rank"
    cp "$HOME/.local/share/wenzhou-token-rank/config.json" "$HOME/.wenzhou-token-rank/config.json"
    chmod 600 "$HOME/.wenzhou-token-rank/config.json"
    if [ -s "$HOME/.local/share/wenzhou-token-rank/sequence.json" ] && [ ! -s "$HOME/.wenzhou-token-rank/sequence.json" ]; then
      cp "$HOME/.local/share/wenzhou-token-rank/sequence.json" "$HOME/.wenzhou-token-rank/sequence.json"
      chmod 600 "$HOME/.wenzhou-token-rank/sequence.json"
    fi
  fi
  if [ ! -s "$HOME/.wenzhou-token-rank/config.json" ]; then
    echo "没有找到已接入账户，请在榜单使用原账户的专属接入命令。" >&2
    exit 1
  fi
fi

ASSET_BASE=${ASSET_BASE%/}

OS=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)
case "$OS" in darwin|linux) ;; *) echo "当前脚本仅支持 macOS / Linux" >&2; exit 1 ;; esac
case "$ARCH" in
  x86_64|amd64) ARCH="amd64" ;;
  arm64|aarch64) ARCH="arm64" ;;
  *) echo "暂不支持处理器: $ARCH" >&2; exit 1 ;;
esac

case "$OS-$ARCH" in
  darwin-amd64) COLLECTOR_SHA="__SHA_DARWIN_AMD64__" ;;
  darwin-arm64) COLLECTOR_SHA="__SHA_DARWIN_ARM64__" ;;
  linux-amd64) COLLECTOR_SHA="__SHA_LINUX_AMD64__" ;;
  linux-arm64) COLLECTOR_SHA="__SHA_LINUX_ARM64__" ;;
esac

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    sha256sum "$1" | awk '{print $1}'
  fi
}

INSTALL_DIR="$HOME/.wenzhou-token-rank/bin"
BINARY="$INSTALL_DIR/wzrank"
mkdir -p "$INSTALL_DIR"
echo "正在安装温州 Token Rank 独立采集器（v1.0.0）…"
BINARY_TMP="$BINARY.download.$$"
trap 'rm -f "$BINARY_TMP"' EXIT INT TERM
curl -fsSL "$ASSET_BASE/bin/wzrank-$OS-$ARCH" -o "$BINARY_TMP"
COLLECTOR_SIZE=$(wc -c < "$BINARY_TMP" | tr -d '[:space:]')
COLLECTOR_ACTUAL=$(sha256_file "$BINARY_TMP")
if [ "$COLLECTOR_SIZE" -lt 1000000 ]; then
  echo "采集器文件大小异常，安装已停止。" >&2
  exit 1
fi
case "$COLLECTOR_SHA" in
  __SHA_*) ;;
  *)
    if [ "$COLLECTOR_ACTUAL" != "$COLLECTOR_SHA" ]; then
      echo "采集器完整性校验失败，安装已停止。" >&2
      exit 1
    fi
    ;;
esac
chmod 700 "$BINARY_TMP"
mv -f "$BINARY_TMP" "$BINARY"

if [ "$UPGRADE" -eq 0 ]; then
  "$BINARY" connect --server "$SERVER" --member-id "$MEMBER_ID" --api-key "$API_KEY" --gateway-key "$GATEWAY_KEY"
elif [ -n "$SERVER" ] && [ -n "$GATEWAY_KEY" ]; then
  CUR_MEMBER=$(sed -n 's/.*"memberId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$HOME/.wenzhou-token-rank/config.json" | head -n 1)
  CUR_API=$(sed -n 's/.*"apiKey"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$HOME/.wenzhou-token-rank/config.json" | head -n 1)
  if [ -n "$CUR_MEMBER" ] && [ -n "$CUR_API" ]; then
    "$BINARY" connect --server "$SERVER" --member-id "$CUR_MEMBER" --api-key "$CUR_API" --gateway-key "$GATEWAY_KEY"
  else
    echo "未能读取现有账户配置，请在榜单使用原账户的专属接入命令。" >&2
    exit 1
  fi
else
  "$BINARY" status
fi

if [ "$OS" = "darwin" ]; then
  PLIST="$HOME/Library/LaunchAgents/com.wenzhou.tokenrank.plist"
  mkdir -p "$HOME/Library/LaunchAgents"
  {
    printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>'
    printf '%s\n' '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    printf '%s\n' '<plist version="1.0"><dict>'
    printf '%s\n' '<key>Label</key><string>com.wenzhou.tokenrank</string>'
    printf '<key>ProgramArguments</key><array><string>%s</string><string>upload</string></array>\n' "$BINARY"
    printf '%s\n' '<key>RunAtLoad</key><true/><key>StartInterval</key><integer>1800</integer>'
    printf '<key>StandardOutPath</key><string>%s</string>\n' "$HOME/.wenzhou-token-rank/agent.log"
    printf '<key>StandardErrorPath</key><string>%s</string>\n' "$HOME/.wenzhou-token-rank/agent.log"
    printf '%s\n' '</dict></plist>'
  } > "$PLIST"
  launchctl bootout "gui/$(id -u)" "$PLIST" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  launchctl kickstart -k "gui/$(id -u)/com.wenzhou.tokenrank" >/dev/null 2>&1 || true
else
  SERVICE_DIR="$HOME/.config/systemd/user"
  mkdir -p "$SERVICE_DIR"
  {
    echo '[Unit]'
    echo 'Description=Wenzhou Token Rank collector'
    echo '[Service]'
    echo 'Type=oneshot'
    printf 'ExecStart=%s upload\n' "$BINARY"
  } > "$SERVICE_DIR/wenzhou-token-rank.service"
  {
    echo '[Unit]'
    echo 'Description=Sync Wenzhou Token Rank every 30 minutes'
    echo '[Timer]'
    echo 'OnBootSec=2min'
    echo 'OnUnitActiveSec=30min'
    echo 'Persistent=true'
    echo '[Install]'
    echo 'WantedBy=timers.target'
  } > "$SERVICE_DIR/wenzhou-token-rank.timer"
  systemctl --user daemon-reload >/dev/null 2>&1 || true
  systemctl --user enable --now wenzhou-token-rank.timer >/dev/null 2>&1 || true
fi

"$BINARY" upload
trap - EXIT INT TERM
echo ""
echo "✓ 接入完成。以后每 30 分钟自动同步，无需每天填写。"
echo "  查看状态: $BINARY status"
