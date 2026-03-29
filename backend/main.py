from flask import Flask, jsonify, request
from flask_cors import CORS
import os
import json
import requests
from datetime import datetime, timedelta
import re
import smtplib, ssl, uuid
from email.message import EmailMessage
from dotenv import load_dotenv
from apscheduler.schedulers.background import BackgroundScheduler
from threading import Lock

FS_LOCK = Lock()  # απλό file lock για ασφαλή writes



load_dotenv()  # reads .env into process env
SEND_ON_FIRST_RUN = os.getenv("AUTO_EMAIL_ON_FIRST_RUN", "false").strip().lower() == "true"





#app = Flask(__name__)
#CORS(app)

app = Flask(__name__)



# e.g. export ALLOWED_ORIGINS="http://localhost:3000,https://acronis.yourcompany.com"
origins_env = os.getenv("ALLOWED_ORIGINS", "http://localhost:3000")
ALLOWED_ORIGINS = [o.strip() for o in origins_env.split(",") if o.strip()]

CORS(app, resources={r"/api/*": {"origins": ALLOWED_ORIGINS}})


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TENANTS_FILE = os.path.join(BASE_DIR, "data", "tenants.json")
OFFLINE_STATE_FILE = os.path.join(BASE_DIR, "data", "approved_offline_state.json")
USERS_FILE = os.path.join(BASE_DIR, "data", "users.json")
APPROVED_DEVICES_FILE = os.path.join(BASE_DIR, "data", "approved_devices.json")
LOGS_FILE = os.path.join(BASE_DIR, "data", "logs.json")
TEMPLATES_FILE = os.path.join(BASE_DIR, "data", "templates.json")
DEVICE_STATE_FILE = os.path.join(BASE_DIR, "data", "device_state.json")
RECOVERED_FILE = os.path.join(BASE_DIR, "data", "recovered.json")






def validate_password(pw: str):
    if not isinstance(pw, str):
        return False, "Invalid password format"
    if len(pw) < 8 or len(pw) > 16:
        return False, "Password must be 8–16 characters"
    if re.search(r"\s", pw):
        return False, "Password cannot contain spaces"

    digits   = len(re.findall(r"\d", pw))
    uppers   = len(re.findall(r"[A-Z]", pw))
    lowers   = len(re.findall(r"[a-z]", pw))
    symbols  = len(re.findall(r"[^\w\s]", pw))  # punctuation, not letters/digits/underscore/space

    if uppers < 1:
        return False, "Password must contain at least 1 uppercase letter"
    if lowers < 2:
        return False, "Password must contain at least 2 lowercase letters"
    if digits < 2:
        return False, "Password must contain at least 2 numbers"
    if symbols < 1:
        return False, "Password must contain at least 1 symbol"

    return True, ""


def log_action(user, action, details):
    cutoff = datetime.now() - timedelta(days=90)  # ~3 months
    logs = []
    if os.path.exists(LOGS_FILE):
        with open(LOGS_FILE, "r") as f:
            try:
                logs = json.load(f)
            except:
                logs = []

    def _parse(ts):
        try:
            return datetime.fromisoformat(ts)
        except:
            return None

    logs = [l for l in logs if _parse(l.get("timestamp")) and _parse(l["timestamp"]) >= cutoff]

    logs.append({
        "timestamp": datetime.now().isoformat(),
        "user": user,
        "action": action,
        "details": details
    })

    # 🔒 κλείδωμα ΠΡΙΝ το write
    with FS_LOCK:
        with open(LOGS_FILE, "w") as f:
            json.dump(logs, f, indent=2)


def _load_json(path, default):
    try:
        if os.path.exists(path):
            with open(path, "r") as f:
                return json.load(f)
    except:
        pass
    return default

def _save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with FS_LOCK:  # 🔒
        with open(path, "w") as f:
            json.dump(data, f, indent=2)



def _send_auto_for_current_offline(tenant_name: str):
    """
    Στέλνει ΑΜΕΣΑ auto-email για ΟΛΑ τα approved devices του tenant που είναι
    ήδη Offline (ΟΧΙ Missing) και δεν έχουν 'emailed_offline_at'.
    Χρησιμοποιεί το default template του tenant (ID ή όνομα) με fallback "OFFLINE DEFAULT".
    """
    try:
        tenants = load_tenants()
        tenant = next((t for t in tenants if t.get("name") == tenant_name), None)
        if not tenant:
            return False, "Tenant not found"

        if (tenant.get("monitoring_mode", "manual") or "manual").strip().lower() != "automatic":
            return False, "Tenant is not in automatic mode"

        recipients = tenant.get("auto_contacts", []) or []
        if not recipients:
            return False, "No auto_contacts configured"

        approved = load_approved()
        approved_for_tenant = [d for d in approved if str(d.get("tenant_id","")).strip() == tenant_name]
        if not approved_for_tenant:
            return False, "No approved devices for tenant"

        # refresh live + state πριν ελέγξουμε
        live_list = get_live_devices()
        update_device_state(
            [{"name": d["name"], "tenant_id": d["tenant_id"]} for d in approved_for_tenant],
            live_list
        )
        state = load_state()

        # Διάλεξε μόνο Offline (ποτέ Missing), χωρίς emailed_offline_at
        chosen = []
        for d in approved_for_tenant:
            k = f"{tenant_name}|{d['name']}"
            st = state.get(k, {})
            if st.get("status") == "Offline" and not st.get("emailed_offline_at"):
                chosen.append(d["name"])

        if not chosen:
            return False, "No pending offline devices to email"

        # Φτιάξε γραμμές με 'offline since'
        lines = []
        for n in chosen:
            st = state.get(f"{tenant_name}|{n}", {})
            since = st.get("offline_since")
            pretty = ""
            if since:
                try:
                    pretty = datetime.fromisoformat(since).strftime("%Y-%m-%d %H:%M")
                except:
                    pretty = since
            lines.append(f"- {n}" + (f" (offline since {pretty})" if pretty else ""))

        # Template: default του tenant (ID ή όνομα) → "OFFLINE DEFAULT" → built-in
        templates = load_templates()
        wanted = (tenant.get("default_template_offline_id") or "").strip()
        tmpl, how = _select_offline_template(templates, wanted, fallback_name="OFFLINE DEFAULT")
        if not tmpl:
            tmpl = {
                "type": "offline",
                "name": "Built-in default",
                "subject": "{TENANT_NAME} |ACRONIS | Devices Offline ({COUNT})",
                "body": (
                    "Καλησπέρα σας,\n\n"
                    "Θα θέλαμε να σας ενημερώσουμε πως σύμφωνα με την κονσόλα μας εμφανίζονται offline τα παρακάτω Devices ({COUNT}):\n"
                    "{DEVICE_LINES}\n\n"
                    "Σε περίπτωση που τα devices βρίσκονται σε λειτουργία, παρακαλούμε να πραγματοποιηθεί ένα restart του MMS service.\n\n"
                    "Βρισκόμαστε στη διάθεσή σας για οποιαδήποτε διευκρίνιση.\n\n"
                    "Με εκτίμηση, default"
                ),
            }

        log_action("system", "Auto template selection (mode switch)",
                   f"tenant={tenant_name}, want={repr(wanted)}, method={how}, using={tmpl.get('name','builtin')}")

        subject, body = render_email(tmpl, tenant_name, lines)
        send_email(recipients, subject, body)

        # Σημείωσε emailed_offline_at για de-dupe
        now_iso = datetime.now().isoformat()
        for n in chosen:
            k = f"{tenant_name}|{n}"
            st = state.get(k, {})
            st["emailed_offline_at"] = now_iso
            state[k] = st
        save_state(state)

        log_action("system", "Auto offline email (mode switch)",
                   f"tenant={tenant_name}, devices={len(chosen)}, to={len(recipients)}")

        return True, {"sent": chosen, "recipients": recipients}
    except Exception as e:
        log_action("system", "Auto email (mode switch) error", str(e))
        return False, str(e)



