#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
app="$root/client/xiaoban-dev-web"
destination="${HK_HOST:-ubuntu@43.155.99.113}"
key="${SSH_KEY:-$HOME/.ssh/id_aihehua}"
release="$(date -u +%Y%m%dT%H%M%SZ)-$$"

if [[ ! "$destination" =~ ^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$ ]]; then
    printf 'HK_HOST 需要包含用户名，例如 ubuntu@43.155.99.113。\n' >&2
    exit 2
fi

ssh_options=(-i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10)
printf -v transport 'ssh -i %q -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10' "$key"

npm --prefix "$app" test
printf '在香港机建立发布暂存目录。\n'
staging="$(ssh "${ssh_options[@]}" "$destination" 'mktemp -d /tmp/xiaoban-dev.XXXXXXXX')"
if [[ ! "$staging" =~ ^/tmp/xiaoban-dev\.[a-zA-Z0-9]+$ ]]; then
    printf '远端未返回有效的暂存目录。\n' >&2
    exit 1
fi
cleanup() {
    ssh "${ssh_options[@]}" "$destination" "rm -rf -- '$staging'" || true
}
trap cleanup EXIT

printf '同步本地静态文件。\n'
rsync -az -e "$transport" "$app/dist/" "$destination:$staging/"
printf '核对暂存文件并切换站点版本。\n'
ssh "${ssh_options[@]}" "$destination" "bash -s -- '$staging' '$release'" <<'REMOTE'
set -euo pipefail
staging="$1"
release="$2"
root=/var/www/dev.xiaban.xyz
target="$root/releases/$release"
sudo -n test -s "$staging/index.html"
sudo -n test -s "$staging/llms.txt"
sudo -n test ! -e "$target"
sudo -n install -d -m 0755 "$target"
sudo -n cp -R "$staging/." "$target/"
sudo -n chown -R root:root "$target"
sudo -n chmod -R a+rX "$target"
sudo -n ln -s "releases/$release" "$root/next-$release"
sudo -n mv -Tf "$root/next-$release" "$root/current"
printf '开发者中心静态版本 %s 已切换。\n' "$release"
REMOTE
