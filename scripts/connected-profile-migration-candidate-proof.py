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

def request(path, payload=None, token=None, schema=None, method=None):
    headers = {"apikey": key, "Content-Type": "application/json"}
    if token is not None:
        headers["Authorization"] = "Bearer " + token
    if schema:
        headers["Content-Profile"] = schema
        headers["Accept-Profile"] = schema
    req = urllib.request.Request(base + path, headers=headers, data=None if payload is None else json.dumps(payload).encode(), method=method)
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


# Reproduce the observed hosted legacy schema, not its incomplete ledger.
# This is only run after loopback guards and real disposable Auth signup.
def install_legacy():
    migrations = Path("supabase/migrations")
    names = [
        "20261004150339_phase_8_2_cloud_backup.sql",
        "20261005_phase_8_3_sync_foundation.sql",
        "20261006153500_phase_8_4_cloud_plan_sharing.sql",
        "20261006155300_phase_8_4_plan_shares_explicit_deny.sql",
    ]
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select to_regclass('public.sync_records'),to_regclass('public.backup_metadata'),to_regclass('public.plan_shares')")
            require(q.fetchone()==(None,None,None),"clean disposable legacy baseline")
            for name in names:
                q.execute((migrations/name).read_text())
            q.execute("""
                alter table public.sync_records add constraint sync_records_check
                  check ((deleted_at is null and payload_json is not null) or deleted_at is not null);
                alter table public.sync_records drop constraint sync_records_source_device_id_fkey;
                alter table public.sync_records add constraint sync_records_source_device_id_fkey
                  foreign key(source_device_id) references public.devices(id) on delete set null;
                create index devices_owner_last_seen_idx on public.devices(owner_id,last_seen_at desc);
                create index sync_records_owner_updated_idx on public.sync_records(owner_id,server_updated_at desc);
                create index sync_records_source_device_idx on public.sync_records(source_device_id);
                grant all on public.backup_metadata to authenticated;
                notify pgrst,'reload schema';
            """)
            q.execute("select public,file_size_limit,allowed_mime_types from storage.buckets where id='swole-cat-backups'")
            require(q.fetchone()==(False,5000000,["application/json"]),"private backup bucket configuration")
            q.execute("select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'backup objects%'")
            require(q.fetchone()[0]==3,"backup object policy inventory")

def legacy_snapshot():
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("""select jsonb_build_object(
              'devices',(select jsonb_agg(to_jsonb(d) order by id) from public.devices d),
              'sync',(select jsonb_agg(to_jsonb(s) order by owner_id,record_type,record_id) from public.sync_records s),
              'backup',(select jsonb_agg(to_jsonb(b) order by id) from public.backup_metadata b),
              'shares',(select jsonb_agg(to_jsonb(p) order by id) from public.plan_shares p),
              'policies',(select jsonb_agg(to_jsonb(p) order by tablename,policyname) from pg_policies p where
                (schemaname='public' and tablename in ('devices','sync_records','backup_metadata','plan_shares'))
                or (schemaname='storage' and tablename='objects' and policyname like 'backup objects%')),
              'grants',(select jsonb_agg(to_jsonb(g) order by table_name,grantee,privilege_type,column_name) from information_schema.column_privileges g where
                table_schema='public' and table_name in ('devices','sync_records','backup_metadata','plan_shares'))
            )""")
            return q.fetchone()[0]

def legacy_call(table, token, payload=None, method=None, query=""):
    return request("/rest/v1/"+table+query,payload,token,"public",method)

def legacy_read(table,token,query=""):
    code, rows=legacy_call(table,token,query=query)
    require(code==200 and isinstance(rows,list),table+" legacy read "+str(code))
    return rows

def legacy_write(table,token,payload,method=None,query="",expected=(201,204)):
    code,_=legacy_call(table,token,payload,method,query)
    require(code in expected,table+" legacy write "+str(code))

def legacy_denial(table,token,payload=None,method=None,query=""):
    code,_=legacy_call(table,token,payload,method,query)
    require(code>=400,table+" legacy denial "+str(code))

