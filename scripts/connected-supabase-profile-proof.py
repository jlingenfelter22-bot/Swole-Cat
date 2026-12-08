"""Real Supabase Auth/Data API proof, local disposable stack ONLY.
No hosted configuration, production credentials, or synthetic auth.uid.
"""
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
import psycopg2

def require(ok, label):
    if not ok:
        raise AssertionError(label)

status = json.loads(Path(sys.argv[1]).read_text())
base = status["API_URL"].rstrip("/")
db = status["DB_URL"]
key = status.get("PUBLISHABLE_KEY") or status["ANON_KEY"]
u, d = urllib.parse.urlsplit(base), urllib.parse.urlsplit(db)
require(u.scheme == "http" and u.hostname in ("127.0.0.1", "localhost") and u.port == 54321 and not u.path and not u.username, "local API only")
require(d.scheme in ("postgresql","postgres") and d.hostname in ("127.0.0.1","localhost") and d.port == 54322 and d.path == "/postgres", "local DB only")

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None
http = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

def request(path, payload=None, token=None, schema=None):
    headers = {"apikey": key, "Content-Type": "application/json"}
    if token is not None:
        headers["Authorization"] = "Bearer " + token
    if schema:
        headers["Content-Profile"] = schema
        headers["Accept-Profile"] = schema
    req = urllib.request.Request(base + path, headers=headers, data=None if payload is None else json.dumps(payload).encode())
    try:
        with http.open(req, timeout=15) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: body = json.loads(raw)
        except ValueError: body = None
        return e.code, body

def account():
    email = "connected-" + secrets.token_hex(8) + "@example.com"
    password = secrets.token_urlsafe(30)
    code, _ = request("/auth/v1/signup", {"email": email, "password": password})
    require(code in (200,201), "local signup")
    code, session = request("/auth/v1/token?grant_type=password", {"email":email,"password":password})
    require(code == 200 and session.get("access_token"), "real local Auth password login")
    token = session["access_token"]
    code, user = request("/auth/v1/user", token=token)
    require(code == 200 and user["id"] == session["user"]["id"], "Auth independently confirms subject")
    return user["id"], token

def rpc(name, token=None, **args):
    return request("/rest/v1/rpc/"+name,args,token,"connected_identity_api")
def ok(name, token, **args):
    code, result = rpc(name, token, **args)
    require(code == 200, name + " expected success, status " + str(code))
    return result
def denied(name, token, expected=None, **args):
    code, body = rpc(name, token, **args)
    require(code >= 400, name+" expected denial")
    if expected:
        require(isinstance(body,dict) and body.get("code")==expected,name+" expected "+expected)

a, ta = account()
b, tb = account()
c, tc = account()
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("select current_database(), inet_server_port()")
        require(q.fetchone()[0]=="postgres","disposable DB expected")
        q.execute(Path("scripts/fixtures/connected-supabase-profile-local.sql").read_text())
        q.execute("insert into connected_identity_private.entitlements values (%s,true,clock_timestamp()+interval '1 hour'),(%s,true,clock_timestamp()+interval '1 hour')",(a,b))
        q.execute("select has_table_privilege('authenticated','connected_identity_private.profiles','SELECT'),has_table_privilege('authenticated','connected_identity_private.profiles','INSERT'),has_function_privilege('anon','connected_identity_api.mine()','EXECUTE')")
        require(q.fetchone()==(False,False,False),"least privilege")
# PostgREST reload notification is asynchronous. Only wait on own read,
# never retry a mutating request to paper over a failed deployment.
for _ in range(30):
    code, result = rpc("mine",ta)
    if code==200: break
    time.sleep(1)
require(code==200 and result=={"eligible":True,"profile":None},"fresh eligible owner")
require(ok("mine",tc)=={"eligible":False,"profile":None},"unentitled owner")
denied("mine",None)
denied("mine","not-a-jwt")
parts=ta.split(".")
parts[2]=("A" if parts[2][0]!="A" else "B")+parts[2][1:]
denied("mine",".".join(parts))
denied("create_profile",tc,"42501",p_handle="unentitled",p_opt_in=True,p_discoverable=False)
denied("create_profile",ta,"22023",p_handle="MixedCase",p_opt_in=True,p_discoverable=False)
denied("create_profile",ta,"22023",p_handle="alpha",p_opt_in=False,p_discoverable=False)
denied("create_profile",ta,p_handle="alpha",p_opt_in=True,p_discoverable=False,p_owner_id=b)
pa=ok("create_profile",ta,p_handle="alpha",p_opt_in=True,p_discoverable=False)
require(set(pa)=={"publicId","handle","optedIn","discoverable","revision"} and pa["handle"]=="alpha","one username projection")
require(ok("mine",tb)["profile"] is None,"B cannot see A's own profile")
denied("create_profile",tb,"P1001",p_handle="alpha",p_opt_in=True,p_discoverable=True)
pb=ok("create_profile",tb,p_handle="bravo",p_opt_in=True,p_discoverable=True)
require(ok("find_handle",tb,p_handle="alpha") is None,"private discovery")
require(ok("find_handle",ta,p_handle="bravo")=={"publicId":pb["publicId"],"handle":"bravo"},"minimal public discovery")
pa=ok("update_profile",ta,p_revision=pa["revision"],p_discoverable=True)
require(ok("find_handle",tb,p_handle="alpha")=={"publicId":pa["publicId"],"handle":"alpha"},"opted-in discovery")
denied("update_profile",ta,"40001",p_revision=1,p_discoverable=False)
pa=ok("set_participation",ta,p_revision=pa["revision"],p_enabled=False)
require(ok("find_handle",tb,p_handle="alpha") is None,"opt-out hides profile")
pa=ok("set_participation",ta,p_revision=pa["revision"],p_enabled=True)
require(pa["discoverable"] is False,"re-enable stays private")
code,_=request("/rest/v1/profiles?select=*",token=ta,schema="connected_identity_private")
require(code>=400,"private schema not exposed")
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("update connected_identity_private.entitlements set enabled=false where owner_id=%s",(a,))
require(ok("mine",ta)["eligible"] is False,"live entitlement revoke")
denied("find_handle",ta,"42501",p_handle="bravo")
denied("update_profile",ta,"42501",p_revision=pa["revision"],p_discoverable=True)
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("delete from auth.sessions where user_id=%s",(b,))
denied("mine",tb,"42501")
print("CONNECTED_REAL_SUPABASE_AUTH_PROFILE_PASS")
