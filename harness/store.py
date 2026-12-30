import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone


def now():
    return datetime.now(timezone.utc).isoformat()


class Store:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, data TEXT, PRIMARY KEY(kind,id))")
            db.execute("CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, data TEXT)")
            db.execute("CREATE INDEX IF NOT EXISTS events_run ON events(run_id, seq)")

    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.execute("PRAGMA journal_mode=WAL")
        return db

    def put(self, kind, data):
        with self.lock, self.connect() as db:
            db.execute("INSERT OR REPLACE INTO records VALUES(?,?,?)", (kind, data["id"], json.dumps(data, ensure_ascii=False)))
        return data

    def get(self, kind, id):
        with self.connect() as db:
            row = db.execute("SELECT data FROM records WHERE kind=? AND id=?", (kind, id)).fetchone()
        return json.loads(row[0]) if row else None

    def all(self, kind):
        with self.connect() as db:
            rows = db.execute("SELECT data FROM records WHERE kind=? ORDER BY rowid DESC", (kind,)).fetchall()
        return sorted([json.loads(x[0]) for x in rows], key=lambda x: x.get("created_at", ""), reverse=True)

    def update(self, kind, id, **fields):
        with self.lock:
            data = self.get(kind, id)
            if not data:
                return None
            data.update(fields)
            self.put(kind, data)
            return data

    def event(self, run_id, stage, message, level="info"):
        data = {"at": now(), "stage": stage, "message": message, "level": level}
        with self.lock, self.connect() as db:
            cur = db.execute("INSERT INTO events(run_id,data) VALUES(?,?)", (run_id, json.dumps(data, ensure_ascii=False)))
            data["seq"] = cur.lastrowid
        return data

    def events(self, run_id, after=0):
        with self.connect() as db:
            rows = db.execute("SELECT seq,data FROM events WHERE run_id=? AND seq>? ORDER BY seq", (run_id, after)).fetchall()
        return [dict(json.loads(data), seq=seq) for seq, data in rows]

    def prune(self, kind, keep):
        """Drop the oldest records of one kind beyond `keep`; used only for replay caches, never for evidence."""
        with self.lock, self.connect() as db:
            db.execute("DELETE FROM records WHERE kind=? AND rowid NOT IN (SELECT rowid FROM records WHERE kind=? ORDER BY rowid DESC LIMIT ?)", (kind, kind, keep))

    def events_after(self, seq, limit=200):
        """Global, monotonic cursor over every run/session event; seq is the SQLite AUTOINCREMENT key."""
        with self.connect() as db:
            rows = db.execute("SELECT seq,run_id,data FROM events WHERE seq>? ORDER BY seq LIMIT ?", (seq, limit)).fetchall()
            newest = db.execute("SELECT COALESCE(MAX(seq),0) FROM events").fetchone()[0]
        return [dict(json.loads(data), seq=s, run_id=run_id) for s, run_id, data in rows], newest

    @staticmethod
    def id(prefix):
        return prefix + "-" + uuid.uuid4().hex[:8]