def legacy_round(label, owner, token, outsider, other_device):
    import uuid
    from datetime import datetime, timezone
    device=str(uuid.uuid4())
    record="fixture-"+label
    now=datetime.now(timezone.utc).isoformat()
    legacy_write("devices",token,dict(id=device,owner_id=owner,device_name="fixture",platform="android",app_version="0.95.0",last_seen_at=now))
    row=dict(owner_id=owner,record_type="session",record_id=record,payload_json={"fixture":label},source_device_id=device,client_updated_at=now,schema_version=1,last_mutation_id=str(uuid.uuid4()))
    legacy_write("sync_records",token,row)
    query="?record_id=eq."+record
    before=legacy_read("sync_records",token,query)[0]
    require(before["record_version"]==1 and before["payload_json"]=={"fixture":label},"initial legacy history")
    require(legacy_read("sync_records",outsider,query)==[],"foreign history invisible")
    legacy_denial("sync_records",token,dict(row,record_id=record+"-foreign",source_device_id=other_device,last_mutation_id=str(uuid.uuid4())))
    legacy_denial("sync_records",token,dict(row,record_id=record+"-invalid",payload_json=None,last_mutation_id=str(uuid.uuid4())))
    legacy_write("sync_records",token,dict(payload_json={"fixture":label,"edited":True},last_mutation_id=str(uuid.uuid4())), "PATCH",query)
    after=legacy_read("sync_records",token,query)[0]
    require(after["record_version"]==2 and after["server_change_seq"]>before["server_change_seq"],"server-managed ordering")
    legacy_write("sync_records",token,dict(payload_json=None,deleted_at=now,last_mutation_id=str(uuid.uuid4())),"PATCH",query)
    tombstone=legacy_read("sync_records",token,query)[0]
    require(tombstone["record_version"]==3 and tombstone["deleted_at"] is not None,"legacy tombstone")
    backup=dict(owner_id=owner,object_path=owner+"/"+record+".json",format_version=1,schema_version=1,app_version="0.95.0",exported_at=now,sha256="a"*64,size_bytes=12,source_device=device)
    legacy_write("backup_metadata",token,backup)
    bq="?object_path=eq."+urllib.parse.quote(backup["object_path"],safe="")
    require(len(legacy_read("backup_metadata",token,bq))==1,"own backup metadata")
    require(legacy_read("backup_metadata",outsider,bq)==[],"foreign backup invisible")
    legacy_denial("backup_metadata",token,dict(backup,object_path="foreign/"+record))
    legacy_denial("plan_shares",token)
    legacy_denial("plan_shares",None)
    legacy_denial("sync_records",None)
    print("CONNECTED_LEGACY_"+label.upper()+"_PASS",flush=True)
    return device

a, ta = account()
b, tb = account()
c, tc = account()
install_legacy()
for _ in range(30):
    code,_=legacy_call("devices",ta)
    if code==200: break
    time.sleep(1)
require(code==200,"legacy schema cache ready")
import uuid
foreign_device=str(uuid.uuid4())
legacy_write("devices",tb,dict(id=foreign_device,owner_id=b,device_name="fixture B",platform="pwa",app_version="0.95.0"))
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("""insert into public.plan_shares(owner_id,code_hash,share_kind,share_name,format_version,payload_json,payload_bytes,expires_at)
          values(%s,%s,'routine','fixture',1,'{"fixture":true}'::jsonb,16,now()+interval '1 day')""",(b,"b"*64))
