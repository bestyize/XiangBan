#!/usr/bin/env bash
set -euo pipefail

# 相伴云端工具箱导航站（tools.xiangban.xyz）本地构建 + 同步至上海云服务器
# 遵守云服务器部署规范：100% 本地构建与自检，严禁在远端服务器执行构建。
#
# 用法示例：
#   SH_HOST=ubuntu@<上海机IP> SSH_KEY=~/.ssh/id_xxx ./infra/toolbox/deploy-web.sh
# 可选变量：
#   TOOLS_BASE_URL=https://res.xiangban.xyz/toolbox
#   REMOTE_DIR=/var/www/tools.xiangban.xyz
#   SSH_PORT=22

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP_DIR="${ROOT_DIR}/client/toolbox-web"
SH_HOST="${SH_HOST:-}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/tools.xiangban.xyz}"
SSH_PORT="${SSH_PORT:-22}"
SSH_KEY="${SSH_KEY:-}"
TOOLS_BASE_URL="${TOOLS_BASE_URL:-https://res.xiangban.xyz/toolbox}"

if [[ -z "${SH_HOST}" ]]; then
  echo "用法: SH_HOST=ubuntu@<上海机IP> [SSH_KEY=~/.ssh/id_xxx] [TOOLS_BASE_URL=https://res.xiangban.xyz/toolbox] $0" >&2
  exit 1
fi

if [[ "${SH_HOST}" != *@* ]]; then
  echo "SH_HOST 必须显式包含用户名，例如 ubuntu@1.2.3.4" >&2
  exit 1
fi

SSH_OPTS=(-p "${SSH_PORT}" -o BatchMode=yes)
if [[ -n "${SSH_KEY}" ]]; then
  SSH_OPTS+=(-i "${SSH_KEY}" -o IdentitiesOnly=yes)
fi

echo "==> [1/3] 本地构建并自检导航站 (${APP_DIR}, TOOLS_BASE_URL=${TOOLS_BASE_URL})"
(cd "${APP_DIR}" && TOOLS_BASE_URL="${TOOLS_BASE_URL}" npm test)

echo "==> [2/3] 确保上海机静态目录存在: ${SH_HOST}:${REMOTE_DIR}"
ssh "${SSH_OPTS[@]}" "${SH_HOST}" "sudo mkdir -p '${REMOTE_DIR}' && sudo chown -R \$(whoami):\$(whoami) '${REMOTE_DIR}'"

echo "==> [3/3] 同步本地 dist/ 产物至上海云服务器"
rsync -avz --delete -e "ssh ${SSH_OPTS[*]}" "${APP_DIR}/dist/" "${SH_HOST}:${REMOTE_DIR}/"

echo "✓ 导航站同步完成。请访问 https://tools.xiangban.xyz/ 验证（首次上线需先配置 DNS、Nginx 与 HTTPS 证书，见 infra/toolbox/README.md）"
