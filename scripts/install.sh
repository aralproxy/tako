#!/usr/bin/env bash
# Tako Panel — one-shot VPS installer (Docker based).
# Usage: curl -fsSL https://raw.githubusercontent.com/aralproxy/tako/main/scripts/install.sh | bash
set -euo pipefail

APP_DIR="${TAKO_DIR:-/opt/tako-panel}"
REPO="${TAKO_REPO:-https://github.com/aralproxy/tako.git}"
BRANCH="${TAKO_BRANCH:-main}"
PORT="${TAKO_PORT:-8080}"

say() { printf '\033[1;33m[tako]\033[0m %s\n' "$*"; }

if ! command -v docker >/dev/null 2>&1; then
  say "docker not found — installing it"
  curl -fsSL https://get.docker.com | sh
fi

if ! docker compose version >/dev/null 2>&1; then
  say "docker compose plugin is required (docker-compose-plugin)"
  exit 1
fi

if [ -d "$APP_DIR/.git" ]; then
  say "updating existing install in $APP_DIR"
  git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$APP_DIR" reset --hard "origin/$BRANCH"
else
  say "cloning $REPO into $APP_DIR"
  mkdir -p "$(dirname "$APP_DIR")"
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$APP_DIR"
fi

cd "$APP_DIR"

if [ ! -f .env ]; then
  PASSWORD="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
  cat > .env <<EOF
PORT=$PORT
DATA_DIR=/data
ADMIN_PASSWORD=$PASSWORD
CORE_MODE=native
PANEL_NAME=Tako
PUBLIC_BASE_URL=
EOF
  say "wrote .env with a generated admin password"
  say "admin password: $PASSWORD"
else
  say ".env already exists — keeping it"
fi

docker compose up -d --build
say "panel is starting on http://<server-ip>:$PORT"
say "log: docker compose -f $APP_DIR/docker-compose.yml logs -f"
