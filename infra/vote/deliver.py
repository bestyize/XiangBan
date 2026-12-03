"""Import an editorial JSON delivery from stdin without restarting the service."""
import argparse
import json
import re
import sqlite3
import sys
import time
from pathlib import Path

RULES = ("blindUntilVote", "editable", "anonymous", "allowCustomOption", "requireAuth")


def identifier(record):
    key = record["id"]
    if not isinstance(key, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", key):
        raise ValueError("内容 ID 须为 1–64 位字母、数字、下划线或连字符")
    return key


def content_text(record, key, limit):
    value = record[key]
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f"{key} 不能为空或超过 {limit} 字")
    return value.strip()


def publish_poll(db, poll, now):
    key = identifier(poll)
    title = content_text(poll, "title", 120)
    description = poll.get("description", "")
    source, kind, status = poll["source"], poll["type"], poll["status"]
    if source not in ("official", "community") or status not in ("open", "closed"):
        raise ValueError(f"{key} 的来源或状态无效")
    if kind not in ("single", "pk", "multi", "rating"):
        raise ValueError(f"{key} 的题型无效")
    options = [(identifier(o), content_text(o, "label", 80)) for o in poll["options"]]
    if not 2 <= len(options) <= 12 or len(set(k for k, _ in options)) != len(options):
        raise ValueError(f"{key} 需要 2–12 个不同 ID 的选项")
    if kind == "pk" and len(options) != 2:
        raise ValueError(f"{key} 的二选一投票必须有两个选项")
    hours, maximum = poll["durationHours"], poll.get("maxSelect", 1)
    if type(hours) is not int or not 1 <= hours <= 8760:
        raise ValueError(f"{key} 的开放时长无效")
    if type(maximum) is not int or not 1 <= maximum <= len(options):
        raise ValueError(f"{key} 的最多可选项数无效")
    flags = [poll["rules"][name] for name in RULES]
    if any(type(f) is not bool for f in flags):
        raise ValueError(f"{key} 的投票规则须为布尔值")

    previous = db.execute("SELECT poll_type FROM polls WHERE id=?", (key,)).fetchone()
    if previous:
        if previous[0] != kind:
            raise ValueError(f"{key} 已发布，不能修改题型")
        db.execute("UPDATE polls SET title=?, description=? WHERE id=?", (title, description, key))
        for option_id, label in options:
            edited = db.execute("UPDATE poll_options SET label=? WHERE id=? AND poll_id=?",
                                (label, option_id, key))
            if edited.rowcount != 1:
                raise ValueError(f"{key} 已发布，修改文案时须沿用原选项 ID")
        return

    db.execute("""
        INSERT INTO polls
            (id, source, author, poll_type, title, description, status, created_at, closes_at,
             max_select, blind_until_vote, editable, anonymous, allow_custom_option, require_auth)
        VALUES (?, ?, '每日一议编辑部', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (key, source, kind, title, description, status, now,
          now + hours * 3600 if status == "open" else now, maximum, *flags))
    db.executemany("INSERT INTO poll_options (id, poll_id, sort_order, label) VALUES (?, ?, ?, ?)",
                   [(option_id, key, index, label) for index, (option_id, label) in enumerate(options)])


def deliver(database, content):
    if not isinstance(content, dict) or not (content.get("polls") or content.get("proposals")):
        raise ValueError("下发文件须至少包含一个议题或候选选题")
    with sqlite3.connect(database.resolve().as_uri() + "?mode=rw", uri=True) as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE")
        now = int(time.time())
        for poll in content.get("polls", []):
            publish_poll(db, poll, now)
        for proposal in content.get("proposals", []):
            db.execute("""
                INSERT INTO proposals (id, title, author, created_at)
                VALUES (?, ?, '每日一议编辑部', ?)
                ON CONFLICT(id) DO UPDATE SET title=excluded.title
            """, (identifier(proposal), content_text(proposal, "title", 120), now))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=Path("/srv/xiangban-vote/data/vote.db"))
    args = parser.parse_args()
    try:
        payload = json.load(sys.stdin)
        deliver(args.database, payload)
    except (sqlite3.Error, KeyError, TypeError, ValueError) as error:
        sys.exit(f"下发失败：{error}")
    print(f"已下发 {len(payload.get('polls', []))} 个议题、{len(payload.get('proposals', []))} 个候选选题")
