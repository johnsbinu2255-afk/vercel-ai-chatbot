"""Cafe CRM - small CRM + official WhatsApp Cloud API sender.

Safety rules baked in:
  * Only contacts with consent=1 (opted in) can be messaged.
  * One message per contact per SEND_GAP_DAYS (default 14).
  * STOP / UNSUBSCRIBE replies are honoured automatically via webhook.
  * DRY-RUN mode (no API credentials) logs what *would* be sent.
"""
import os, re, sqlite3, time, io, csv
from datetime import datetime, timedelta, timezone
from functools import wraps

import requests
from flask import Flask, request, redirect, url_for, Response, render_template_string, flash, jsonify

BASE = os.path.dirname(os.path.abspath(__file__))


def load_env():
    p = os.path.join(BASE, ".env")
    if os.path.exists(p):
        for line in open(p, encoding="utf-8"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


load_env()
DB = os.path.join(os.environ.get("DATA_DIR", os.path.join(BASE, "data")), "crm.db")
ADMIN_USER = os.environ.get("ADMIN_USER", "admin")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
PHONE_ID = os.environ.get("WA_PHONE_NUMBER_ID", "")
TOKEN = os.environ.get("WA_ACCESS_TOKEN", "")
VERIFY = os.environ.get("WA_VERIFY_TOKEN", "")
BIZ_NUMBER = os.environ.get("WA_BUSINESS_NUMBER", "")
API_VER = os.environ.get("WA_API_VERSION", "v21.0")
GAP_DAYS = int(os.environ.get("SEND_GAP_DAYS", "14"))
DRY_RUN = not (PHONE_ID and TOKEN)

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "dev-" + ADMIN_PASSWORD)

OPT_IN_WORDS = {"start", "yes", "join", "subscribe", "optin"}
OPT_OUT_WORDS = {"stop", "unsubscribe", "cancel", "optout", "no"}


# ---------- db ----------
def db():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    c = sqlite3.connect(DB)
    c.row_factory = sqlite3.Row
    return c