from connected_legacy_services_proof import prove_legacy_services
legacy_round("before",a,ta,tb,foreign_device)
prove_legacy_services("before",a,ta,tb,base,db,key,http,request,require)
original_legacy=legacy_snapshot()
if os.environ.get("CONNECTED_CAPTURE_ADVISORS") == "1":
    from connected_local_advisors import capture
    capture("legacy", db, os.environ["LOCAL_STACK"])
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("select current_database(), inet_server_port()")
        require(q.fetchone()[0]=="postgres","disposable DB expected")
        migration_dir=Path(os.environ["LOCAL_STACK"])/"migration-output"
        candidates=list(migration_dir.glob("*_connected_identity_foundation.sql"))
        require(len(candidates)==1,"CLI-generated migration required")
        # CLI replay on the already reproduced legacy database. The CLI
        # records the migration in its local ledger rather than raw SQL only.
        from connected_migration_replay import replay
        replay(candidates[0],Path(os.environ["LOCAL_STACK"]),db)
        q.execute("select count(*) from supabase_migrations.schema_migrations where version=%s",(candidates[0].name.split("_",1)[0],))
        require(q.fetchone()[0]==1,"generated migration recorded exactly once")
        print("CONNECTED_CLI_MIGRATION_LEDGER_PASS",flush=True)
        q.execute("select enabled,expected_issuer from connected_identity_private.rollout_control where singleton")
        require(q.fetchone()==(False,None),"migration defaults closed")
        q.execute("select (select count(*) from connected_identity_private.entitlements),(select count(*) from connected_identity_private.profiles),(select count(*) from connected_identity_private.tester_allowlist)")
        require(q.fetchone()==(0,0,0),"migration contains no seeded accounts")
        print("CONNECTED_GENERATED_MIGRATION_INSTALL_PASS",flush=True)
        q.execute("insert into connected_identity_private.entitlements values (%s,true,clock_timestamp()+interval '1 hour'),(%s,true,clock_timestamp()+interval '1 hour')",(a,b))
        q.execute("select has_table_privilege('authenticated','connected_identity_private.profiles','SELECT'),has_table_privilege('authenticated','connected_identity_private.profiles','INSERT'),has_function_privilege('anon','connected_identity_api.mine()','EXECUTE')")
        require(q.fetchone()==(False,False,False),"least privilege")
# PostgREST reload notification is asynchronous. Only wait on own read,
# never retry a mutating request to paper over a failed deployment.
for _ in range(30):
    code, result = rpc("mine",ta)
    if code>=400 and isinstance(result,dict) and result.get("code")=="42501": break
    time.sleep(1)
require(code>=400 and isinstance(result,dict) and result.get("code")=="42501","closed rollout by default")
def rollout_admin(statement, params=()):
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute(statement,params)
def rollout_switch(enabled):
    rollout_admin("update connected_identity_private.rollout_control set enabled=%s where singleton",(enabled,))
def allow(owner,enabled=True,expired=False):
    rollout_admin("""insert into connected_identity_private.tester_allowlist(owner_id,enabled,valid_until)
      values(%s,%s,clock_timestamp()+case when %s then interval '-1 hour' else interval '1 hour' end)
      on conflict(owner_id) do update set enabled=excluded.enabled,valid_until=excluded.valid_until""",(owner,enabled,expired))
denied("mine",ta,"42501")
allow(a)
allow(b)
rollout_switch(True)
denied("mine",ta,"42501") # missing issuer remains fail-closed
import base64
import hashlib
import hmac
def decode_part(part):
    return json.loads(base64.urlsafe_b64decode(part+"="*(-len(part)%4)))
def encode_part(value):
    return base64.urlsafe_b64encode(json.dumps(value,separators=(",",":")).encode()).rstrip(b"=").decode()
header,claims=map(decode_part,ta.split(".")[:2])
require(isinstance(claims.get("iss"),str) and claims["iss"].endswith("/auth/v1"),"actual provider issuer")
rollout_admin("update connected_identity_private.rollout_control set expected_issuer=%s where singleton",(claims["iss"],))
denied("mine",tc,"42501")
allow(c)
require(ok("mine",ta)=={"eligible":True,"profile":None},"fresh eligible owner")
require(ok("mine",tc)=={"eligible":False,"profile":None},"allowlisted without entitlement")
code,_=request("/rest/v1/tester_allowlist?select=*",token=ta,schema="connected_identity_private")
require(code>=400,"no public tester allowlist access")
print("CONNECTED_ROLLOUT_DEFAULT_DENY_PASS",flush=True)
# Use the actual disposable Auth container signing key. Never print it.
from connected_local_jwt_proof import local_signer
signed_variant=local_signer(ta,claims,base,db,Path(sys.argv[1]))
require(ok("mine",signed_variant())=={"eligible":True,"profile":None},"re-signed positive control")
for changes in ({"iss":"https://wrong-issuer.invalid/auth/v1"},{"exp":int(time.time())-300},{"aud":"other"},{"is_anonymous":True}):
    denied("mine",signed_variant(**changes))
    denied("create_profile",signed_variant(**changes),p_handle="blocked_token",p_opt_in=True,p_discoverable=False)
