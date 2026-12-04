"""Import the configured legacy members' usage, retaining native device identities."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import sqlite3
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

ORIGIN = "https://ecnm1nkviplr.feishuapp.com/app/app_17agdfzmqh9"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch_snapshot(member_ids, key):
    http = build_opener(NoRedirect)
    with http.open(ORIGIN + "/", timeout=30) as response:
        html = response.read(4_000_000).decode()
    gateway = re.search(r'__WZ_RANK_PUBLIC_OPENAPI_KEY__\s*=\s*("[^"\n]+")', html)
    if not gateway:
        raise ValueError("Legacy public collector gateway unavailable")
    headers = {"Authorization": "Bearer " + json.loads(gateway[1]), "X-Rank-Export-Key": key}
    batch = []
    for member_id in member_ids:
        request = Request(ORIGIN + "/openapi/snapshot-export/" + quote(member_id, safe=""), headers=headers)
        with http.open(request, timeout=45) as response:
            batch.append(json.loads(response.read(24_000_000)))
    return batch


def timestamp(value):
    # Older Python versions require exactly three or six fractional digits.
    value = re.sub(r"\.(\d{1,6})(?=[Z+-])", lambda m: "." + m[1].ljust(6, "0"), value)
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Timestamp has no timezone")
    return parsed.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def number(value):
    if isinstance(value, str) and value.isdecimal():
        value = int(value)
    if type(value) is not int or not 0 <= value <= 2**53 - 1:
        raise ValueError("Invalid snapshot number")
    return value


def apply_device(db, member, device):
    ident, snap = device["id"], device["snapshot"]
    if not isinstance(ident, str) or not ident or not isinstance(snap, str) or not snap:
        raise ValueError("Missing device or snapshot identity")
    seq, seen, version = number(device["seq"]), timestamp(device["seen"]), device["version"]
    existing = db.execute("SELECT member_id,last_snapshot_seq,last_snapshot_id FROM collector_device WHERE device_key=?", (ident,)).fetchone()
    if existing and (existing[0] != member or (existing[1] == seq and existing[2] != snap)):
        raise ValueError("Device ownership or snapshot collision")
    rows, days = device["reports"], device["days"]
    if not isinstance(rows, list) or not isinstance(days, list):
        raise ValueError("Incomplete device export")
    if not existing or seq > existing[1]:
        # Keep previously known dates outside the incoming snapshot's history window.
        report_dates = {dt.date.fromisoformat(row[0]).isoformat() for row in rows}
        covered = [dt.date.fromisoformat(row[0]).isoformat() for row in days if number(row[3]) == seq]
        window_start = min(covered or report_dates, default="9999-12-31")
        db.execute("""INSERT INTO collector_device(device_key,member_id,client_version,last_snapshot_seq,
            last_snapshot_id,last_seen_at,active,synced_here,created_at,updated_at)
            VALUES(?,?,?,?,?,?,1,0,?,?) ON CONFLICT(device_key) DO UPDATE SET
            client_version=excluded.client_version,last_snapshot_seq=excluded.last_snapshot_seq,
            last_snapshot_id=excluded.last_snapshot_id,last_seen_at=MAX(collector_device.last_seen_at,excluded.last_seen_at),
            active=1,updated_at=excluded.updated_at""", (ident, member, version, seq, snap, seen, seen, seen))
        if existing:
            db.execute("""INSERT INTO token_report(member_id,device_id,snapshot_seq,snapshot_id,report_date,
                tool,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,client_version,source,synced_at)
                SELECT member_id,device_id,?,?,report_date,tool,model,input_tokens,output_tokens,cache_read_tokens,
                cache_write_tokens,client_version,source,synced_at FROM token_report WHERE member_id=? AND device_id=?
                AND snapshot_seq=? AND snapshot_id=? AND report_date<?
                AND report_date NOT IN (SELECT value FROM json_each(?))""",
                (seq, snap, member, ident, existing[1], existing[2], window_start, json.dumps(sorted(report_dates))))
        for date, tool, model, inp, out, cr, cw, synced in rows:
            db.execute("""INSERT INTO token_report(member_id,device_id,snapshot_seq,snapshot_id,report_date,
                tool,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,client_version,source,synced_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (member, ident, seq, snap, date, tool, model, number(inp), number(out), number(cr), number(cw),
                 version, "legacy-sync", timestamp(synced)))
        db.execute("DELETE FROM token_report WHERE member_id=? AND device_id=? AND snapshot_seq<?",
                   (member, ident, seq))
    for date, total, direct, day_seq, synced in days:
        date = dt.date.fromisoformat(date).isoformat()
        day_seq, total, direct = number(day_seq), number(total), number(direct)
        if day_seq > seq or direct > total:
            raise ValueError("Invalid daily usage")
        time = timestamp(synced)
        db.execute("""INSERT INTO member_usage_day(member_id,device_id,report_date,total_tokens,direct_tokens,
            snapshot_seq,last_synced_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)
            ON CONFLICT(member_id,device_id,report_date) DO UPDATE SET total_tokens=excluded.total_tokens,
            direct_tokens=excluded.direct_tokens,snapshot_seq=excluded.snapshot_seq,
            last_synced_at=excluded.last_synced_at,updated_at=excluded.updated_at
            WHERE member_usage_day.snapshot_seq<excluded.snapshot_seq""",
            (member, ident, date, total, direct, day_seq, time, time, time))


def apply_batch(db, allowed, batch):
    if not allowed or len(batch) != len(allowed) or {s["memberId"] for s in batch} != set(allowed):
        raise ValueError("Unexpected export members")
    db.execute("PRAGMA foreign_keys=ON")
    with db:
        db.execute("BEGIN IMMEDIATE")
        for record in batch:
            member = record["memberId"]
            if record["format"] != 1 or not isinstance(record["devices"], list):
                raise ValueError("Unexpected export format")
            if not db.execute("SELECT 1 FROM rank_member WHERE id=? AND is_demo=0", (member,)).fetchone():
                if record["devices"]:
                    raise ValueError("No matching destination member")
                continue
            for device in record["devices"]:
                apply_device(db, member, device)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="Read a private offline export for reconciliation")
    args = parser.parse_args()
    allowed = json.loads(Path(os.environ["RANK_SYNC_MEMBERS"]).read_text())
    if args.input:
        records = json.loads(args.input.read_text())
    else:
        key = Path(os.environ["RANK_SYNC_KEY_FILE"]).read_text().strip()
        records = fetch_snapshot(allowed, key)
    path = Path(os.environ["TOKENRANK_DB_PATH"]).resolve(strict=True)
    with sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=30) as connection:
        apply_batch(connection, allowed, records)
        print(f"members={len(records)} devices={sum(len(r['devices']) for r in records)} changes={connection.total_changes}")