def init_db():
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS contacts(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT DEFAULT '',
          phone TEXT UNIQUE NOT NULL,          -- digits only, with country code
          source TEXT DEFAULT '',
          tags TEXT DEFAULT '',
          consent INTEGER DEFAULT 0,           -- 0 none, 1 opted in, -1 unsubscribed
          consent_note TEXT DEFAULT '',
          consent_at TEXT,
          last_sent_at TEXT,
          notes TEXT DEFAULT '',
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS messages(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          contact_id INTEGER, template TEXT, status TEXT,
          wa_id TEXT, error TEXT, sent_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        """)


init_db()


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


# ---------- helpers ----------
def normalize_phone(raw, default_cc="91"):
    s = str(raw or "").strip()
    plus = s.startswith("+")
    d = re.sub(r"\D", "", s)
    if d.startswith("00"):
        d = d[2:]; plus = True
    if not plus and len(d) == 10:
        d = default_cc + d
    elif not plus and len(d) == 11 and d.startswith("0"):
        d = default_cc + d[1:]
    return d if 8 <= len(d) <= 15 else None


def import_rows(rows, source, consent=0, consent_note="", default_cc="91"):
    added = dupes = bad = 0
    with db() as c:
        for name, raw in rows:
            p = normalize_phone(raw, default_cc)
            if not p:
                bad += 1; continue
            try:
                c.execute("INSERT INTO contacts(name,phone,source,consent,consent_note,consent_at) VALUES(?,?,?,?,?,?)",
                          (name or "", p, source, consent, consent_note, now() if consent == 1 else None))
                added += 1
            except sqlite3.IntegrityError:
                dupes += 1
    return added, dupes, bad


def parse_pasted(text):
    rows = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        m = re.match(r"^(.*?)[,;\t]\s*(\+?[\d\s\-()]{8,})$", line)
        if m:
            rows.append((m.group(1).strip(), m.group(2)))
        else:
            rows.append(("", line))
    return rows


def eligible_clause():
    cutoff = (datetime.now(timezone.utc) - timedelta(days=GAP_DAYS)).strftime("%Y-%m-%d %H:%M:%S")
    return "consent=1 AND (last_sent_at IS NULL OR last_sent_at<=?)", [cutoff]


def send_template(phone, template, lang, name, use_name):
    body = {"messaging_product": "whatsapp", "to": phone, "type": "template",
            "template": {"name": template, "language": {"code": lang}}}
    if use_name:
        body["template"]["components"] = [{"type": "body", "parameters": [
            {"type": "text", "text": (name or "there")[:60]}]}]
    r = requests.post(f"https://graph.facebook.com/{API_VER}/{PHONE_ID}/messages",
                      headers={"Authorization": f"Bearer {TOKEN}"}, json=body, timeout=20)
    j = r.json() if r.content else {}
    if r.ok:
        return "sent", (j.get("messages") or [{}])[0].get("id"), ""
    return "failed", None, (j.get("error") or {}).get("message", r.text)[:300]


# ---------- auth ----------
def auth(f):
    @wraps(f)
    def w(*a, **k):
        if not ADMIN_PASSWORD:
            return Response("Set ADMIN_PASSWORD in .env first.", 503)
        au = request.authorization
        if not au or au.username != ADMIN_USER or au.password != ADMIN_PASSWORD:
            return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Cafe CRM"'})
        return f(*a, **k)
    return w


# ---------- UI ----------
PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cafe CRM</title><style>
body{font-family:system-ui,sans-serif;margin:0;background:#f6f4f0;color:#222}
header{background:#3b2a20;color:#fff;padding:14px 20px;display:flex;justify-content:space-between;align-items:center}
main{max-width:1100px;margin:auto;padding:16px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:16px}
.card{background:#fff;border-radius:10px;padding:12px;box-shadow:0 1px 3px #0002}.card b{font-size:24px;display:block}
section{background:#fff;border-radius:10px;padding:14px;margin-bottom:16px;box-shadow:0 1px 3px #0002}
textarea,input,select{width:100%;padding:8px;border:1px solid #ccc;border-radius:6px;box-sizing:border-box;font:inherit}
button{background:#b5651d;color:#fff;border:0;padding:9px 14px;border-radius:6px;cursor:pointer;font:inherit}
button.g{background:#555}button.r{background:#a33}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px;border-bottom:1px solid #eee;text-align:left}
.tag{padding:2px 8px;border-radius:99px;font-size:12px}.c1{background:#d8f3dc}.c0{background:#eee}.cm{background:#f8d7da}
.warn{background:#fff3cd;padding:10px;border-radius:8px;margin-bottom:12px}.ok{background:#d8f3dc;padding:10px;border-radius:8px;margin-bottom:12px}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
</style></head><body>
<header><b>☕ Cafe CRM</b><span>{{ 'DRY-RUN (no WhatsApp API keys)' if dry else 'LIVE · WhatsApp Cloud API' }}</span></header><main>
{% for m in get_flashed_messages() %}<div class="ok">{{m}}</div>{% endfor %}
<div class="cards">
<div class="card"><b>{{s.total}}</b>Contacts</div>
<div class="card"><b>{{s.optin}}</b>Opted in</div>
<div class="card"><b>{{s.eligible}}</b>Can message now</div>
<div class="card"><b>{{s.none}}</b>No consent yet</div>
<div class="card"><b>{{s.out}}</b>Unsubscribed</div></div>

<section><h3>Send campaign</h3>
<div class="warn">Sends only to <b>opted-in</b> contacts not messaged in the last {{gap}} days. WhatsApp requires an approved <i>template</i> for business-initiated messages.</div>
<form method="post" action="/send" onsubmit="return confirm('Send to '+{{s.eligible}}+' contacts?')">
<div class="row"><div><label>Approved template name</label><input name="template" placeholder="e.g. weekly_offer" required></div>
<div><label>Language code</label><input name="lang" value="en"></div>
<div><label>Template has {{ '{{1}}' }} (name)?</label><select name="use_name"><option value="1">Yes</option><option value="0">No</option></select></div>
<div><label>Tag filter (optional)</label><input name="tag"></div></div><br>
<button>Send to eligible contacts</button></form></section>

<section><h3>Get opt-ins (the safe way to grow the list)</h3>
{% if biz %}<p>Put this link / QR at the counter: <code>https://wa.me/{{biz}}?text=START</code><br>
Customer taps it, sends "START" → auto opted in. "STOP" unsubscribes.</p>{% else %}<p>Set WA_BUSINESS_NUMBER in .env to get the opt-in link.</p>{% endif %}</section>

<section><h3>Import contacts</h3>
<form method="post" action="/import" enctype="multipart/form-data">
<div class="row"><div><label>Source label</label><input name="source" value="manual"></div>
<div><label>Default country code</label><input name="cc" value="91"></div>
<div><label>Consent for this batch</label><select name="consent"><option value="0">Not opted in (default)</option>
<option value="1">I confirm these customers gave their number for offers</option></select></div></div><br>
<textarea name="text" rows="4" placeholder="One per line:  Rahul, 98xxxxxxxx   or just the number"></textarea><br><br>
<input type="file" name="file" accept=".xlsx,.csv"> <br><br><button>Import</button></form></section>

<section><h3>Contacts</h3>
<form method="get"><div class="row"><input name="q" value="{{q}}" placeholder="search name/number">
<select name="f"><option value="">All</option><option value="1" {{'selected' if f=='1'}}>Opted in</option><option value="0" {{'selected' if f=='0'}}>No consent</option><option value="-1" {{'selected' if f=='-1'}}>Unsubscribed</option></select>
<button>Filter</button><a href="/export"><button type="button" class="g">Export CSV</button></a></div></form><br>
<table><tr><th>Name</th><th>Phone</th><th>Source</th><th>Consent</th><th>Last sent</th><th></th></tr>
{% for c in rows %}<tr><td>{{c.name}}</td><td>+{{c.phone}}</td><td>{{c.source}}</td>
<td><span class="tag {{'c1' if c.consent==1 else 'cm' if c.consent==-1 else 'c0'}}">{{'opted in' if c.consent==1 else 'unsubscribed' if c.consent==-1 else 'none'}}</span></td>
<td>{{c.last_sent_at or '-'}}</td>
<td><form method="post" action="/consent/{{c.id}}" style="display:inline">
<button class="g" name="v" value="1">Opt in</button> <button class="r" name="v" value="-1">Unsub</button></form></td></tr>{% endfor %}</table>
<p>Showing {{rows|length}} of {{s.total}}.</p></section>

<section><h3>Recent messages</h3><table><tr><th>When</th><th>Phone</th><th>Template</th><th>Status</th><th>Error</th></tr>
{% for m in msgs %}<tr><td>{{m.sent_at}}</td><td>+{{m.phone}}</td><td>{{m.template}}</td><td>{{m.status}}</td><td>{{m.error}}</td></tr>{% endfor %}</table></section>
</main></body></html>"""


@app.get("/health")
def health():
    return "ok"


@app.route("/")
@auth
def index():
    q, f = request.args.get("q", "").strip(), request.args.get("f", "")
    sql, args = "SELECT * FROM contacts WHERE 1=1", []
    if q:
        sql += " AND (name LIKE ? OR phone LIKE ?)"; args += [f"%{q}%", f"%{q}%"]
    if f in ("1", "0", "-1"):
        sql += " AND consent=?"; args.append(int(f))
    with db() as c:
        rows = c.execute(sql + " ORDER BY id DESC LIMIT 300", args).fetchall()
        cl, ca = eligible_clause()
        s = {"total": c.execute("SELECT COUNT(*) FROM contacts").fetchone()[0],
             "optin": c.execute("SELECT COUNT(*) FROM contacts WHERE consent=1").fetchone()[0],
             "none": c.execute("SELECT COUNT(*) FROM contacts WHERE consent=0").fetchone()[0],
             "out": c.execute("SELECT COUNT(*) FROM contacts WHERE consent=-1").fetchone()[0],
             "eligible": c.execute(f"SELECT COUNT(*) FROM contacts WHERE {cl}", ca).fetchone()[0]}
        msgs = c.execute("SELECT m.*,c.phone FROM messages m JOIN contacts c ON c.id=m.contact_id ORDER BY m.id DESC LIMIT 30").fetchall()
    return render_template_string(PAGE, rows=rows, s=type("S", (), s), msgs=msgs, q=q, f=f,
                                  dry=DRY_RUN, gap=GAP_DAYS, biz=BIZ_NUMBER)


@app.post("/import")
@auth
def do_import():
    rows = parse_pasted(request.form.get("text", ""))
    fl = request.files.get("file")
    if fl and fl.filename:
        if fl.filename.lower().endswith(".xlsx"):
            import openpyxl
            ws = openpyxl.load_workbook(fl, read_only=True).active
            for r in list(ws.iter_rows(values_only=True))[1:]:
                phone = next((str(x) for x in r if x and re.fullmatch(r"\+?\d[\d\s\-]{7,}", str(x))), None)
                name = next((str(x) for x in r if x and isinstance(x, str) and not re.search(r"\d", x)), "")
                if phone:
                    rows.append((name, phone))
        else:
            for r in csv.reader(io.StringIO(fl.read().decode("utf-8", "ignore"))):
                if len(r) >= 2:
                    rows.append((r[0], r[1]))
                elif r:
                    rows.append(("", r[0]))
    consent = int(request.form.get("consent", 0))
    note = "attested by owner at import" if consent == 1 else ""
    a, d, b = import_rows(rows, request.form.get("source", "manual"), consent, note, request.form.get("cc", "91") or "91")
    flash(f"Imported {a} new, {d} duplicates skipped, {b} invalid skipped.")
    return redirect(url_for("index"))


@app.post("/consent/<int:cid>")
@auth
def set_consent(cid):
    v = int(request.form["v"])
    with db() as c:
        c.execute("UPDATE contacts SET consent=?,consent_at=?,consent_note=? WHERE id=?",
                  (v, now(), "set manually in CRM", cid))
    return redirect(request.referrer or url_for("index"))


@app.post("/send")
@auth
def send():
    template, lang = request.form["template"].strip(), request.form.get("lang", "en").strip() or "en"
    use_name = request.form.get("use_name") == "1"
    tag = request.form.get("tag", "").strip()
    cl, ca = eligible_clause()
    sql = f"SELECT * FROM contacts WHERE {cl}"
    if tag:
        sql += " AND tags LIKE ?"; ca.append(f"%{tag}%")
    sent = failed = 0
    with db() as c:
        for ct in c.execute(sql, ca).fetchall():
            if DRY_RUN:
                st, wid, err = "dry-run", None, ""
            else:
                try:
                    st, wid, err = send_template(ct["phone"], template, lang, ct["name"], use_name)
                except Exception as e:
                    st, wid, err = "failed", None, str(e)[:300]
                time.sleep(0.2)  # gentle pacing
            c.execute("INSERT INTO messages(contact_id,template,status,wa_id,error) VALUES(?,?,?,?,?)",
                      (ct["id"], template, st, wid, err))
            if st in ("sent", "dry-run"):
                if st == "sent":
                    c.execute("UPDATE contacts SET last_sent_at=? WHERE id=?", (now(), ct["id"]))
                sent += 1
            else:
                failed += 1
    flash(f"{'DRY-RUN: would send' if DRY_RUN else 'Sent'} {sent}, failed {failed}.")
    return redirect(url_for("index"))


@app.get("/export")
@auth
def export():
    out = io.StringIO(); w = csv.writer(out)
    w.writerow(["name", "phone", "source", "consent", "last_sent_at"])
    with db() as c:
        for r in c.execute("SELECT * FROM contacts"):
            w.writerow([r["name"], r["phone"], r["source"], r["consent"], r["last_sent_at"]])
    return Response(out.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=contacts.csv"})


# ---------- WhatsApp webhook (public, verified by token) ----------
@app.get("/webhook")
def wh_verify():
    if request.args.get("hub.verify_token") == VERIFY and VERIFY:
        return request.args.get("hub.challenge", ""), 200
    return "forbidden", 403


@app.post("/webhook")
def wh_receive():
    data = request.get_json(silent=True) or {}
    with db() as c:
        for ent in data.get("entry", []):
            for ch in ent.get("changes", []):
                v = ch.get("value", {})
                for m in v.get("messages", []):
                    phone = normalize_phone("+" + m.get("from", ""))
                    text = (m.get("text", {}).get("body", "") or "").strip().lower()
                    name = next((x.get("profile", {}).get("name", "") for x in v.get("contacts", [])), "")
                    if not phone:
                        continue
                    c.execute("INSERT OR IGNORE INTO contacts(name,phone,source) VALUES(?,?,?)", (name, phone, "inbound"))
                    if text in OPT_IN_WORDS:
                        c.execute("UPDATE contacts SET consent=1,consent_at=?,consent_note=? WHERE phone=?",
                                  (now(), "replied: " + text, phone))
                    elif text in OPT_OUT_WORDS:
                        c.execute("UPDATE contacts SET consent=-1,consent_at=?,consent_note=? WHERE phone=?",
                                  (now(), "replied: " + text, phone))
                for st in v.get("statuses", []):
                    if st.get("status") == "failed":
                        err = (st.get("errors") or [{}])[0].get("title", "")
                        c.execute("UPDATE messages SET status='failed',error=? WHERE wa_id=?", (err, st.get("id")))
    return jsonify(ok=True)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)))