def load_templates():
    return _load_json(TEMPLATES_FILE, [])

def _is_offline_template(t):
    typ = t.get("type")
    return (typ is None) or (str(typ).strip().lower() == "offline")

def _select_offline_template(templates, wanted, fallback_name="OFFLINE DEFAULT"):
    want = (wanted or "").strip()

    # 1) by ID (exact)
    tmpl = next((t for t in templates
                 if _is_offline_template(t) and str(t.get("id")).strip() == want), None)
    if tmpl:
        return tmpl, "by_id"

    # 2) by NAME (case-insensitive)
    if want:
        wn = want.casefold()
        tmpl = next((t for t in templates
                     if _is_offline_template(t) and str(t.get("name","")).strip().casefold() == wn), None)
        if tmpl:
            return tmpl, "by_name"

    # 3) fallback name “OFFLINE DEFAULT”
    fb = (fallback_name or "").strip().casefold()
    if fb:
        tmpl = next((t for t in templates
                     if _is_offline_template(t) and str(t.get("name","")).strip().casefold() == fb), None)
        if tmpl:
            return tmpl, "fallback_name"

    # 4) built-in
    return None, "builtin"




def load_state():
    return _load_json(DEVICE_STATE_FILE, {})

def save_state(state):
    _save_json(DEVICE_STATE_FILE, state)

def load_recovered():
    return _load_json(RECOVERED_FILE, [])

def save_recovered(rows):
    _save_json(RECOVERED_FILE, rows)



def load_tenants():
    if not os.path.exists(TENANTS_FILE):
        return []
    with open(TENANTS_FILE, "r") as f:
        return json.load(f)

def save_tenants(tenants):
    with open(TENANTS_FILE, "w") as f:
        json.dump(tenants, f, indent=2)

def load_users():
    if not os.path.exists(USERS_FILE):
        return []
    with open(USERS_FILE, "r") as f:
        return json.load(f)

def get_live_devices():
    tenants = load_tenants()
    all_devices = []

    for tenant in tenants:
        try:
            client_id = tenant["client_id"]
            secret = tenant["secret"]
            datacenter = tenant["datacenter"]

            token_url = f"{datacenter}/api/2/idp/token"
            payload = {"grant_type": "client_credentials"}
            response = requests.post(token_url, data=payload, auth=(client_id, secret))
            response.raise_for_status()

            token = response.json().get("access_token")
            if not token:
                continue

            headers = {"Authorization": f"Bearer {token}"}
            device_url = f"{datacenter}/api/agent_manager/v2/agents"
            device_response = requests.get(device_url, headers=headers)
            device_response.raise_for_status()

            agents = device_response.json().get("items", [])
            for agent in agents:
                all_devices.append({
                    "name": agent.get("hostname", agent.get("name", "Unknown")),
                    "tenant_id": tenant["name"],
                    "status": "Online" if agent.get("online", False) else "Offline"
                })
        except:
            continue

    return all_devices


def render_email(template, tenant_name, device_lines):
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    sub = (template.get("subject") or "")
    body = (template.get("body") or "")

    # device_lines may be list of dicts OR list of strings
    if device_lines and isinstance(device_lines[0], dict):
        names = [str(d.get("name", "")) for d in device_lines]
        lines_text = "\n".join(
            f"- {d.get('name','')}" + (f" (offline since {d.get('since')})" if d.get('since') else "")
            for d in device_lines
        )
    else:
        names = [str(x).lstrip("- ").split(" (offline", 1)[0] for x in device_lines]
        lines_text = "\n".join(str(x) for x in device_lines)

    subs = {
        "{TENANT_NAME}": tenant_name,
        "{DEVICE_LIST}": ", ".join(names),
        "{COUNT}": str(len(names)),
        "{NOW}": now_str,
        "{DEVICE_LINES}": lines_text,
    }
    for k, v in subs.items():
        sub = sub.replace(k, v)
        body = body.replace(k, v)
    return sub, body


def send_email(to_list, subject, body):
    host = os.getenv("SMTP_HOST", "smtp.gmail.com")
    port = int(os.getenv("SMTP_PORT", "587"))
    user = os.getenv("SMTP_USER", "")
    pwd  = os.getenv("SMTP_PASS", "")

    if not user or not pwd:
        raise RuntimeError("SMTP credentials not configured (SMTP_USER/SMTP_PASS)")

    msg = EmailMessage()
    msg["From"] = user
    msg["To"] = ", ".join(to_list)
    msg["Subject"] = subject
    msg.set_content(body)

    context = ssl.create_default_context()
    with smtplib.SMTP(host, port) as server:
        server.starttls(context=context)
        server.login(user, pwd)
        server.send_message(msg)




