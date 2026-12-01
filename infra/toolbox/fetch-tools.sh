#!/usr/bin/env bash
set -euo pipefail

# 相伴云端工具箱 — 本地准备 6 款纯前端开源工具静态包
# 所有下载、解压、构建与预压缩全部在本地完成，输出到 infra/toolbox/dist/<tool>/
# 然后再通过 ./infra/toolbox/deploy-resources.sh 同步到资源机，绝不在云服务器编译。
#
# 用法示例：
#   ./infra/toolbox/fetch-tools.sh                          # 准备全部 6 款工具
#   ONLY=photocraft,drawio ./infra/toolbox/fetch-tools.sh   # 仅更新指定工具
#   PRECOMPRESS=0 ./infra/toolbox/fetch-tools.sh            # 跳过 .gz/.br 预压缩

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${OUT_DIR:-${SCRIPT_DIR}/dist}"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/toolbox-fetch.XXXXXX")"
ONLY="${ONLY:-photocraft,vectorcraft,pdfcraft,cadcraft,drawio,excalidraw}"
PRECOMPRESS="${PRECOMPRESS:-1}"

trap 'rm -rf "${WORK_DIR}"' EXIT

mkdir -p "${OUT_DIR}"

has_cmd() {
  command -v "$1" >/dev/null 2>&1
}

for cmd in curl jq unzip tar; do
  if ! has_cmd "${cmd}"; then
    echo "缺少依赖命令: ${cmd}，请先在本地安装。" >&2
    exit 1
  fi
done

github_api() {
  local url="$1"
  if [[ -n "${GITHUB_TOKEN:-}" ]]; then
    curl -fsSL -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/vnd.github+json" "${url}"
  else
    curl -fsSL -H "Accept: application/vnd.github+json" "${url}"
  fi
}

# 解压 zip：如果 zip 内部只有一个顶层目录则自动剥离
extract_zip_clean() {
  local zip_file="$1"
  local target_dir="$2"
  local stage_dir="${WORK_DIR}/stage_$(basename "${target_dir}")"
  rm -rf "${stage_dir}" "${target_dir}"
  mkdir -p "${stage_dir}" "${target_dir}"
  unzip -q "${zip_file}" -d "${stage_dir}"

  local entries=()
  while IFS= read -r -d '' entry; do
    entries+=("${entry}")
  done < <(find "${stage_dir}" -mindepth 1 -maxdepth 1 -print0)

  if [[ "${#entries[@]}" -eq 1 && -d "${entries[0]}" ]]; then
    cp -a "${entries[0]}/." "${target_dir}/"
  else
    cp -a "${stage_dir}/." "${target_dir}/"
  fi
}

