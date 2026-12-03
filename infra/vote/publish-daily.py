"""Feature an existing open poll as the day's editorial choice (Asia/Shanghai)."""
import argparse
import sqlite3
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("poll_id")
parser.add_argument("--database", type=Path, default=Path("/srv/xiangban-vote/data/vote.db"))
args = parser.parse_args()
with sqlite3.connect(args.database.resolve().as_uri() + "?mode=rw", uri=True) as db:
    db.execute("BEGIN IMMEDIATE")
    day = db.execute("SELECT date('now', '+8 hours')").fetchone()[0]
    existing = db.execute("SELECT poll_id FROM daily_editions WHERE day = ?", (day,)).fetchone()
    if existing:
        if existing[0] == args.poll_id:
            print(f"{day} 已发布 {args.poll_id}")
            raise SystemExit(0)
        raise SystemExit(f"{day} 已经发布主议题 {existing[0]}")
    open_poll = db.execute(
        """SELECT title FROM polls WHERE id = ? AND status = 'open'
           AND (closes_at IS NULL OR closes_at > unixepoch())
           AND id NOT IN (SELECT poll_id FROM daily_editions)""", (args.poll_id,)
    ).fetchone()
    if not open_poll:
        raise SystemExit("请选择正在投票、尚未登过每日主议题的议题。")
    db.execute("INSERT INTO daily_editions VALUES (?, ?)", (day, args.poll_id))
    db.execute("UPDATE polls SET pinned = 0 WHERE pinned = 1")
    db.execute("UPDATE polls SET pinned = 1, source = 'official' WHERE id = ?", (args.poll_id,))
print(f"{day} 已发布《{open_poll[0]}》")
