#!/usr/bin/env python3
"""小伴官网客户端版本与公告管理。使用 Python 3.9+ 标准库。"""
import argparse
import copy
import difflib
import hashlib
import json
import os
import re
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPCookieProcessor, Request, build_opener

ADMIN = '/api/v1/admin'
DESKTOP = '/api/v1/desktop'
TARGETS = ('windows-x86_64', 'darwin-aarch64', 'darwin-x86_64', 'android-arm64', 'android')
AUDIENCES = ('website', 'desktop', 'android')
KINDS = ('release', 'notice')
SEMVER = re.compile(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?')


def origin():
    base = os.environ.get('XIAOBAN_MANAGER_URL', 'https://manager.xiangban.xyz').rstrip('/')
    url = urlsplit(base)
    local = url.scheme == 'http' and url.hostname in ('localhost', '127.0.0.1', '::1')
    if (url.scheme != 'https' and not local) or not url.hostname or url.username is not None or url.path or url.query or url.fragment:
        raise ValueError('XIAOBAN_MANAGER_URL 须为 HTTPS 源站，本机可使用 HTTP')
    return base


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError(f'管理接口发生重定向（HTTP {code}），请检查管理域名')


class Manager:
    def __init__(self, base):
        self.base = base
        self.opener = build_opener(NoRedirect(), HTTPCookieProcessor(CookieJar()))
        user = os.environ.get('XIAOBAN_MANAGER_USER')
        password = os.environ.get('XIAOBAN_MANAGER_PASSWORD')
        if not user or not password:
            raise ValueError('请设置 XIAOBAN_MANAGER_USER 和 XIAOBAN_MANAGER_PASSWORD')
        self.json('POST', ADMIN + '/auth/login', dict(username=user, password=password))

    def request(self, method, path, data=None, headers=None):
        req = Request(self.base + path, data=data, method=method,
                      headers={'Origin': self.base, **(headers or {})})
        try:
            with self.opener.open(req, timeout=180) as response:
                return json.load(response)
        except HTTPError as e:
            try:
                message = json.loads(e.read()).get('error')
            except (ValueError, AttributeError):
                message = None
            raise ValueError(f'{method} {path} HTTP {e.code} {message or ""}'.strip()) from None

    def json(self, method, path, value=None):
        data = None if value is None else json.dumps(value, ensure_ascii=False).encode()
        return self.request(method, path, data, {'Content-Type': 'application/json'})

    def items(self, kind):
        if kind == 'release':
            return self.json('GET', ADMIN + '/desktop/releases')['releases']
        return self.json('GET', ADMIN + '/desktop')['announcements']


def upload(client, target, path):
    name = path.name
    size = path.stat().st_size
    if not path.is_file() or not 0 < size <= 512 * 1024**2:
        raise ValueError('请选择 1 字节至 512 MiB 的安装包')
    if '"' in name or '\\' in name or any(ord(c) < 32 for c in name):
        raise ValueError('安装包文件名含有无效字符')
    boundary = uuid.uuid4().hex
    head = (f'--{boundary}\r\nContent-Disposition: form-data; name="target"\r\n\r\n{target}\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
            'Content-Type: application/octet-stream\r\n\r\n').encode()
    tail = f'\r\n--{boundary}--\r\n'.encode()
    digest = hashlib.sha256()

    def chunks():
        yield head
        with path.open('rb') as f:
            for chunk in iter(lambda: f.read(1024 * 1024), b''):
                digest.update(chunk)
                yield chunk
        yield tail

    result = client.request('POST', ADMIN + '/desktop/packages', chunks(), {
        'Content-Type': f'multipart/form-data; boundary={boundary}',
        'Content-Length': str(len(head) + size + len(tail)),
    })
    if result['sha256'] != digest.hexdigest() or result['bytes'] != size:
        raise ValueError('上传回执与本地文件大小或 SHA-256 不一致')
    return {target: {k: result[k] for k in ('url', 'bytes', 'sha256')}}


def as_json(value):
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True)


def identity_field(kind):
    if kind not in KINDS:
        raise ValueError('未知记录类型')
    return 'version' if kind == 'release' else 'id'


def find_item(client, kind, key):
    field = identity_field(kind)
    return next((v for v in client.items(kind) if v[field] == key), None)


def new_item(kind, key):
    if kind == 'release':
        if not SEMVER.fullmatch(key):
            raise ValueError('版本号须使用 SemVer')
        now = datetime.now(timezone.utc).isoformat(timespec='seconds')
        return dict(version=key, notes='', publishedAt=now, published=False, platforms={})
    if not re.fullmatch(r'[A-Za-z0-9-]{1,64}', key) or key == 'update':
        raise ValueError('公告 ID 须为 1–64 位字母、数字或连字符，update 已保留')
    return dict(id=key, title='', body='', audience=[], published=False, startsAt=None,
                endsAt=None, skippable=True, confirmText=None, cancelText=None, confirmUrl=None)


def checkout(client, kind, key, output):
    current = find_item(client, kind, key)
    doc = dict(origin=client.base, kind=kind, key=key, expected=current,
               value=current if current is not None else new_item(kind, key))
    with output.open('x', encoding='utf-8') as f:
        f.write(as_json(doc) + '\n')
    return dict(file=str(output), exists=current is not None)


def utc_time(value):
    stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if stamp.utcoffset() is None:
        raise ValueError('时间须包含时区')
    return stamp


