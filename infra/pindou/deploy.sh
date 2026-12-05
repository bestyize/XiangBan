#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
host=${SSH_HOST:-ubuntu@43.155.99.113}
opts=(-i "${SSH_KEY:-$HOME/.ssh/id_aihehua}" -o IdentitiesOnly=yes -o BatchMode=yes)
revision=$(git rev-parse --short HEAD)
ts=$(date -u +%Y%m%d%H%M%S)-$revision

case "${1:-}" in
  '') node tools/cargo.mjs zigbuild --release --target x86_64-unknown-linux-gnu.2.35 --manifest-path services/server-pindou/Cargo.toml ;;
  --prebuilt) ;;
  *) echo '用法：bash infra/pindou/deploy.sh [--prebuilt]' >&2; exit 2 ;;
esac

bin=services/server-pindou/target/x86_64-unknown-linux-gnu/release/server-pindou
test -x "$bin"
test -s assets/game-prototypes/perler-beads/index.html

stage=$(ssh "${opts[@]}" "$host" 'mktemp -d /tmp/xb-pindou.XXXXXXXX')
cleanup() { ssh "${opts[@]}" "$host" "rm -rf -- '$stage'"; }
trap cleanup EXIT

stage_files=("$bin" assets/game-prototypes/perler-beads infra/pindou/xiangban-pindou.service.example)
if [[ -f services/server-pindou/.env.example ]]; then
  stage_files+=(services/server-pindou/.env.example)
fi
scp -rq "${opts[@]}" "${stage_files[@]}" "$host:$stage/"

ssh "${opts[@]}" "$host" "sudo bash -se -- '$stage' '$ts'" <<'REMOTE'
set -euo pipefail
stage=$1
ts=$2
base=/srv/xiangban-pindou
unit=xiangban-pindou.service
id xb-pindou >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin xb-pindou
install -d -m 0755 "$base" "$base/releases"
install -d -o xb-pindou -g xb-pindou -m 0750 "$base/data"
release="$base/releases/$ts"
install -d -m 0755 "$release"
install -m 0755 "$stage/server-pindou" "$release/app"
cp -R "$stage/perler-beads" "$release/web"
chmod -R a+rX "$release/web"
if [[ ! -e "$base/.env" ]]; then
  if [[ -f "$stage/.env.example" ]]; then
    (umask 077; sed "s/replace-with-random-64-char-hex/$(openssl rand -hex 32)/" "$stage/.env.example" > "$release/.env.new")
  else
    (umask 077; cat > "$release/.env.new" <<'ENV'
PINDOU_LISTEN_ADDR=127.0.0.1:55030
PINDOU_DATA_DIR=/srv/xiangban-pindou/data
PINDOU_WEB_DIR=/srv/xiangban-pindou/current/web
PINDOU_PUBLIC_BASE_URL=https://pindou.xiaban.xyz
PINDOU_ACCOUNT_ISSUER=https://account.xiangban.xyz
PINDOU_ACCOUNT_JWKS_URL=https://account.xiangban.xyz/.well-known/jwks.json
PINDOU_ACCOUNT_API_BASE=/account-api
PINDOU_ACCOUNT_CLIENT_ID=xiaban-web
PINDOU_ACCOUNT_EXTRA_CLIENTS=xiangban-web,xiaoban-web,xiaoban-desktop
RUST_LOG=server_pindou=info,tower_http=info
ENV
    )
  fi
  mv "$release/.env.new" "$base/.env"
fi
install -m 0644 "$stage/xiangban-pindou.service.example" "/etc/systemd/system/$unit"
systemctl daemon-reload
systemctl enable "$unit"
previous=$(readlink "$base/current" || true)
ln -s "$release" "$release/next"
mv -Tf "$release/next" "$base/current"
if systemctl restart "$unit" && curl -fsS --retry 5 --retry-all-errors --retry-delay 1 http://127.0.0.1:55030/health; then
  echo
  echo "已启用 $release"
else
  if [[ -n "$previous" ]]; then
    ln -s "$previous" "$release/restore"
    mv -Tf "$release/restore" "$base/current"
    systemctl restart "$unit"
  fi
  exit 1
fi
REMOTE