def update_device_state(approved, live):
    """
    approved: list of approved device dicts (name, tenant_id)
    live:     list of live device dicts (name, tenant_id, status=Online/Offline)
    """
    now = datetime.now().isoformat()
    state = load_state()

    def key(tenant_id, name):
        return f"{str(tenant_id).strip()}|{str(name).strip()}"

    # index live status by key
    live_map = { key(d.get("tenant_id"), d.get("name")): d for d in live }

    # Walk approved devices (we only track those)
    for d in approved:
        k = key(d.get("tenant_id"), d.get("name"))
        cur = state.get(k, {})
        live_d = live_map.get(k)
        if not live_d:
            # treat "missing" as down
            if cur.get("status") != "Missing":
                # transition to Missing
                cur["status"] = "Missing"
                cur.setdefault("offline_since", now)
                # do not touch emailed_offline_at if already set
            # else stay Missing (keep original offline_since)
        else:
            live_status = (live_d.get("status") or "").strip()
            prev_status = (cur.get("status") or "").strip()
            if live_status.lower() == "offline":
                if prev_status not in {"Offline", "Missing"}:
                    # Online -> Offline
                    cur["status"] = "Offline"
                    cur["offline_since"] = now
                    cur["emailed_offline_at"] = cur.get("emailed_offline_at") or None
                else:
                    # remain Offline/Missing; keep earliest offline_since
                    cur["status"] = "Offline"
                    cur.setdefault("offline_since", now)
            else:
                # Online
                if prev_status in {"Offline", "Missing"}:
                    # transitioned up → record and reset de-dupe flag
                    cur["status"] = "Online"
                    cur["last_online_at"] = now
                    cur.pop("offline_since", None)
                    cur.pop("emailed_offline_at", None)
                    # append to recovered list
                    rec = load_recovered()
                    rec.append({
                        "id": uuid.uuid4().hex,
                        "tenant_id": d.get("tenant_id"),
                        "device": d.get("name"),
                        "online_at": now
                    })
                    save_recovered(rec)
                else:
                    cur["status"] = "Online"
        state[k] = cur

    save_state(state)  # save_state -> _save_json -> κάνει ήδη lock


    return state

def load_approved():
    return _load_json(APPROVED_DEVICES_FILE, [])

def key_norm(d):
    return f"{str(d.get('name','')).strip()}-{str(d.get('tenant_id','')).strip()}"


def normalize_templates_file():
    """
    Διαβάζει το templates.json και κάνει normalize το πεδίο type:
    strip() + lower(). Αν αλλάξει κάτι, ξανασώζει το αρχείο.
    """
    templates = load_templates()
    changed = False

    for t in templates:
        if "type" in t and t["type"] is not None:
            norm = str(t["type"]).strip().lower()
            if t["type"] != norm:
                t["type"] = norm
                changed = True

    if changed:
        _save_json(TEMPLATES_FILE, templates)

    return changed




@app.route("/api/approved-offline", methods=["GET"])
def approved_offline():
    try:
        tenant_filter = request.args.get("tenant")

        approved = load_approved()
        if tenant_filter:
            approved = [d for d in approved if str(d.get("tenant_id","")).strip() == str(tenant_filter).strip()]

        live_list = get_live_devices()

        # keep original behavior (Missing or Offline)
        live_map = { key_norm(d): d for d in live_list }
        offline = []
        for d in approved:
            k = key_norm(d)
            live = live_map.get(k)
            if live is None:
                offline.append({"name": d["name"], "tenant_id": d["tenant_id"], "status": "Missing"})
            elif (live.get("status") or "").lower() == "offline":
                offline.append({"name": live["name"], "tenant_id": live["tenant_id"], "status": "Offline"})

        # UPDATE state & attach offline_since
        # Build a minimal "approved" shape for updater
        approved_min = [{"name": d["name"], "tenant_id": d["tenant_id"]} for d in approved]
        update_device_state(approved_min, live_list)
        state = load_state()

        # after: state = load_state()

        def state_key(dv): 
            return f"{dv['tenant_id']}|{dv['name']}"
        
        for it in offline:
            st = state.get(state_key(it), {})
            it["offline_since"] = st.get("offline_since")
            it["emailed_offline_at"] = st.get("emailed_offline_at")  # NEW → used for the ✅ column


        return jsonify({"success": True, "devices": offline, "count": len(offline)})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500




@app.route("/api/delete-user", methods=["POST"])
def delete_user():
    try:
        data = request.get_json(silent=True) or {}
        username_to_delete = (data.get("username") or "").strip()

        if not username_to_delete:
            return jsonify({"success": False, "message": "Username is required"}), 400

        users = load_users()
        target = next((u for u in users if u.get("username") == username_to_delete), None)
        if not target:
            return jsonify({"success": False, "message": "User not found"}), 404

        # 🚫 hard-stop: never delete a master user
        if target.get("role") == "master":
            return jsonify({"success": False, "message": "Cannot delete master user"}), 403

        updated_users = [u for u in users if u.get("username") != username_to_delete]

        with open(USERS_FILE, "w") as f:
            json.dump(updated_users, f, indent=2)

        log_action("system", "Delete user", username_to_delete)
        return jsonify({"success": True, "message": "User deleted successfully"})

    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500









@app.route("/api/login", methods=["POST"])
def login():
    data = request.get_json()
    username = data.get("username")
    password = data.get("password")

    users = load_users()
    for user in users:
        if user["username"] == username and user["password"] == password:
            return jsonify({"success": True, "role": user["role"], "username": user["username"]})

    return jsonify({"success": False, "message": "Invalid credentials"}), 401

@app.route("/api/tenants", methods=["GET"])
def get_tenants():
    tenants = load_tenants()
    safe = [{
        "name": t.get("name"),
        "datacenter": t.get("datacenter"),
        "contacts": t.get("contacts", []),
        "monitoring_mode": t.get("monitoring_mode", "manual"),
        "auto_contacts": t.get("auto_contacts", []),
        "default_template_offline_id": t.get("default_template_offline_id"),
        "default_template_online_id": t.get("default_template_online_id"),
    } for t in tenants]
    return jsonify(safe)


@app.route("/api/add-tenant", methods=["POST"])
def add_tenant():
    data = request.get_json()
    name = data.get("name")
    client_id = data.get("client_id")
    secret = data.get("secret")
    datacenter = data.get("datacenter", "https://eu8-cloud.acronis.com")

    # NEW fields
    contacts = data.get("contacts", [])  # list of emails
    monitoring_mode = data.get("monitoring_mode", "manual")  # "manual" | "automatic"
    auto_contacts = data.get("auto_contacts", [])           # subset of contacts
    default_off = data.get("default_template_offline_id", "tmpl_off_default")
    default_on  = data.get("default_template_online_id",  "tmpl_on_default")

    if not name or not client_id or not secret:
        return jsonify({"success": False, "message": "Missing required fields"}), 400

    tenants = load_tenants()
    if any(t["name"] == name for t in tenants):
        return jsonify({"success": False, "message": "Tenant already exists"}), 400

    # ensure auto_contacts ⊆ contacts
    if any(ac not in contacts for ac in auto_contacts):
        return jsonify({"success": False, "message": "auto_contacts must be subset of contacts"}), 400

    tenants.append({
        "name": name,
        "client_id": client_id,
        "secret": secret,
        "datacenter": datacenter,
        # NEW
        "contacts": contacts,
        "monitoring_mode": monitoring_mode,
        "auto_contacts": auto_contacts,
        "default_template_offline_id": default_off,
        "default_template_online_id": default_on
    })
    save_tenants(tenants)
    return jsonify({"success": True, "message": "Tenant added successfully"})







