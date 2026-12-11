"""Real-provider Friends read candidate; synthetic accounts and fixture rows only."""
import os
from pathlib import Path
import time
import tomllib
from urllib.parse import urlsplit
import psycopg2

def prove_friends_read(db, stack, account, allow, rollout_admin, ok, denied, request, legacy_snapshot):
    stack = Path(stack).resolve()
    target = urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or stack != (Path(os.environ["RUNNER_TEMP"]) / "connected-local-stack").resolve()
            or stack != Path(os.environ["LOCAL_STACK"]).resolve()
            or target.hostname != "127.0.0.1" or target.port != 54322
            or target.path != "/postgres" or target.query or target.fragment
            or (stack / "supabase/.temp/project-ref").exists()
            or tomllib.loads((stack / "supabase/config.toml").read_text())["project_id"] != "connected-local-stack"):
        raise RuntimeError("exact disposable CI target required")
    def need(value, label):
        if not value:
            raise AssertionError(label)
    before = legacy_snapshot()
    actors = []
    for handle in ("read_alpha","read_bravo","read_charlie"):
        owner, token = account()
        allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values (%s,true,clock_timestamp()+interval '1 hour')", (owner,))
        profile = ok("create_profile", token, p_handle=handle, p_opt_in=True, p_discoverable=False)
        actors.append((owner,token,profile))
    (a,ta,pa),(b,tb,pb),(c,tc,pc) = actors
    fixture = Path(__file__).resolve().parent / "fixtures/connected-friends-read-candidate.sql"
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select to_regclass('connected_identity_private.friendships')")
            need(q.fetchone()[0] is None,"new private table only")
            q.execute(fixture.read_text())
            q.execute("notify pgrst,'reload schema'")
    for _ in range(30):
        code, body = request("/rest/v1/rpc/friends", payload={},token=ta,schema="connected_identity_api")
        if code == 200:
            break
        time.sleep(1)
    need(code == 200 and body == [],"empty authorized list")
    denied("friends",None)
    denied("own_blocks",None)
    need(ok("own_blocks",ta)==[],"empty own blocks")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("""insert into connected_identity_private.friendships(pair_a,pair_b,requester,status,revision,changed_at,expires_at)
            values(least(%s::uuid,%s::uuid),greatest(%s::uuid,%s::uuid),%s,'pending',1,clock_timestamp()-interval '2 days',clock_timestamp()-interval '1 day'),
                  (least(%s::uuid,%s::uuid),greatest(%s::uuid,%s::uuid),%s,'accepted',2,clock_timestamp(),null)""",
            (a,c,a,c,a,a,b,a,b,a))
            q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') from pg_class where oid='connected_identity_private.friendships'::regclass")
            need(q.fetchone()==(True,False,False),"private deny")
            q.execute("""select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='connected_identity_api' and p.proname in('friends','own_blocks')
            and (p.prosecdef or has_function_privilege('anon',p.oid,'EXECUTE'))""")
            need(q.fetchone()[0]==0,"exposed wrappers invoker and anon denied")
    ra=ok("friends",ta);rb=ok("friends",tb)
    need(len(ra)==len(rb)==1,"accepted friend visible despite hidden discovery; expired request hidden")
    need(ra[0]["profile"]=={"publicId":pb["publicId"],"handle":"read_bravo"} and rb[0]["profile"]=={"publicId":pa["publicId"],"handle":"read_alpha"},"minimal counterpart")
    need(set(ra[0])=={"requestId","revision","status","direction","profile"} and ra[0]["requestId"]==rb[0]["requestId"] and ra[0]["direction"]=="outgoing" and rb[0]["direction"]=="incoming","projection contract")
    need(ok("friends",tc)==[],"unrelated/expired account sees no row")
    code,_=request("/rest/v1/friendships?select=*",token=ta,schema="connected_identity_private")
    need(code>=400,"no direct graph access")
    rollout_admin("insert into connected_identity_private.blocks values(%s,%s)",(b,a))
    need(ok("friends",ta)==[] and ok("friends",tb)==[],"block hides both directions")
    need(ok("own_blocks",ta)==[] and ok("own_blocks",tb)==[{"publicId":pa["publicId"],"handle":"read_alpha"}],"own blocks only")
    rollout_admin("update connected_identity_private.entitlements set enabled=false where owner_id=%s",(b,))
    denied("friends",tb,"42501")
    need(len(ok("own_blocks",tb))==1,"own privacy list after entitlement loss")
    rollout_admin("delete from auth.sessions where user_id=%s",(b,))
    denied("own_blocks",tb,"42501")
    rollout_admin("update connected_identity_private.rollout_control set enabled=false where singleton")
    try:
        denied("friends",ta,"42501")
        denied("own_blocks",ta,"42501")
    finally:
        rollout_admin("update connected_identity_private.rollout_control set enabled=true where singleton")
    need(legacy_snapshot()==before,"legacy unchanged")
    print("CONNECTED_REAL_FRIENDS_READ_FOUNDATION_PASS",flush=True)