require(ok("mine",ta)["profile"] is None,"invalid token attempts leave profile absent")
# Wrong configured issuer must also fail closed, even for an actual token.
rollout_admin("update connected_identity_private.rollout_control set expected_issuer=%s where singleton",("https://wrong-issuer.invalid/auth/v1",))
denied("mine",ta,"42501")
rollout_admin("update connected_identity_private.rollout_control set expected_issuer=%s where singleton",(claims["iss"],))
require(ok("mine",ta)=={"eligible":True,"profile":None},"configured issuer restored")
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("""select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
          where n.nspname='connected_identity_private' and c.relkind='r'
          and (not c.relrowsecurity or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
          or has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))""")
        require(q.fetchone()[0]==0,"all private tables have RLS and no client grants")
        q.execute("""select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='connected_identity_api' and (p.prosecdef or has_function_privilege('anon',p.oid,'EXECUTE'))""")
        require(q.fetchone()[0]==0,"exposed RPCs invoker-only and anonymous denied")
        q.execute("""select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='connected_identity_private' and p.proname in
          ('token_context_allowed','rollout_allowed','eligible','rollout_write_fence')
          and (has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('anon',p.oid,'EXECUTE'))""")
        require(q.fetchone()[0]==0,"private helper execution denied")
print("CONNECTED_TOKEN_CONTEXT_AND_GRANTS_PASS",flush=True)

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
allow(b,expired=True)
require(ok("find_handle",ta,p_handle="bravo") is None,"expired target invisible")
denied("mine",tb,"42501")
allow(b,enabled=False)
require(ok("find_handle",ta,p_handle="bravo") is None,"disabled target invisible")
allow(b)
require(ok("find_handle",ta,p_handle="bravo")=={"publicId":pb["publicId"],"handle":"bravo"},"restored target visible")

pa=ok("update_profile",ta,p_revision=pa["revision"],p_discoverable=True)
require(ok("find_handle",tb,p_handle="alpha")=={"publicId":pa["publicId"],"handle":"alpha"},"opted-in discovery")
started=time.monotonic()
code, body=rpc("update_profile",ta,p_revision=1,p_discoverable=False)
require(code==409 and body.get("code")=="PT409","stale revision returns HTTP conflict")
require(time.monotonic()-started<5,"stale revision must not retry indefinitely")
require(ok("mine",ta)["profile"]==pa,"stale edit leaves profile unchanged")
code, body=rpc("set_participation",ta,p_revision=1,p_enabled=False)
require(code==409 and body.get("code")=="PT409","stale participation returns HTTP conflict")
require(ok("mine",ta)["profile"]==pa,"stale opt-out leaves profile unchanged")
print("CONNECTED_REAL_SUPABASE_STALE_CONFLICT_PASS",flush=True)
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
allow(b,expired=True)
denied("mine",tb,"42501")
allow(b)
rollout_switch(False)
denied("mine",tb,"42501")
denied("find_handle",tb,"42501",p_handle="alpha")
denied("update_profile",tb,"42501",p_revision=pb["revision"],p_discoverable=False)
rollout_switch(True)
# Prove queued authenticated requests recheck the rollout gate after an
# administrator commits a disable, not merely before acquiring the fence.
from concurrent.futures import ThreadPoolExecutor
admin=psycopg2.connect(db)
try:
    with admin.cursor() as q:
        q.execute("update connected_identity_private.rollout_control set enabled=false where singleton")
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending=pool.submit(rpc,"update_profile",tb,p_revision=pb["revision"],p_discoverable=False)
        blocked=False
        try:
            with psycopg2.connect(db) as observer:
                observer.autocommit=True
                with observer.cursor() as q:
                    deadline=time.monotonic()+8
                    while time.monotonic()<deadline:
                        q.execute("select exists(select 1 from pg_locks where locktype='advisory' and classid=741003 and objid=1 and objsubid=2 and not granted)")
                        if q.fetchone()[0]:
                            blocked=True
                            break
                        if pending.done(): break
                        time.sleep(0.05)
            require(blocked,"request waits on rollout fence")
            admin.commit()
            code,body=pending.result(timeout=5)
            require(code>=400 and body.get("code")=="42501","queued update denied after committed disable")
        finally:
            admin.rollback()