def public_status(client, kind, value):
    product = client.json('GET', DESKTOP + '/product')
    now = datetime.now(timezone.utc)
    if kind == 'release':
        version = value['version']
        current = {}
        for target, package in value['platforms'].items():
            entry = product['downloads'].get(target)
            current[target] = entry
            if entry and entry['version'] == version:
                if (not value['published'] or entry['url'] != urljoin(client.base, package['url'])
                        or entry['notes'] != value['notes']
                        or any(entry.get(k) != package.get(k) for k in ('sha256', 'bytes'))):
                    raise ValueError(f'{target} 的公开下载信息与已保存版本不一致')
            elif value['published'] and utc_time(value['publishedAt']) <= now:
                wanted = SEMVER.fullmatch(version)
                found = SEMVER.fullmatch(entry['version']) if entry else None
                if not wanted[4] and (not found or tuple(map(int, found.groups()[:3])) < tuple(map(int, wanted.groups()[:3]))):
                    raise ValueError(f'{target} 的公开下载尚未读到 {version}')
        return dict(public_endpoint=client.base + DESKTOP + '/product', current_downloads=current)

    active = value['published'] and (not value['startsAt'] or utc_time(value['startsAt']) <= now)
    active = active and (not value['endsAt'] or utc_time(value['endsAt']) > now)
    visible = []
    for audience in AUDIENCES:
        if audience == 'website':
            items = product['announcements']
        else:
            result = client.json('GET', DESKTOP + '/announcements?audience=' + audience)
            if result.get('audience') != audience:
                raise ValueError(f'公告接口未返回 {audience} 的数据')
            items = result['items']
        notice = next((item for item in items if item['id'] == value['id']), None)
        if bool(notice) != (active and audience in value['audience']):
            raise ValueError(f'{audience} 公开公告状态与预期不一致')
        if notice:
            for field in ('title', 'body', 'skippable', 'confirmText', 'cancelText', 'confirmUrl'):
                if notice.get(field) != value.get(field):
                    raise ValueError(f'{audience} 的公告字段 {field} 与保存结果不一致')
            visible.append(audience)
    return dict(visible_to=visible)


def update_snapshot(path, previous_text, doc):
    # Keep the reviewed local edit if another process changed the file during the request.
    if path.read_text(encoding='utf-8') != previous_text:
        raise ValueError('服务端已保存，本地文件有其他修改，请 checkout 到新文件核对')
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, encoding='utf-8', delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(as_json(doc) + '\n')
            f.flush()
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def edit_file(base, path, state, apply):
    raw = path.read_text(encoding='utf-8')
    doc = json.loads(raw)
    kind, key, original = doc['kind'], doc['key'], doc['expected']
    field = identity_field(kind)
    value = copy.deepcopy(doc['value'])
    if doc['origin'] != base or value[field] != key or (original is not None and original[field] != key):
        raise ValueError('文件的源站或记录标识与操作目标不一致')
    if state == 'draft' and original and original['published']:
        raise ValueError('这条记录已经上架，修改线上内容用 publish，下架用 withdraw')
    if state == 'withdraw':
        if original is None or value != original:
            raise ValueError('下架请使用已有记录的未修改快照')
    value['published'] = state == 'publish'
    if not apply:
        diff = difflib.unified_diff(as_json(original).splitlines(), as_json(value).splitlines(),
                                    '线上快照', '拟保存', lineterm='')
        return dict(status='preview', diff=list(diff))

    client = Manager(base)
    current = find_item(client, kind, key)
    if current != value:
        if current != original:
            raise ValueError('记录已变更，请 checkout 到新文件并合并修改')
        collection = 'releases' if kind == 'release' else 'announcements'
        endpoint = f'{ADMIN}/desktop/{collection}/{quote(key, safe="")}'
        saved = client.json('PUT', endpoint, dict(expected=original, value=value))
        if saved != find_item(client, kind, key):
            raise ValueError('已提交但后台回读结果有变化，请重新 checkout 核对')
    else:
        saved = current
    doc.update(expected=saved, value=saved)
    update_snapshot(path, raw, doc)
    try:
        public = public_status(client, kind, saved)
    except (ValueError, OSError, KeyError) as e:
        raise ValueError(f'后台已保存 {key}，公开回读未通过：{e}。可重试同一条命令核对') from None
    return dict(status='saved', key=key, published=saved['published'], **public)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    ls = commands.add_parser('list', help='列出后台记录')
    ls.add_argument('kind', choices=KINDS)
    get = commands.add_parser('checkout', help='将现有记录或新草稿模板导出到新 JSON 文件')
    get.add_argument('kind', choices=KINDS)
    get.add_argument('key')
    get.add_argument('--output', type=Path, required=True)
    up = commands.add_parser('upload', help='流式上传安装包，打印可加入 platforms 的字段')
    up.add_argument('target', choices=TARGETS)
    up.add_argument('file', type=Path)
    edit = commands.add_parser('edit', help='预览文件差异或保存受版本检查的修改')
    edit.add_argument('file', type=Path)
    edit.add_argument('--state', choices=('draft', 'publish', 'withdraw'), required=True)
    edit.add_argument('--apply', action='store_true', help='实际保存；默认仅打印差异')
    args = parser.parse_args()
    base = origin()
    if args.command == 'edit':
        result = edit_file(base, args.file, args.state, args.apply)
    else:
        client = Manager(base)
        if args.command == 'list':
            result = client.items(args.kind)
        elif args.command == 'upload':
            result = upload(client, args.target, args.file)
        else:
            result = checkout(client, args.kind, args.key, args.output)
    print(as_json(result))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError) as e:
        print(as_json(dict(ok=False, error=str(e))), file=sys.stderr)
        sys.exit(1)