fetch_artcraft_web() {
  local id="$1"
  local repo="$2"
  echo "==> [${id}] 查询 ${repo} 最新 GitHub Release 中的 web (WASM) 静态包..."
  local release_json
  release_json="$(github_api "https://api.github.com/repos/${repo}/releases/latest")"
  local tag asset_url asset_name
  tag="$(printf '%s' "${release_json}" | jq -r '.tag_name // "unknown"')"
  asset_url="$(printf '%s' "${release_json}" | jq -r '.assets[] | select(.name | test("web.*\\.zip$"; "i")) | .browser_download_url' | head -n 1)"
  asset_name="$(printf '%s' "${release_json}" | jq -r '.assets[] | select(.name | test("web.*\\.zip$"; "i")) | .name' | head -n 1)"

  if [[ -z "${asset_url}" ]]; then
    echo "⚠️  [${id}] 最新 Release (${tag}) 未找到 *-web*.zip 预编译包，请查看 https://github.com/${repo}/releases 或本地从源码编译 WASM 后放入 ${OUT_DIR}/${id}/" >&2
    return 0
  fi

  echo "    下载 ${asset_name} (${tag})..."
  local zip_path="${WORK_DIR}/${asset_name}"
  curl -fL --progress-bar "${asset_url}" -o "${zip_path}"
  extract_zip_clean "${zip_path}" "${OUT_DIR}/${id}"
  # 部分上游分片包（如 photocraft）主 JS 位于 app/ 下并相对导入 ./snippets/...，但 zip 仅在根目录带了 snippets/
  if [[ -d "${OUT_DIR}/${id}/app" && -d "${OUT_DIR}/${id}/snippets" && ! -d "${OUT_DIR}/${id}/app/snippets" ]]; then
    cp -a "${OUT_DIR}/${id}/snippets" "${OUT_DIR}/${id}/app/snippets"
  fi
  # 部署默认简体中文：仅当用户未显式设置过 interface.language 时预设为 zh-hans，不覆盖后续手动切换
  if [[ "${id}" == "photocraft" && -f "${OUT_DIR}/${id}/index.html" ]]; then
    inject_photocraft_default_lang "${OUT_DIR}/${id}/index.html"
  fi
  if [[ -f "${OUT_DIR}/${id}/index.html" ]]; then
    inject_iframe_file_compat "${OUT_DIR}/${id}"
  fi
  echo "✓ [${id}] 已就绪 -> ${OUT_DIR}/${id}/"
}

inject_iframe_file_compat() {
  local tool_dir="$1"
  local html_file="${tool_dir}/index.html"
  [[ -f "${html_file}" ]] || return 0
  python3 - "$tool_dir" <<'PY'
import hashlib
import os
import re
import sys

tool_dir = sys.argv[1]
html_path = os.path.join(tool_dir, "index.html")
text = open(html_path, "r", encoding="utf-8").read()
marker = "/* xiangban-iframe-file-compat */"

if marker not in text:
    snippet = (
        "<script>\n"
        f"{marker}\n"
        "(function () {\n"
        "  var isCrossOriginFrame = false;\n"
        "  try {\n"
        "    isCrossOriginFrame = window.self !== window.top && !window.top.location.hostname;\n"
        "  } catch (_) {\n"
        "    isCrossOriginFrame = true;\n"
        "  }\n"
        "  if (!isCrossOriginFrame) return;\n"
        "  ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker'].forEach(function (api) {\n"
        "    [window, typeof Window !== 'undefined' ? Window.prototype : null].forEach(function (obj) {\n"
        "      if (!obj) return;\n"
        "      try { delete obj[api]; } catch (_) {}\n"
        "      if (api in obj) {\n"
        "        try {\n"
        "          Object.defineProperty(obj, api, { value: undefined, writable: true, configurable: true });\n"
        "        } catch (_) {\n"
        "          try { obj[api] = undefined; } catch (_) {}\n"
        "        }\n"
        "      }\n"
        "    });\n"
        "  });\n"
        "  try {\n"
        "    if (typeof HTMLInputElement !== 'undefined' && HTMLInputElement.prototype && typeof HTMLInputElement.prototype.showPicker === 'function') {\n"
        "      var origShowPicker = HTMLInputElement.prototype.showPicker;\n"
        "      HTMLInputElement.prototype.showPicker = function () {\n"
        "        if (this && this.type === 'file') {\n"
        "          this.click();\n"
        "          return;\n"
        "        }\n"
        "        try {\n"
        "          return origShowPicker.apply(this, arguments);\n"
        "        } catch (err) {\n"
        "          if (this && this.type === 'file') {\n"
        "            this.click();\n"
        "            return;\n"
        "          }\n"
        "          throw err;\n"
        "        }\n"
        "      };\n"
        "    }\n"
        "  } catch (_) {}\n"
        "})();\n"
        "</script>\n"
    )
    m = re.search(r"<head[^>]*>", text, flags=re.IGNORECASE)
    if m:
        pos = m.end()
        text = text[:pos] + "\n" + snippet + text[pos:]
    else:
        text = snippet + text
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(text)

md5_hex = hashlib.md5(open(html_path, "rb").read()).hexdigest()

for sw_name in ("service-worker.js", "sw.js"):
    sw_path = os.path.join(tool_dir, sw_name)
    if not os.path.isfile(sw_path):
        continue
    sw_text = open(sw_path, "r", encoding="utf-8").read()
    new_sw_text = re.sub(
        r'((?:"url"|url)\s*:\s*"index\.html"\s*,\s*(?:"revision"|revision)\s*:\s*")([0-9a-f]{32})((?:-[^"]*)?")',
        rf"\g<1>{md5_hex}\g<3>",
        sw_text,
        count=1,
    )
    if new_sw_text != sw_text:
        with open(sw_path, "w", encoding="utf-8") as f:
            f.write(new_sw_text)
PY
}

