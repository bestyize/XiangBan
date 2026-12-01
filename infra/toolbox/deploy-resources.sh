#!/usr/bin/env bash
set -euo pipefail

# 相伴云端工具箱 — 同步本地准备好的纯前端工具静态包至资源机（res.xiangban.xyz/toolbox/）
# 配合 ./infra/toolbox/fetch-tools.sh 使用。
#
# 用法示例：
#   RES_HOST=ubuntu@<资源机IP> SSH_KEY=~/.ssh/id_xxx ./infra/toolbox/deploy-resources.sh
# 仅增量同步单个工具（不删除其他工具）：
#   RES_HOST=ubuntu@<资源机IP> ONLY=photocraft ./infra/toolbox/deploy-resources.sh
# 可选变量：
#   SRC_DIR=infra/toolbox/dist
#   REMOTE_DIR=/var/www/res.xiangban.xyz/toolbox
#   SSH_PORT=22

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="${SRC_DIR:-${SCRIPT_DIR}/dist}"
RES_HOST="${RES_HOST:-}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/res.xiangban.xyz/toolbox}"
SSH_PORT="${SSH_PORT:-22}"
SSH_KEY="${SSH_KEY:-}"
ONLY="${ONLY:-}"

if [[ -z "${RES_HOST}" ]]; then
  echo "用法: RES_HOST=ubuntu@<资源机IP> [SSH_KEY=~/.ssh/id_xxx] [ONLY=photocraft] $0" >&2
  exit 1
fi

if [[ "${RES_HOST}" != *@* ]]; then
  echo "RES_HOST 必须显式包含用户名，例如 ubuntu@1.2.3.4" >&2
  exit 1
fi

if [[ ! -d "${SRC_DIR}" ]]; then
  echo "本地静态包目录不存在: ${SRC_DIR}，请先运行 ./infra/toolbox/fetch-tools.sh" >&2
  exit 1
fi

SSH_OPTS=(-p "${SSH_PORT}" -o BatchMode=yes)
if [[ -n "${SSH_KEY}" ]]; then
  SSH_OPTS+=(-i "${SSH_KEY}" -o IdentitiesOnly=yes)
fi

if [[ -n "${ONLY}" ]]; then
  IFS=',' read -r -a TARGETS <<< "${ONLY}"
  for tool in "${TARGETS[@]}"; do
    tool="$(echo "${tool}" | xargs)"
    if [[ ! -d "${SRC_DIR}/${tool}" ]]; then
      echo "跳过 ${tool}: 本地目录 ${SRC_DIR}/${tool} 不存在" >&2
      continue
    fi
    echo "==> 同步单个工具 [${tool}] -> ${RES_HOST}:${REMOTE_DIR}/${tool}/"
    ssh "${SSH_OPTS[@]}" "${RES_HOST}" "sudo mkdir -p '${REMOTE_DIR}/${tool}' && sudo chown -R \$(whoami):\$(whoami) '${REMOTE_DIR}/${tool}'"
    rsync -avz --delete -e "ssh ${SSH_OPTS[*]}" "${SRC_DIR}/${tool}/" "${RES_HOST}:${REMOTE_DIR}/${tool}/"
  done
else
  echo "==> 确保资源机根目录存在: ${RES_HOST}:${REMOTE_DIR}"
  ssh "${SSH_OPTS[@]}" "${RES_HOST}" "sudo mkdir -p '${REMOTE_DIR}' && sudo chown -R \$(whoami):\$(whoami) '${REMOTE_DIR}'"
  echo "==> 全量同步本地工具静态包 -> ${RES_HOST}:${REMOTE_DIR}/"
  rsync -avz --delete -e "ssh ${SSH_OPTS[*]}" "${SRC_DIR}/" "${RES_HOST}:${REMOTE_DIR}/"
fi

echo "✓ 资源机同步完成。请验证 https://res.xiangban.xyz/toolbox/<tool>/ 以及 WASM 工具的 COOP/COEP 响应头。"
