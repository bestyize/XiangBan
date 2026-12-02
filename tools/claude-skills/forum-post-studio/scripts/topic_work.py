"""准备 V2 作品、保存上传回执，并按帖子详情页的约定生成体验入口。"""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlencode, urlparse
from urllib.request import Request

PREPARER = Path('services/server-forum/web/scripts/prepare-topic-work.mjs')


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def prepare(source, dest):
    roots = ([Path(os.environ['XIANGBAN_REPO'])] if 'XIANGBAN_REPO' in os.environ else
             [*Path(__file__).resolve().parents, Path.cwd(), *Path.cwd().parents])
    script = next((root / PREPARER for root in roots if (root / PREPARER).is_file()), None)
    if not script:
        raise ValueError('请将 XIANGBAN_REPO 指向含论坛作品转换脚本的仓库')
    run = subprocess.run(['node', '--experimental-strip-types', str(script), str(source), str(dest)],
                         capture_output=True, text=True)
    if run.returncode:
        if 'ERR_MODULE_NOT_FOUND' in run.stderr:
            raise ValueError('请在仓库安装论坛网页依赖：npm --prefix services/server-forum/web ci')
        raise ValueError(run.stderr.strip() or '转换作品失败')
    return json.loads(run.stdout)


def inspect(source):
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / 'work.zip'
        meta = prepare(source, path)
        return dict(**meta, source_sha256=sha256(source), bytes=path.stat().st_size)


def save_receipt(path, state):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', encoding='utf-8', delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(state, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


@contextlib.contextmanager
def receipt_lock(directory):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (directory / 'work.lock').open('a+b') as f:
        if os.name == 'nt':
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX)
        yield


def upload(client, ticket, path):
    u = urlparse(ticket['upload_url'])
    if (not u.hostname or u.username is not None or u.password is not None or u.fragment or
            not (u.scheme == 'https' or u.scheme == 'http' and u.hostname in ('localhost', '127.0.0.1', '::1'))):
        raise ValueError('论坛返回了无效的资源机上传地址')
    with path.open('rb') as f:
        req = Request(ticket['upload_url'], data=f, method='PUT', headers={
            'X-Upload-Ticket': ticket['ticket'], 'Content-Type': 'application/zip',
            'Content-Length': str(path.stat().st_size)})
        try:
            with client.opener.open(req, timeout=180) as res:
                res.read()
        except HTTPError as e:
            raise ValueError(f'资源机上传失败 HTTP {e.code}，重试时使用同一回执目录') from None


def author_session(client, *, for_topic=False):
    author = client.request('POST', '/session', {})['user']
    if for_topic and author['trust_level'] < 1:
        raise ValueError('该账号的帖子会移除作品链接，无法挂载体验入口')
    return author


def publish(client, source, directory, rights_ack, *, for_topic=False):
    if not rights_ack or directory is None:
        raise ValueError('发布本地作品需要 --rights-ack 和 --work-receipt <回执目录>')
    author = author_session(client, for_topic=for_topic)
    identity = dict(origin=client.base, author_uid=author['uid'], source_name=source.name, source_sha256=sha256(source))
    with receipt_lock(directory):
        path, archive = directory / 'receipt.json', directory / 'work.zip'
        if path.exists():
            state = json.loads(path.read_text(encoding='utf-8'))
            if identity != state['identity'] or sha256(archive) != state['sha256']:
                raise ValueError('回执与当前作品、站点或作者不一致')
        else:
            with tempfile.TemporaryDirectory(dir=directory) as tmp:
                pending = Path(tmp) / 'work.zip'
                meta = prepare(source, pending)
                if sha256(source) != identity['source_sha256']:
                    raise ValueError('准备作品期间源文件发生修改')
                state = dict(identity=identity, meta=meta, sha256=sha256(pending))
                os.replace(pending, archive)
            save_receipt(path, state)
        if 'pack_id' not in state:
            resume_upload(client, state, path, archive)
        pack = get_pack(client, state['pack_id'])
        version = next(v for v in pack['versions'] if v['version'] == pack['version'])
        if version['sha256'] != state['sha256']:
            raise ValueError('线上作品当前版本与上传回执的 SHA-256 不同，请核对已有作品')
        return dict(id=pack['id'], title=pack['title'], url=f"{client.base}/packs/{pack['id']}",
                    sha256=state['sha256'], receipt=str(path))


def resume_upload(client, state, path, archive):
    meta = state['meta']
    ticket = state.get('ticket')
    status = {}
    if ticket:
        status = client.request('GET', '/packs/upload-status?' + urlencode({'file_key': ticket['file_key']}))
    if not status.get('verified'):
        if not ticket or ticket['expires_at'] <= time.time():
            ticket = client.request('POST', '/packs/upload-ticket', dict(kind=meta['kind'], size=archive.stat().st_size,
                                                                         sha256=state['sha256']))
            state['ticket'] = ticket
            save_receipt(path, state)
        upload(client, ticket, archive)
    pack_id = status.get('published_pack_id')
    if not pack_id:
        result = client.request('POST', '/packs', dict(**meta, tags=[], file_key=ticket['file_key'], rights_ack=True))
        pack_id = result['id']
    state['pack_id'] = pack_id
    del state['ticket']
    save_receipt(path, state)


def get_pack(client, pack_id):
    if pack_id <= 0:
        raise ValueError('作品编号须为正整数')
    pack = client.request('GET', f'/packs/{pack_id}')
    current = next((v for v in pack['versions'] if v['version'] == pack['version']), None)
    if (pack['kind'] not in ('game', 'app') or pack['status'] != 'published' or not current or
            current['manifest'].get('runtimeProtocol') != 2):
        raise ValueError('所选作品须为可运行的已发布 V2 应用或游戏')
    return pack


def attach_body(body, title, url):
    label = re.sub(r'[\r\n\[\]\\<>`*_!]', ' ', title).strip() or '打开作品'
    link = f'[{label}]({url})'
    if body.split('\n\n', 1)[0] == link:
        return body
    return link + '\n\n' + body


def work_options(parser):
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--work', type=Path, help='随帖上传本地 HTML/HTM 或 V2 作品 ZIP')
    group.add_argument('--pack-id', type=int, help='关联已发布的 V2 作品编号')
    parser.add_argument('--work-receipt', type=Path, help='作品上传回执目录，重试沿用同一目录')
    parser.add_argument('--rights-ack', action='store_true', help='确认有权发布此作品')


def attach(args, body, client):
    if args.pack_id is not None:
        if args.apply:
            author_session(client, for_topic=True)
        item = get_pack(client, args.pack_id)
        url = f"{client.base}/packs/{item['id']}"
    elif args.apply:
        item = publish(client, args.work, args.work_receipt, args.rights_ack, for_topic=True)
        url = item['url']
    else:
        item = inspect(args.work)
        base = client.base if client is not None else os.getenv('FORUM_URL', 'https://chat.xiangban.xyz').rstrip('/')
        url = f'{base}/packs/<发布后编号>'
    body = attach_body(body, item['title'], url)
    if len(body) > 20000:
        raise ValueError('加上作品链接后正文超过 20,000 字，请精简正文')
    return body, url


def check_rendered(topic, url):
    # The attachment is the first stand-alone Markdown link, exactly as in TopicComposer.
    href = re.match(r'^\s*<p>\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>[^<]+</a>\s*</p>', topic.get('body_html', ''))
    if not href or href[1] != url:
        raise ValueError(f'帖子已提交，但公开正文未显示预期的作品入口 {url}，请先回读再操作')