inject_photocraft_default_lang() {
  local html_file="$1"
  python3 - "$html_file" <<'PY'
import sys
path = sys.argv[1]
text = open(path, "r", encoding="utf-8").read()
marker = "/* xiangban-default-zh-hans */"
if marker in text:
    sys.exit(0)
snippet = (
    "<script>\n"
    f"{marker}\n"
    "(function () {\n"
    "  try {\n"
    "    var k = 'photocraft.preferences';\n"
    "    var raw = localStorage.getItem(k);\n"
    "    var p = raw ? JSON.parse(raw) : {};\n"
    "    if (!p || typeof p !== 'object' || Array.isArray(p)) p = {};\n"
    "    if (!p.interface || typeof p.interface !== 'object' || Array.isArray(p.interface)) p.interface = {};\n"
    "    if (!p.interface.language) {\n"
    "      p.interface.language = 'zh-hans';\n"
    "      localStorage.setItem(k, JSON.stringify(p));\n"
    "    }\n"
    "  } catch (_) {}\n"
    "})();\n"
    "</script>\n"
)
target = '<script type="module">'
assert target in text, "module script tag not found"
open(path, "w", encoding="utf-8").write(text.replace(target, snippet + target, 1))
PY
}

fetch_drawio() {
  echo "==> [drawio] 下载 jgraph/drawio 最新版本并提取纯静态离线前端 (src/main/webapp)..."
  local release_json tag tarball_url
  release_json="$(github_api "https://api.github.com/repos/jgraph/drawio/releases/latest")"
  tag="$(printf '%s' "${release_json}" | jq -r '.tag_name')"
  tarball_url="$(printf '%s' "${release_json}" | jq -r '.tarball_url')"

  local tgz="${WORK_DIR}/drawio.tar.gz"
  local stage="${WORK_DIR}/drawio_src"
  mkdir -p "${stage}"
  curl -fL --progress-bar "${tarball_url}" -o "${tgz}"
  tar -xzf "${tgz}" -C "${stage}"

  local webapp_dir
  webapp_dir="$(find "${stage}" -maxdepth 4 -type d -path '*/src/main/webapp' | head -n 1)"
  if [[ -z "${webapp_dir}" ]]; then
    echo "错误: 未能在 drawio (${tag}) 包中找到 src/main/webapp" >&2
    return 1
  fi

  rm -rf "${OUT_DIR}/drawio"
  mkdir -p "${OUT_DIR}/drawio"
  cp -a "${webapp_dir}/." "${OUT_DIR}/drawio/"
  inject_iframe_file_compat "${OUT_DIR}/drawio"
  echo "✓ [drawio] (${tag}) 纯静态包已就绪 -> ${OUT_DIR}/drawio/"
}