finally:
    admin.close()
rollout_switch(True)
require(ok("mine",tb)["profile"]==pb,"profile survives rollout rollback")
print("CONNECTED_ROLLOUT_CONCURRENT_REVOKE_PASS",flush=True)
print("CONNECTED_ROLLOUT_REVOKE_PASS",flush=True)
require(legacy_snapshot()==original_legacy,"Connected profile and entitlement operations leave legacy rows, grants and policies unchanged")
legacy_round("after",a,ta,tb,foreign_device)
legacy_round("unentitled",c,tc,tb,foreign_device)
prove_legacy_services("after",a,ta,tb,base,db,key,http,request,require)
prove_legacy_services("unentitled",c,tc,tb,base,db,key,http,request,require)
print("CONNECTED_LEGACY_COEXISTENCE_PASS",flush=True)
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("delete from auth.sessions where user_id=%s",(b,))
denied("mine",tb,"42501")
print("CONNECTED_REAL_SUPABASE_AUTH_PROFILE_PASS")
if os.environ.get("CONNECTED_CAPTURE_ADVISORS") == "1":
    capture("candidate", db, os.environ["LOCAL_STACK"])

# Separate real Data API transport proof after all original checks.
from connected_real_transport_proof import prove
transport_actors = prove(account, rollout_admin, allow, base, db, status, Path(sys.argv[1]), claims["iss"])
from connected_reverse_block_index_proof import prove_index
prove_index(db, Path(os.environ["LOCAL_STACK"]), transport_actors, ok, denied, legacy_snapshot)

# Install the combined Friends migration in disposable CI with rollout disabled.
from connected_friends_migration_replay import install_friends
install_friends(db, Path(os.environ['LOCAL_STACK']), transport_actors[0][1], rollout_admin, request, legacy_snapshot)

# Prove read/request/privacy against the same installed schema.
from connected_friends_read_proof import prove_friends_read
prove_friends_read(db, Path(os.environ["LOCAL_STACK"]), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_friends_requests_proof import prove_requests
prove_requests(db, Path(os.environ["LOCAL_STACK"]), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_friends_privacy_proof import prove_privacy
prove_privacy(db, Path(os.environ["LOCAL_STACK"]), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_real_friends_transport_proof import prove_friends_wire
prove_friends_wire(account, rollout_admin, allow, base, db, status, Path(sys.argv[1]), claims["iss"])

from connected_workout_invite_foundation_proof import prove_invitation_foundation
prove_invitation_foundation(db, Path(os.environ['LOCAL_STACK']), account, allow, rollout_admin, ok, legacy_snapshot)

from connected_prestart_invitation_proof import prove_prestart
prove_prestart(db, Path(os.environ['LOCAL_STACK']), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_host_launch_proof import prove_launch
prove_launch(db, Path(os.environ['LOCAL_STACK']), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_workout_command_proof import prove_commands
prove_commands(db, Path(os.environ['LOCAL_STACK']), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_dropin_actual_proof import prove_dropin
prove_dropin(db, Path(os.environ['LOCAL_STACK']), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_departure_actual_proof import prove_departure
prove_departure(db, Path(os.environ['LOCAL_STACK']), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_session_sync_proof import prove_sync
prove_sync(db, Path(os.environ['LOCAL_STACK']), account, allow, rollout_admin, ok, denied, request, legacy_snapshot)

from connected_real_lifecycle_core_proof import prove_lifecycle_core
prove_lifecycle_core(account, rollout_admin, allow, base, db, status, Path(sys.argv[1]), claims['iss'], legacy_snapshot)
