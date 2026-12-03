#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
host=${SSH_HOST:-ubuntu@43.155.99.113}
opts=(-i "${SSH_KEY:-$HOME/.ssh/id_aihehua}" -o IdentitiesOnly=yes -o BatchMode=yes)
revision=$(git rev-parse --short HEAD)
case "${1:-}" in
  '') npm --prefix services/server-vote/web ci
      npm --prefix services/server-vote/web run build
      node tools/cargo.mjs zigbuild --release --locked --target x86_64-unknown-linux-gnu.2.35 --manifest-path services/server-vote/Cargo.toml ;;
  --prebuilt) ;;
  *) echo '用法：bash infra/vote/deploy.sh [--prebuilt]' >&2; exit 2 ;;
esac

bin=services/server-vote/target/x86_64-unknown-linux-gnu/release/server-vote
test -x "$bin"
test -s services/server-vote/web/dist/index.html
stage=$(ssh "${opts[@]}" "$host" 'mktemp -d /tmp/xb-vote.XXXXXXXX')
cleanup() { ssh "${opts[@]}" "$host" "rm -rf -- '$stage'"; }
trap cleanup EXIT
scp -rq "${opts[@]}" "$bin" services/server-vote/web/dist services/server-vote/.env.example \
  infra/vote/{deliver.py,publish-daily.py,xiangban-vote.service.example} "$host:$stage/"

ssh "${opts[@]}" "$host" "sudo bash -se -- '$stage' '$revision'" <<'REMOTE'
set -euo pipefail
stage=$1
base=/srv/xiangban-vote
unit=xiangban-vote.service
id xb-vote >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin xb-vote
install -d -m 0755 "$base"
install -d -o xb-vote -g xb-vote -m 0750 "$base/data"
release=$(mktemp -d "$base/release-$2.XXXXXXXX")
chmod 755 "$release"
install -m 0755 "$stage/server-vote" "$release/app"
install -m 0644 "$stage/deliver.py" "$stage/publish-daily.py" "$release/"
install -d -m 0755 "$release/web"
cp -R "$stage/dist" "$release/web/dist"
chmod -R a+rX "$release/web"
if [[ ! -e "$base/.env" ]]; then
  (umask 077; sed "s/replace-with-random-64-char-hex/$(openssl rand -hex 32)/" "$stage/.env.example" > "$release/.env.new")
  mv "$release/.env.new" "$base/.env"
fi
install -m 0644 "$stage/xiangban-vote.service.example" "/etc/systemd/system/$unit"
systemctl daemon-reload
systemctl enable "$unit"
previous=$(readlink "$base/current" || true)
ln -s "$release" "$release/next"
mv -Tf "$release/next" "$base/current"
if systemctl restart "$unit" && curl -fsS --retry 5 --retry-all-errors --retry-delay 1 http://127.0.0.1:55028/health; then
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
