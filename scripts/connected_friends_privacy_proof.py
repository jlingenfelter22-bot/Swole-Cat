"""Disposable actual Auth/API block and unblock proof; synthetic accounts only."""
import os
from pathlib import Path
import time
import tomllib
import uuid
from urllib.parse import urlsplit
from concurrent.futures import ThreadPoolExecutor
import psycopg2
from connected_local_advisors import capture

def prove_privacy(db,stack,account,allow,rollout_admin,ok,denied,request,legacy_snapshot):
    stack=Path(stack).resolve()
    target=urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS")!="true"
            or stack!=(Path(os.environ["RUNNER_TEMP"])/"connected-local-stack").resolve()
            or stack!=Path(os.environ["LOCAL_STACK"]).resolve()
            or target.scheme not in ("postgres","postgresql")
            or target.hostname!="127.0.0.1" or target.port!=54322
            or target.path!="/postgres" or target.query or target.fragment
            or (stack/"supabase/.temp/project-ref").exists()
            or tomllib.loads((stack/"supabase/config.toml").read_text())["project_id"]!="connected-local-stack"):
        raise RuntimeError("exact disposable CI target required")
    def need(value,label):
        if not value: raise AssertionError(label)
    before=legacy_snapshot()
    actors=[]
    for handle,discoverable in (("block_alpha",True),("block_bravo",True),("block_charlie",False)):
        owner,token=account()
        allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values (%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        profile=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=discoverable)
        actors.append((owner,token,profile))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    # Privacy commands are already installed by the combined migration.
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select to_regprocedure('connected_identity_api.block_friend(uuid)')")
            need(q.fetchone()[0] is not None,"combined privacy RPC installed")
    for _ in range(30):
        code,body=request("/rest/v1/rpc/block_friend",payload={"p_public_id":pa["publicId"]},token=ta,schema="connected_identity_api")
        if code==403 and isinstance(body,dict) and body.get("code")=="42501": break
        time.sleep(1)
    need(code==403 and body.get("code")=="42501","block endpoint ready")
    denied("block_friend",None,p_public_id=pb["publicId"])
    denied("unblock_friend",None,p_public_id=pb["publicId"])
    denied("block_friend",ta,"42501",p_public_id=pc["publicId"])
    denied("block_friend",ta,"42501",p_public_id=str(uuid.uuid4()))
    need(ok("unblock_friend",ta,p_public_id=pc["publicId"]) is True,"absent hidden target indistinguishable")
    need(ok("unblock_friend",ta,p_public_id=str(uuid.uuid4())) is True,"absent unknown target indistinguishable")
    pending=ok("request_friend",ta,p_public_id=pb["publicId"])
    need(ok("block_friend",tb,p_public_id=pa["publicId"]) is True,"recipient block")
    denied("respond_friend",tb,"42501",p_request=pending["requestId"],p_revision=1,p_action="accept")
    need(ok("friends",ta)==[] and ok("friends",tb)==[],"pending relationship removed")
    need(ok("find_handle",ta,p_handle="block_bravo") is None and ok("find_handle",tb,p_handle="block_alpha") is None,"bilateral discovery hidden")
    denied("request_friend",ta,"42501",p_public_id=pb["publicId"])
    denied("request_friend",tb,"42501",p_public_id=pa["publicId"])
    need(ok("own_blocks",tb)==[{"publicId":pa["publicId"],"handle":"block_alpha"}] and ok("own_blocks",ta)==[],"owner-only block list")
    need(ok("unblock_friend",ta,p_public_id=pb["publicId"]) is True,"cannot unblock other actor")
    need(ok("find_handle",ta,p_handle="block_bravo") is None,"reverse edge unchanged")
    need(ok("block_friend",tb,p_public_id=pa["publicId"]) is True,"duplicate block idempotent")
    need(ok("unblock_friend",tb,p_public_id=pa["publicId"]) is True,"owner unblock")
    need(ok("friends",ta)==[] and ok("friends",tb)==[],"unblock never restores request")
    need(ok("find_handle",ta,p_handle="block_bravo")=={"publicId":pb["publicId"],"handle":"block_bravo"},"discovery restored only by existing consent")
    denied("request_friend",ta,"54000",p_public_id=pb["publicId"])
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '2 minutes' where request_id=%s",(pending["requestId"],))
    fresh=ok("request_friend",ta,p_public_id=pb["publicId"])
    need(fresh["requestId"]!=pending["requestId"],"fresh request after unblock")
    # Concurrent block and accept: either ordering ends with no relationship.
    def accept():
        return request("/rest/v1/rpc/respond_friend",payload={"p_request":fresh["requestId"],"p_revision":1,"p_action":"accept"},token=tb,schema="connected_identity_api")
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(accept)
        y=pool.submit(ok,"block_friend",ta,p_public_id=pb["publicId"])
        code,body=x.result(timeout=20)
        need(y.result(timeout=20) is True,"concurrent block succeeds")
    need(code==200 or (code>=400 and isinstance(body,dict) and body.get("code")=="42501"),"accept serialized against block")
    need(ok("friends",ta)==[] and ok("friends",tb)==[],"no surviving relationship")
    # Both sides may independently block a known peer; no reverse disclosure.
    need(ok("block_friend",tb,p_public_id=pa["publicId"]) is True,"known peer bilateral block")
    need(ok("unblock_friend",ta,p_public_id=pb["publicId"]) is True,"remove only own edge")
    need(ok("find_handle",ta,p_handle="block_bravo") is None,"other edge still protects")
    rollout_admin("update connected_identity_private.entitlements set enabled=false where owner_id=%s",(b,))
    need(ok("own_blocks",tb)==[{"publicId":pa["publicId"],"handle":"block_alpha"}],"privacy controls survive entitlement loss")
    need(ok("unblock_friend",tb,p_public_id=pa["publicId"]) is True,"owner unblock after entitlement loss")
    need(ok("block_friend",tb,p_public_id=pa["publicId"]) is True,"known peer privacy action after entitlement loss")
    denied("block_friend",tb,"42501",p_public_id=pc["publicId"])
    rollout_admin("delete from auth.sessions where user_id=%s",(b,))
    denied("unblock_friend",tb,"42501",p_public_id=pa["publicId"])
    rollout_admin("update connected_identity_private.rollout_control set enabled=false where singleton")
    try:
        denied("block_friend",ta,"42501",p_public_id=pb["publicId"])
        denied("unblock_friend",ta,"42501",p_public_id=pb["publicId"])
    finally:
        rollout_admin("update connected_identity_private.rollout_control set enabled=true where singleton")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("""select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                where n.nspname='connected_identity_api' and p.proname in('block_friend','unblock_friend')
                  and (p.prosecdef or has_function_privilege('anon',p.oid,'EXECUTE'))""")
            need(q.fetchone()[0]==0,"private implementation and anonymous deny")
            q.execute("delete from auth.users where id=%s",(b,))
            need(q.rowcount==1,"synthetic peer deleted")
            q.execute("select count(*) from connected_identity_private.blocks where blocker=%s or blocked=%s",(b,b))
            need(q.fetchone()[0]==0,"block cascade")
            q.execute("select count(*) from connected_identity_private.friendships where pair_a=%s or pair_b=%s",(b,b))
            need(q.fetchone()[0]==0,"friendship cascade")
    need(ok("friends",ta)==[] and ok("own_blocks",ta)==[],"deleted peer absent")
    need(legacy_snapshot()==before,"legacy unchanged")
    capture("post_privacy",db,stack)
    print("CONNECTED_REAL_FRIEND_PRIVACY_PASS",flush=True)