@app.route("/api/update-tenant-settings", methods=["POST"])
def update_tenant_settings():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"success": False, "message": "Missing tenant name"}), 400

    tenants = load_tenants()
    def norm(x): return str(x or "").strip().casefold()
    t = next((x for x in tenants if norm(x.get("name")) == norm(name)), None)
    if not t:
        return jsonify({"success": False, "message": f"Tenant not found: {name}"}), 404

    # Κράτα το παλιό mode για να δούμε αν έγινε switch σε automatic
    old_mode = (t.get("monitoring_mode", "manual") or "manual").strip().lower()
    switched_to_auto = False

    # contacts
    if "contacts" in data:
        contacts = data["contacts"] or []
        if isinstance(contacts, str):
            contacts = [e.strip() for e in re.split(r'(?:\s*[,/;]\s*|\s-\s|\s+)', contacts) if e.strip()]
        contacts = list(dict.fromkeys(contacts))
        t["contacts"] = contacts
        # keep auto_contacts ⊆ contacts
        t["auto_contacts"] = [e for e in t.get("auto_contacts", []) if e in contacts]

    # monitoring_mode
    if "monitoring_mode" in data:
        mode = (data["monitoring_mode"] or "").strip().lower()
        if mode not in {"manual", "automatic"}:
            return jsonify({"success": False, "message": "Invalid monitoring_mode"}), 400
        t["monitoring_mode"] = mode
        switched_to_auto = (old_mode != "automatic" and mode == "automatic")

    # auto_contacts
    if "auto_contacts" in data:
        auto = data["auto_contacts"] or []
        if isinstance(auto, str):
            auto = [e.strip() for e in re.split(r'(?:\s*[,/;]\s*|\s-\s|\s+)', auto) if e.strip()]
        auto = list(dict.fromkeys(auto))
        if any(ac not in t.get("contacts", []) for ac in auto):
            return jsonify({"success": False, "message": "auto_contacts must be subset of contacts"}), 400
        t["auto_contacts"] = auto

    # default templates
    if "default_template_offline_id" in data:
        t["default_template_offline_id"] = (data["default_template_offline_id"] or "").strip()

    if "default_template_online_id" in data:
        t["default_template_online_id"] = data["default_template_online_id"]

    save_tenants(tenants)

    # Αν ΜΟΛΙΣ γυρίσαμε σε automatic → στείλε άμεσα για τα ήδη Offline (χωρίς baseline/deltas)
    if switched_to_auto:
        ok, info = _send_auto_for_current_offline(name)
        # Δεν κάνω raise error αν δεν υπάρχει κάτι να σταλεί – απλώς ενημερώνω
        return jsonify({"success": True, "auto_triggered": True, "result": info if ok else str(info)})

    return jsonify({"success": True})



@app.route("/api/devices", methods=["POST"])
def get_devices():
    data = request.get_json()
    tenant_name = data.get("tenant_name")
    tenants = load_tenants()

    tenant = next((t for t in tenants if t["name"] == tenant_name), None)
    if not tenant:
        return jsonify({"error": "Tenant not found"}), 404

    try:
        client_id = tenant["client_id"]
        secret = tenant["secret"]
        datacenter = tenant["datacenter"]

        token_url = f"{datacenter}/api/2/idp/token"
        payload = {"grant_type": "client_credentials"}
        response = requests.post(token_url, data=payload, auth=(client_id, secret))
        response.raise_for_status()

        token_json = response.json()
        token = token_json.get("access_token")
        if not token:
            return jsonify({"success": False, "message": f"No access token in response: {token_json}"}), 500

        headers = {"Authorization": f"Bearer {token}"}
        device_url = f"{datacenter}/api/agent_manager/v2/agents"
        device_response = requests.get(device_url, headers=headers)
        device_response.raise_for_status()

        agents = device_response.json().get("items", [])
        devices = [
            {
                "name": agent.get("hostname", agent.get("name", "Unknown")),
                "status": "Online" if agent.get("online", False) else "Offline"
            }
            for agent in agents
        ]

        return jsonify({"success": True, "devices": devices})

    except requests.exceptions.RequestException as req_err:
        return jsonify({"success": False, "message": f"Request error: {str(req_err)}"}), 500
    except Exception as e:
        return jsonify({"success": False, "message": f"Unexpected error: {str(e)}"}), 500

@app.route("/api/users", methods=["GET"])
def get_users():
    try:
        users = load_users()
        safe = [{"username": u.get("username"), "role": u.get("role")} for u in users]
        return jsonify(safe)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

    
@app.route("/api/add-user", methods=["POST"])
def add_user():
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""
    role = (data.get("role") or "user").strip().lower()

    if not username or not password or not role:
        return jsonify({"success": False, "message": "Missing fields"}), 400

    # optional: constrain roles you support
    allowed_roles = {"user", "admin", "master"}
    if role not in allowed_roles:
        return jsonify({"success": False, "message": f"Invalid role. Allowed: {', '.join(sorted(allowed_roles))}"}), 400

    # ✅ enforce the password policy here
    ok, msg = validate_password(password)
    if not ok:
        return jsonify({"success": False, "message": msg}), 400

    users = load_users()
    if any(u.get("username") == username for u in users):
        return jsonify({"success": False, "message": "User already exists"}), 400

    users.append({
        "username": username,
        "password": password,   # (see note below about hashing)
        "role": role
    })

    with open(USERS_FILE, "w") as f:
        json.dump(users, f, indent=2)

    log_action("system", "Add user", f"{username} ({role})")
    return jsonify({"success": True, "message": "User added successfully"})