fetch_excalidraw() {
  local base_path="${EXCALIDRAW_BASE:-/toolbox/excalidraw/}"
  echo "==> [excalidraw] 本地拉取并构建 Excalidraw 静态前端 (base=${base_path})..."
  if ! has_cmd git || ! has_cmd node; then
    echo "⚠️  [excalidraw] 需要本地安装 git 与 node (及 yarn/npm)，已跳过。" >&2
    return 0
  fi

  local repo_dir="${WORK_DIR}/excalidraw"
  git clone --depth 1 https://github.com/excalidraw/excalidraw.git "${repo_dir}"

  local yarn_runner=()
  if has_cmd yarn; then
    yarn_runner=(yarn)
  elif has_cmd npx; then
    yarn_runner=(npx --yes yarn)
  else
    echo "⚠️  [excalidraw] 未检测到 yarn 或 npx，跳过自动构建。" >&2
    return 0
  fi

  local yarn_extra=()
  if [[ -n "${YARN_REGISTRY:-}" ]]; then
    yarn_extra+=(--registry="${YARN_REGISTRY}")
  fi

  (
    cd "${repo_dir}"
    "${yarn_runner[@]}" install --frozen-lockfile --network-timeout 60000 "${yarn_extra[@]}" || \
      "${yarn_runner[@]}" install --network-timeout 60000 "${yarn_extra[@]}"
    VITE_APP_DISABLE_TRACKING=true PUBLIC_URL="${base_path}" "${yarn_runner[@]}" --cwd ./excalidraw-app build:app:docker --base="${base_path}" || \
      (cd excalidraw-app && npx vite build --base="${base_path}")
  )

  local build_dir="${repo_dir}/excalidraw-app/build"
  if [[ ! -d "${build_dir}" ]]; then
    build_dir="${repo_dir}/excalidraw-app/dist"
  fi
  if [[ ! -d "${build_dir}" ]]; then
    echo "错误: 未找到 Excalidraw 构建输出目录" >&2
    return 1
  fi

  rm -rf "${OUT_DIR}/excalidraw"
  mkdir -p "${OUT_DIR}/excalidraw"
  cp -a "${build_dir}/." "${OUT_DIR}/excalidraw/"
  inject_iframe_file_compat "${OUT_DIR}/excalidraw"
  echo "✓ [excalidraw] 纯静态包已就绪 -> ${OUT_DIR}/excalidraw/"
}

precompress_dir() {
  local dir="$1"
  [[ -d "${dir}" ]] || return 0
  echo "==> 为 ${dir} 生成静态预压缩文件 (.gz / .br)..."
  find "${dir}" -type f \( -name '*.wasm' -o -name '*.js' -o -name '*.mjs' -o -name '*.css' -o -name '*.svg' -o -name '*.json' -o -name '*.xml' \) | while IFS= read -r file; do
    gzip -9 -kf "${file}"
    if has_cmd brotli; then
      brotli -9 -kf "${file}"
    fi
  done
}

IFS=',' read -r -a TARGETS <<< "${ONLY}"
for item in "${TARGETS[@]}"; do
  item="$(echo "${item}" | xargs)"
  case "${item}" in
    photocraft)  fetch_artcraft_web "photocraft"  "storytold/photocraft" ;;
    vectorcraft) fetch_artcraft_web "vectorcraft" "storytold/vectorcraft" ;;
    pdfcraft)    fetch_artcraft_web "pdfcraft"    "storytold/pdfcraft" ;;
    cadcraft)    fetch_artcraft_web "cadcraft"    "storytold/cadcraft" ;;
    drawio)      fetch_drawio ;;
    excalidraw)  fetch_excalidraw ;;
    "")          ;;
    *)           echo "未知工具标识: ${item}（支持: photocraft,vectorcraft,pdfcraft,cadcraft,drawio,excalidraw）" >&2; exit 1 ;;
  esac

  if [[ "${PRECOMPRESS}" == "1" && -d "${OUT_DIR}/${item}" ]]; then
    precompress_dir "${OUT_DIR}/${item}"
  fi
done

echo ""
echo "全部任务结束。本地静态产物位于: ${OUT_DIR}"
ls -lh "${OUT_DIR}"
