"""Real catalog/plan validation and friendship authorization in disposable CI."""
import json
import os
from pathlib import Path
import subprocess
import tomllib
from urllib.parse import urlsplit
import psycopg2
from psycopg2.extras import Json
from connected_local_advisors import capture

def prove_invitation_foundation(db,stack,account,allow,rollout_admin,ok,legacy_snapshot):
    stack=Path(stack).resolve()
    target=urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS")!="true"
            or stack!=(Path(os.environ["RUNNER_TEMP"])/"connected-local-stack").resolve()
            or stack!=Path(os.environ["LOCAL_STACK"]).resolve()
            or target.scheme not in ("postgres","postgresql")
            or target.hostname!="127.0.0.1" or target.port!=54322 or target.path!="/postgres"
            or target.query or target.fragment or (stack/"supabase/.temp/project-ref").exists()
            or tomllib.loads((stack/"supabase/config.toml").read_text())["project_id"]!="connected-local-stack"):
        raise RuntimeError("exact disposable CI target required")
    def need(value,label):
        if not value: raise AssertionError(label)
    root=Path(__file__).resolve().parent
    before=legacy_snapshot()
    result=subprocess.run(["node",str(root/"connected-workout-catalog-proof.mjs")],capture_output=True,timeout=30,check=True)
    catalog=json.loads(result.stdout)
    rows=catalog["rows"]
    need(len(rows)==310 and len({r["exerciseId"] for r in rows})==310,"actual catalog coverage")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute((root/"fixtures/connected-workout-invite-foundation.sql").read_text())
            q.executemany("insert into connected_identity_private.workout_exercise_catalog values(%s,%s,%s)",[(r["exerciseId"],r["loadType"],r["measurement"]) for r in rows])
            q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') from pg_class where oid='connected_identity_private.workout_exercise_catalog'::regclass")
            need(q.fetchone()==(True,False,False),"private catalog")
            q.execute("""select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
              where n.nspname='connected_identity_private' and p.proname in('validate_workout_plan','workout_invite_friendship')
              and (p.prosecdef or has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('anon',p.oid,'EXECUTE'))""")
            need(q.fetchone()[0]==0,"helpers not callable by client")
    def slot(r,i=0):
        return {"format":"swole-cat-connected-measurement","version":1,"slotId":"slot-"+str(i),**r,"workingSets":3,"min":1,"max":10}
    def validate(plan,valid=True):
        with psycopg2.connect(db) as conn:
            with conn.cursor() as q:
                try:
                    q.execute("select connected_identity_private.validate_workout_plan(%s::jsonb)",(Json(plan),))
                except psycopg2.Error as e:
                    if valid or e.pgcode!="22023": raise
                    conn.rollback()
                    return
                need(valid,"unexpected accepted plan")
    for i in range(0,len(rows),80):
        validate([slot(r,j) for j,r in enumerate(rows[i:i+80])])
    reps=slot(next(r for r in rows if r["measurement"]=="reps"))
    timed=slot(next(r for r in rows if r["measurement"]=="duration"))
    distance=slot(next(r for r in rows if r["measurement"]=="distance"))
    validate([{**reps,"max":10000},{**timed,"slotId":"time","max":86400000},{**distance,"slotId":"distance","max":1000000000}])
    for bad in ([],None,{},[reps,reps],[{**reps,"exerciseId":"custom_1"}],
      [{**reps,"loadType":"assistance" if reps["loadType"]!="assistance" else "external"}],
      [{**reps,"measurement":"duration"}],[{**reps,"notes":"private"}],[{**reps,"loadMg":1000}],
      [{**reps,"workingSets":21}],[{**reps,"min":0}],[{**reps,"max":10001}],
      [{**timed,"max":86400001}],[{**distance,"max":1000000001}],
      [{**reps,"min":1.5}],[{**reps,"min":"1"}],[{**reps,"slotId":"not a safe slot"}],
      [slot(rows[0],i) for i in range(81)]):
        validate(bad,False)
    print("CONNECTED_FULL_WORKOUT_CATALOG_PASS",flush=True)
    # Exercise real authenticated Friends mutations, then check the internal
    # eligibility helper as database owner. No temporary public probe RPC.
    actors=[]
    for handle in ("invite_alpha","invite_bravo","invite_charlie"):
        owner,token=account()
        allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        p=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,p))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    def binding(x,y):
        with psycopg2.connect(db) as conn:
            with conn.cursor() as q:
                q.execute("select connected_identity_private.workout_invite_friendship(%s,%s)",(x,y))
                return q.fetchone()[0]
    need(binding(a,b) is None and binding(a,a) is None,"nonfriend and self denied")
    first=ok("request_friend",ta,p_public_id=pb["publicId"])
    need(binding(a,b) is None,"pending friendship cannot invite")
    accepted=ok("respond_friend",tb,p_request=first["requestId"],p_revision=1,p_action="accept")
    need(binding(a,b)==binding(b,a)==first["requestId"] and binding(a,c) is None,"accepted graph only")
    pb=ok("update_profile",tb,p_revision=pb["revision"],p_discoverable=False)
    need(binding(a,b)==first["requestId"],"accepted private friend remains eligible")
    rollout_admin("update connected_identity_private.entitlements set enabled=false where owner_id=%s",(b,))
    need(binding(a,b) is None,"entitlement denied")
    rollout_admin("update connected_identity_private.entitlements set enabled=true where owner_id=%s",(b,))
    need(binding(a,b)==first["requestId"],"currently eligible friendship")
    need(ok("block_friend",tb,p_public_id=pa["publicId"]) is True,"block")
    need(binding(a,b) is None and binding(b,a) is None,"both directions blocked")
    need(ok("unblock_friend",tb,p_public_id=pa["publicId"]) is True,"unblock")
    need(binding(a,b) is None,"no friendship resurrection")
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '2 minutes' where request_id=%s",(first["requestId"],))
    pb=ok("update_profile",tb,p_revision=pb["revision"],p_discoverable=True)
    new=ok("request_friend",ta,p_public_id=pb["publicId"])
    ok("respond_friend",tb,p_request=new["requestId"],p_revision=1,p_action="accept")
    need(new["requestId"]!=first["requestId"] and binding(a,b)==new["requestId"],"new consent has distinct binding")
    pb=ok("set_participation",tb,p_revision=pb["revision"],p_enabled=False)
    need(binding(a,b) is None,"opt-out denied")
    need(legacy_snapshot()==before,"legacy unchanged")
    capture("invite_foundation",db,stack)
    print("CONNECTED_INVITATION_AUTHORIZATION_FOUNDATION_PASS",flush=True)