@app.route("/api/delete-tenant", methods=["POST"])
def delete_tenant():
    data = request.get_json(silent=True) or {}
    raw_name = data.get("name")
    name = (raw_name or "").strip()
    if not name:
        return jsonify({"success": False, "message": "Tenant name is required"}), 400

    # normalizer: trim + case-insensitive
    def norm(x): 
        return str(x).strip().casefold()

    cleanup = {}

    # --- tenants.json ---
    tenants = load_tenants()
    if not any(norm(t.get("name")) == norm(name) for t in tenants):
        return jsonify({"success": False, "message": "Tenant not found"}), 404
    kept_tenants = [t for t in tenants if norm(t.get("name")) != norm(name)]
    save_tenants(kept_tenants)

    # --- approved_devices.json: drop this tenant's entries ---
    approved = _load_json(APPROVED_DEVICES_FILE, [])
    kept_approved = [d for d in approved if norm(d.get("tenant_id")) != norm(name)]
    cleanup["approved_removed"] = len(approved) - len(kept_approved)
    _save_json(APPROVED_DEVICES_FILE, kept_approved)

    # --- device_state.json: keys look like "Tenant|Device" ---
    state = load_state()
    keys_to_del = [k for k in list(state.keys())
                   if norm(k.split("|", 1)[0]) == norm(name)]
    for k in keys_to_del:
        state.pop(k, None)
    save_state(state)
    cleanup["state_removed"] = len(keys_to_del)

    # --- recovered.json: rows have tenant_id ---
    rec = load_recovered()
    kept_rec = [r for r in rec if norm(r.get("tenant_id")) != norm(name)]
    cleanup["recovered_removed"] = len(rec) - len(kept_rec)
    save_recovered(kept_rec)

    # --- notes.json: note per tenant (key is tenant name) ---
    notes = _load_json(NOTES_FILE, {})
    removed_note_keys = [k for k in list(notes.keys()) if norm(k) == norm(name)]
    for k in removed_note_keys:
        notes.pop(k, None)
    _save_json(NOTES_FILE, notes)
    cleanup["notes_deleted"] = len(removed_note_keys)

    # --- approved_offline_state.json (baseline): remove tenant scope + ALL entries for this tenant ---
    baseline = _load_json(OFFLINE_STATE_FILE, {})
    # Remove per-tenant entry
    had_tenant_entry = any(norm(k) == norm(name) for k in baseline.keys() if k != "ALL")
    for k in list(baseline.keys()):
        if k != "ALL" and norm(k) == norm(name):
            baseline.pop(k, None)
    cleanup["baseline_tenant_removed"] = 1 if had_tenant_entry else 0

    # Clean the "ALL" list (items look like "<device>-<tenant>")
    all_list = baseline.get("ALL", []) or []
    new_all, removed_all = [], 0
    for item in all_list:
        try:
            _, tenant_id = item.rsplit("-", 1)
        except ValueError:
            tenant_id = ""
        if norm(tenant_id) == norm(name):
            removed_all += 1
        else:
            new_all.append(item)
    baseline["ALL"] = new_all
    cleanup["baseline_all_removed"] = removed_all

    _save_json(OFFLINE_STATE_FILE, baseline)

    log_action("system", "Delete tenant + cascade", f"name={name}, cleanup={cleanup}")
    return jsonify({"success": True, "message": "Tenant deleted", "cleanup": cleanup})





@app.route("/", methods=["GET"])
def home():
    return jsonify({"message": "Backend is running"})



@app.route("/api/logs", methods=["GET"])
def get_logs():
    try:
        if not os.path.exists(LOGS_FILE):
            return jsonify([])

        with open(LOGS_FILE, "r") as f:
            logs = json.load(f)

        cutoff = datetime.now() - timedelta(days=90)

        def _parse(ts):
            try:
                return datetime.fromisoformat(ts)
            except:
                return None

        recent = [l for l in logs if _parse(l.get("timestamp")) and _parse(l["timestamp"]) >= cutoff]
        return jsonify(recent)
    except Exception as e:
        return jsonify({"error": str(e)}), 500



@app.route("/api/approved-devices", methods=["GET"])
def get_approved_devices():
    if not os.path.exists(APPROVED_DEVICES_FILE):
        return jsonify([])
    with open(APPROVED_DEVICES_FILE, "r") as f:
        return jsonify(json.load(f))


@app.route("/api/approved-devices-live", methods=["GET"])
def get_approved_devices_live():
    try:
        if not os.path.exists(APPROVED_DEVICES_FILE):
            return jsonify({"success": True, "devices": []})

        with open(APPROVED_DEVICES_FILE, "r") as f:
            approved = json.load(f)

        live_devices = get_live_devices()

        def key(d):
            return f"{str(d.get('name','')).strip()}-{str(d.get('tenant_id','')).strip()}"

        approved_keys = set(key(d) for d in approved)
        filtered = [d for d in live_devices if key(d) in approved_keys]

        return jsonify({"success": True, "devices": filtered})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500



@app.route("/api/save-approved-devices", methods=["POST"])
def save_approved_devices():
    data = request.get_json()
    user = data.get("user", "unknown")
    incoming = data.get("devices", [])

    if not isinstance(incoming, list):
        return jsonify({"success": False, "message": "Invalid format"}), 400

    try:
        # Load existing approved
        existing = []
        if os.path.exists(APPROVED_DEVICES_FILE):
            with open(APPROVED_DEVICES_FILE, "r") as f:
                try:
                    existing = json.load(f)
                except:
                    existing = []

        # Unique key: name-tenant_id (normalized)
        def key_of(d):
            return f"{str(d.get('name','')).strip()}-{str(d.get('tenant_id','')).strip()}"

        existing_by_key = {key_of(d): d for d in existing}
        incoming_by_key = {key_of(d): d for d in incoming}

        # ADDITIVE MERGE
        merged_by_key = existing_by_key.copy()
        merged_by_key.update(incoming_by_key)

        merged_list = list(merged_by_key.values())
        with open(APPROVED_DEVICES_FILE, "w") as f:
            json.dump(merged_list, f, indent=2)

        log_action(user, "Saved approved devices", f"{len(merged_list)} total after merge")
        return jsonify({"success": True})

    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500
    





@app.route("/api/cleanup-missing-approved", methods=["POST"])
def cleanup_missing_approved():
    """
    Deletes from approved_devices.json any devices that no longer exist in live devices.
    Optional JSON body:
      {
        "user": "alice",
        "tenant": "Tenant A"   # optional; if omitted, cleanup for all tenants
      }
    """
    data = request.get_json(silent=True) or {}
    user = data.get("user", "unknown")
    tenant_scope = data.get("tenant", None)

    try:
        # Load current approved list
        approved = []
        if os.path.exists(APPROVED_DEVICES_FILE):
            with open(APPROVED_DEVICES_FILE, "r") as f:
                try:
                    approved = json.load(f)
                except:
                    approved = []

        # No-op if nothing approved yet
        if not approved:
            return jsonify({"success": True, "removed": 0, "kept": 0})

        # Fetch live devices once
        live_devices = get_live_devices()
        live_keys = set(
            f"{str(d.get('name','')).strip()}-{str(d.get('tenant_id','')).strip()}"
            for d in live_devices
        )

        def key_of(d):
            return f"{str(d.get('name','')).strip()}-{str(d.get('tenant_id','')).strip()}"

        # If tenant_scope is provided, only remove missing for that tenant
        kept = []
        removed = []
        for d in approved:
            if tenant_scope and str(d.get("tenant_id","")).strip() != str(tenant_scope).strip():
                # Different tenant → keep as-is
                kept.append(d)
                continue

            if key_of(d) in live_keys:
                kept.append(d)
            else:
                removed.append(d)

        # Save updated list
        with open(APPROVED_DEVICES_FILE, "w") as f:
            json.dump(kept, f, indent=2)

        log_action(user, "Cleanup missing approved",
                   f"tenant={tenant_scope or 'ALL'}, removed={len(removed)}, kept={len(kept)}")

        # Return details
        return jsonify({
            "success": True,
            "removed": len(removed),
            "kept": len(kept),
            "removed_items": removed  # useful if you want to display which were removed
        })

    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500


@app.route("/api/remove-approved-devices", methods=["POST"])
def remove_approved_devices():
    data = request.get_json()
    user = data.get("user", "unknown")
    to_remove = data.get("devices", [])

    if not isinstance(to_remove, list):
        return jsonify({"success": False, "message": "Invalid format"}), 400

    try:
        current = []
        if os.path.exists(APPROVED_DEVICES_FILE):
            with open(APPROVED_DEVICES_FILE, "r") as f:
                try:
                    current = json.load(f)
                except:
                    current = []

        def key_of(d):
            return f"{str(d.get('name','')).strip()}-{str(d.get('tenant_id','')).strip()}"

        remove_keys = set(key_of(d) for d in to_remove)
        kept = [d for d in current if key_of(d) not in remove_keys]
        removed_count = len(current) - len(kept)

        with open(APPROVED_DEVICES_FILE, "w") as f:
            json.dump(kept, f, indent=2)

        log_action(user, "Removed approved devices", f"{removed_count} removed")
        return jsonify({"success": True, "removed": removed_count})

    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500



NOTES_FILE = os.path.join(BASE_DIR, "data", "notes.json")

@app.route("/api/save-note", methods=["POST"])
def save_note():
    try:
        data = request.get_json()
        tenant = data.get("tenant")
        note = data.get("note")
        user = data.get("user", "unknown")

        if not tenant:
            return jsonify({"success": False, "message": "Tenant is required"}), 400

        if os.path.exists(NOTES_FILE):
            with open(NOTES_FILE, "r") as f:
                notes = json.load(f)
        else:
            notes = {}

        notes[tenant] = note

        with open(NOTES_FILE, "w") as f:
            json.dump(notes, f, indent=2)

        log_action(user, "Saved tenant note", f"{tenant}")
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500


@app.route("/api/notes", methods=["GET"])
def get_notes():
    try:
        if not os.path.exists(NOTES_FILE):
            return jsonify({})
        with open(NOTES_FILE, "r") as f:
            return jsonify(json.load(f))
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/devices-live", methods=["GET"])
def get_all_live_devices():
    try:
        live_devices = get_live_devices()
        return jsonify({"success": True, "devices": live_devices})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500

@app.route("/api/logout", methods=["POST"])
def api_logout():
    try:
        data = request.get_json(silent=True) or {}
        user = data.get("user", "unknown")
        log_action(user, "Logout", "User logged out")
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500


@app.route("/api/change-password", methods=["POST"])
def change_password():
    try:
        data = request.get_json(silent=True) or {}
        username = (data.get("username") or "").strip()
        old_pw = data.get("old_password") or ""
        new_pw = data.get("new_password") or ""

        if not username or not old_pw or not new_pw:
            return jsonify({"success": False, "message": "Missing fields"}), 400

        users = load_users()
        user = next((u for u in users if u.get("username") == username), None)
        if not user:
            return jsonify({"success": False, "message": "User not found"}), 404

        if user.get("password") != old_pw:
            return jsonify({"success": False, "message": "Current password is incorrect"}), 400
        if new_pw == old_pw:
            return jsonify({"success": False, "message": "New password must be different"}), 400

        ok, msg = validate_password(new_pw)
        if not ok:
            return jsonify({"success": False, "message": msg}), 400

        user["password"] = new_pw
        with open(USERS_FILE, "w") as f:
            json.dump(users, f, indent=2)

        log_action(username, "Change password", "User changed their password")
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500




    


@app.route("/api/recovered", methods=["GET"])
def api_recovered():
    rows = load_recovered()
    rows_sorted = sorted(rows, key=lambda r: r.get("online_at",""), reverse=True)
    return jsonify({"success": True, "items": rows_sorted})

@app.route("/api/recovered/delete", methods=["POST"])
def api_recovered_delete():
    data = request.get_json(silent=True) or {}
    rid = data.get("id")
    if not rid:
        return jsonify({"success": False, "message": "Missing id"}), 400
    rows = load_recovered()
    new_rows = [r for r in rows if r.get("id") != rid]
    save_recovered(new_rows)
    return jsonify({"success": True})








@app.route("/api/send-offline-email", methods=["POST"])
def send_offline_email():
    """
    Body:
    {
      "tenant": "Tenant A",
      "devices": ["PC-01","PC-02"],  # names only; all must belong to tenant & be Offline/Missing
      "template_id": "tmpl_off_default",  # can be template ID OR Name (e.g. "OFFLINE DEFAULT")
      "recipients": ["it@client.com", ...]  # must be subset of tenant.contacts
    }
    """
    try:
        data = request.get_json(silent=True) or {}
        tenant_name = (data.get("tenant") or "").strip()
        device_names = data.get("devices") or []
        template_wanted = (data.get("template_id") or "").strip()
        recipients = data.get("recipients") or []

        if not tenant_name or not device_names or not recipients:
            return jsonify({"success": False, "message": "Missing tenant/devices/recipients"}), 400

        tenants = load_tenants()
        tenant = next((t for t in tenants if t.get("name") == tenant_name), None)
        if not tenant:
            return jsonify({"success": False, "message": "Tenant not found"}), 404

        # recipients ⊆ contacts
        contacts = tenant.get("contacts", [])
        if any(r not in contacts for r in recipients):
            return jsonify({"success": False, "message": "Recipients must be among tenant contacts"}), 400

        # verify devices belong to tenant & are approved
        approved = load_approved()
        approved_set = set(f"{d['tenant_id']}|{d['name']}" for d in approved)
        requested_keys = [f"{tenant_name}|{n}" for n in device_names]
        if any(k not in approved_set for k in requested_keys):
            return jsonify({"success": False, "message": "One or more devices are not approved for this tenant"}), 400

        # ensure current status (use state) + de-dupe
        state = load_state()
        chosen, skipped = [], []
        for n in device_names:
            k = f"{tenant_name}|{n}"
            s = state.get(k, {})
            if (s.get("status") in {"Offline", "Missing"}) and (not s.get("emailed_offline_at")):
                chosen.append(n)
            else:
                skipped.append(n)

        if not chosen:
            return jsonify({
                "success": False,
                "message": "Nothing to send (all already emailed or not offline).",
                "skipped": skipped
            }), 400

        # build DEVICE_LINES with "offline since"
        lines = []
        for n in chosen:
            s = state.get(f"{tenant_name}|{n}", {})
            since = s.get("offline_since")
            pretty = ""
            if since:
                try:
                    pretty = datetime.fromisoformat(since).strftime("%Y-%m-%d %H:%M")
                except:
                    pretty = since
            lines.append(f"- {n}" + (f" (offline since {pretty})" if pretty else ""))

        # choose template: by id → by name → "OFFLINE DEFAULT" → built-in
        templates = load_templates()
        tmpl, how = _select_offline_template(templates, template_wanted, fallback_name="OFFLINE DEFAULT")
        if not tmpl:
            tmpl = {
                "type": "offline",
                "name": "Built-in default",
                "subject": "[{TENANT_NAME}] Devices Offline ({COUNT})",
                "body": (
                    "Καλησπέρα σας,\n\n"
                    "Θα θέλαμε να σας ενημερώσουμε πως σύμφωνα με την κονσόλα μας εμφανίζονται offline τα παρακάτω Devices ({COUNT}):\n"
                    "{DEVICE_LINES}\n\n"
                    "Σε περίπτωση που τα devices βρίσκονται σε λειτουργία, παρακαλούμε να πραγματοποιηθεί ένα restart του MMS service.\n\n"
                    "Βρισκόμαστε στη διάθεσή σας για οποιαδήποτε διευκρίνιση.\n\n"
                    "Με εκτίμηση, default"
                 
                ),
            }

        # breadcrumb in logs
        log_action("system", "Manual template selection",
                   f"tenant={tenant_name}, want={repr(template_wanted)}, method={how}, using={tmpl.get('name','builtin')}")

        subject, body = render_email(tmpl, tenant_name, lines)

        try:
            send_email(recipients, subject, body)
        except Exception as e:
            return jsonify({"success": False, "message": f"SMTP error: {e}"}), 500

        # mark de-dupe flag
        now = datetime.now().isoformat()
        for n in chosen:
            k = f"{tenant_name}|{n}"
            s = state.get(k, {})
            s["emailed_offline_at"] = now
            state[k] = s
        save_state(state)

        log_action("system", "Manual offline email sent",
                   f"tenant={tenant_name}, devices={len(chosen)}, to={len(recipients)}")
        return jsonify({"success": True, "sent": chosen, "skipped": skipped})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500



def compute_offline_summary_and_auto_email(tenant_filter=None):
    """
    Finds deltas for approved devices, updates state/baseline,
    and sends auto-emails ONLY for 'Offline' (never 'Missing').
    """
    scope_key = (tenant_filter or "ALL").strip()

    # --- Load approved (maybe scoped to tenant) ---
    if not os.path.exists(APPROVED_DEVICES_FILE):
        approved = []
        current_offline = []
        live_list = []
    else:
        with open(APPROVED_DEVICES_FILE, "r") as f:
            approved = json.load(f)

        if tenant_filter:
            approved = [
                d for d in approved
                if str(d.get("tenant_id","")).strip() == str(tenant_filter).strip()
            ]

        def key_norm(d):
            return f"{str(d.get('name','')).strip()}-{str(d.get('tenant_id','')).strip()}"

        live_list = get_live_devices()
        live_map = {key_norm(d): d for d in live_list}

        current_offline = []
        for d in approved:
            k = key_norm(d)
            live = live_map.get(k)
            if live is None:
                current_offline.append({
                    "name": str(d.get("name","")).strip(),
                    "tenant_id": str(d.get("tenant_id","")).strip(),
                    "status": "Missing"
                })
            elif str(live.get("status","")).strip().lower() == "offline":
                current_offline.append({
                    "name": str(live.get("name","")).strip(),
                    "tenant_id": str(live.get("tenant_id","")).strip(),
                    "status": "Offline"
                })

    # --- Persist transitions ---
    approved_for_scope = [{"name": d.get("name"), "tenant_id": d.get("tenant_id")} for d in approved]
    update_device_state(approved_for_scope, live_list)
    state = load_state()

    # --- Deltas vs baseline ---
    baseline = {}
    if os.path.exists(OFFLINE_STATE_FILE):
        try:
            with open(OFFLINE_STATE_FILE, "r") as f:
                baseline = json.load(f)
        except:
            baseline = {}

    prev_keys_list = baseline.get(scope_key)
    first_run = prev_keys_list is None
    prev_keys = set(prev_keys_list or [])

    def K(name, tenant_id):
        return f"{str(name).strip()}-{str(tenant_id).strip()}"

    curr_keys = set(K(d["name"], d["tenant_id"]) for d in current_offline)
    newly_offline_keys = curr_keys - prev_keys
    newly_recovered_keys = prev_keys - curr_keys
    offline_by_key = {K(d["name"], d["tenant_id"]): d for d in current_offline}

    def state_key(tenant_id, name):
        return f"{tenant_id}|{name}"

    newly_offline = []
    for key_ in newly_offline_keys:
        item = dict(offline_by_key[key_])
        st = state.get(state_key(item["tenant_id"], item["name"]), {})
        if st.get("offline_since"):
            item["offline_since"] = st["offline_since"]
        newly_offline.append(item)

    newly_recovered = []
    for x in newly_recovered_keys:
        n, t = x.split("-", 1)
        newly_recovered.append({"name": n, "tenant_id": t})

    # First run → build baseline only
    if first_run:
        newly_offline = []
        newly_recovered = []

    # --- Save new baseline ---
    with FS_LOCK:
        baseline[scope_key] = sorted(list(curr_keys))
        os.makedirs(os.path.join(BASE_DIR, "data"), exist_ok=True)
        with open(OFFLINE_STATE_FILE, "w") as f:
            json.dump(baseline, f, indent=2)

    if newly_offline or newly_recovered:
        detail = (f"scope={scope_key}, new_offline={len(newly_offline)}, "
                  f"recovered={len(newly_recovered)}, total_offline={len(curr_keys)}")
        log_action("system", "Approved offline delta", detail)

    # --- AUTO EMAIL (Offline only) ---
    try:
        notify_list = []
        if not first_run:
            notify_list = newly_offline  # only NEW events
        elif SEND_ON_FIRST_RUN:
            notify_list = [d for d in current_offline if d.get("status") == "Offline"]

        if notify_list:
            tenants = load_tenants()
            tenants_by_name = {t["name"]: t for t in tenants}
            templates = load_templates()

            # group by tenant
            grp = {}
            for d in notify_list:
                grp.setdefault(d["tenant_id"], []).append(d)

            for tenant_name, devices in grp.items():
                tenant = tenants_by_name.get(tenant_name)
                if not tenant or tenant.get("monitoring_mode") != "automatic":
                    continue

                recipients = tenant.get("auto_contacts", []) or []
                if not recipients:
                    continue

                # de-dupe + only Offline (and not already emailed)
                chosen = []
                for d in devices:
                    sk = f"{tenant_name}|{d['name']}"
                    st = state.get(sk, {})
                    if (st.get("status") == "Offline") and (not st.get("emailed_offline_at")):
                        chosen.append(d)
                if not chosen:
                    continue

                # build lines
                lines = []
                for d in chosen:
                    sk = f"{tenant_name}|{d['name']}"
                    st = state.get(sk, {})
                    since = st.get("offline_since")
                    pretty = ""
                    if since:
                        try:
                            pretty = datetime.fromisoformat(since).strftime("%Y-%m-%d %H:%M")
                        except:
                            pretty = since
                    lines.append(f"- {d['name']}" + (f" (offline since {pretty})" if pretty else ""))

                # choose template: tenant default id or name → "OFFLINE DEFAULT" → built-in
                wanted = (tenant.get("default_template_offline_id") or "").strip()
                tmpl, how = _select_offline_template(templates, wanted, fallback_name="OFFLINE DEFAULT")
                if not tmpl:
                    tmpl = {
                        "type": "offline",
                        "name": "Built-in default",
                        "subject": "{TENANT_NAME} |ACRONIS | Devices Offline ({COUNT})",
                        "body": (
                            "Καλησπέρα σας,\n\n"
                            "Θα θέλαμε να σας ενημερώσουμε πως σύμφωνα με την κονσόλα μας εμφανίζονται offline τα παρακάτω Devices ({COUNT}):\n"
                            "{DEVICE_LINES}\n\n"
                            "Σε περίπτωση που τα devices βρίσκονται σε λειτουργία, παρακαλούμε να πραγματοποιηθεί ένα restart του MMS service.\n\n"
                            "Βρισκόμαστε στη διάθεσή σας για οποιαδήποτε διευκρίνιση.\n\n"
                            "Με εκτίμηση, default"
                        ),
                    }

                log_action("system", "Auto template selection",
                           f"tenant={tenant_name}, want={repr(wanted)}, method={how}, using={tmpl.get('name','builtin')}")

                subject, body = render_email(tmpl, tenant_name, lines)
                send_email(recipients, subject, body)

                now_iso = datetime.now().isoformat()
                for d in chosen:
                    sk = f"{tenant_name}|{d['name']}"
                    st = state.get(sk, {})
                    st["emailed_offline_at"] = now_iso
                    state[sk] = st
                save_state(state)

                log_action("system", "Auto offline email",
                           f"tenant={tenant_name}, devices={len(chosen)}, to={len(recipients)}")

    except Exception as auto_err:
        log_action("system", "Auto email error", str(auto_err))

    return {
        "success": True,
        "total_offline": len(curr_keys),
        "newly_offline": newly_offline,
        "newly_recovered": newly_recovered,
        "first_run": first_run,
        "timestamp": datetime.now().isoformat()
    }

@app.route("/api/templates", methods=["POST"])
def create_template():
    data = request.get_json(silent=True) or {}
    templates = load_templates()
    new_t = {
        "id": data.get("id") or uuid.uuid4().hex,
        # 🔽 normalize type here
        "type": str(data.get("type", "offline")).strip().lower(),
        "name": data.get("name") or "Untitled",
        "subject": data.get("subject") or "",
        "body": data.get("body") or ""
    }
    templates.append(new_t)
    _save_json(TEMPLATES_FILE, templates)
    return jsonify({"success": True, "item": new_t})


@app.route("/api/templates/<tid>", methods=["PUT"])
def update_template(tid):
    data = request.get_json(silent=True) or {}
    templates = load_templates()
    t = next((x for x in templates if x.get("id") == tid), None)
    if not t:
        return jsonify({"success": False, "message": "Not found"}), 404

    for k in ("type", "name", "subject", "body"):
        if k in data:
            # 🔽 normalize only the 'type' field
            t[k] = str(data[k]).strip().lower() if k == "type" else data[k]

    _save_json(TEMPLATES_FILE, templates)
    return jsonify({"success": True, "item": t})

@app.route("/api/templates/<tid>", methods=["DELETE"])
def delete_template(tid):
    templates = load_templates()
    new_list = [x for x in templates if x.get("id") != tid]
    _save_json(TEMPLATES_FILE, new_list)
    return jsonify({"success": True})



@app.route("/api/templates", methods=["GET"])
def list_templates():
    ttype = request.args.get("type")
    templates = load_templates()
    if ttype:
        ttype = str(ttype).strip().lower()
        templates = [t for t in templates if str(t.get("type","")).strip().lower() == ttype]
    return jsonify({"success": True, "items": templates})



@app.route("/api/approved-offline-summary", methods=["GET"])
def approved_offline_summary():
    try:
        tenant_filter = request.args.get("tenant")
        result = compute_offline_summary_and_auto_email(tenant_filter)
        return jsonify(result)
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500

def start_scheduler():
    sched = BackgroundScheduler(daemon=True)
    sched.add_job(
        func=lambda: compute_offline_summary_and_auto_email(None),
        trigger='interval',
        minutes=1,
        id='offline_summary_job',
        max_instances=1,
        coalesce=True,
        misfire_grace_time=30,
        replace_existing=True
    )
    sched.start()

# ---- SCHEDULER SAFETY SWITCH ----
SCHED_STARTED = False
def start_scheduler_once():
    global SCHED_STARTED
    if SCHED_STARTED:
        return

    # Normalize templates πριν τρέξει ο scheduler/auto-email
    try:
        normalize_templates_file()
    except Exception as e:
        log_action("system", "Normalize templates error", str(e))

    start_scheduler()
    SCHED_STARTED = True



# Start the scheduler when the app is launched with `flask run`
# (only in the reloader child process so it doesn’t double-start)
if os.environ.get("FLASK_RUN_FROM_CLI") or os.environ.get("WERKZEUG_RUN_MAIN") == "true":
    start_scheduler_once()


if __name__ == "__main__":
    # start only in the reloader child, or anytime reloader isn't used
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true":
        start_scheduler_once()
    app.run(host="0.0.0.0", port=5000, debug=True)


 
#if __name__ == "__main__":
#    # ΜΗΝ ξεκινήσεις 2 φορές σε debug (reloader)
#    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
#        start_scheduler()
#    app.run(debug=True)

#if __name__ == "__main__":
#    app.run(host="0.0.0.0", port=5000)  # no debug
