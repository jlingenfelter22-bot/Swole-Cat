"""Actual local provider mid-workout promotion and guest join proof."""
import os
from pathlib import Path
import time
import tomllib
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
import psycopg2
from connected_local_advisors import capture

def prove_dropin(db,stack,account,allow,rollout_admin,ok,denied,request,legacy_snapshot):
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
    before=legacy_snapshot()
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute((Path(__file__).resolve().parent/"fixtures/connected-dropin-candidate.sql").read_text())
            q.execute("notify pgrst,'reload schema'")
            q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') from pg_class where oid='connected_identity_private.promotion_cancellations'::regclass")
            need(q.fetchone()==(True,False,False),"private cancellation table")
    actors=[]
    for handle in ("dropin_alpha","dropin_bravo","dropin_charlie"):
        owner,token=account();allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        p=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,p))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    for _ in range(30):
        code,body=request("/rest/v1/rpc/dropin_invites",payload={},token=ta,schema="connected_identity_api")
        if code==200: break
        time.sleep(1)
    need(code==200 and body==[],"drop-in endpoint ready")
    for token,source,target in ((ta,pa,pb),(ta,pa,pc),(tb,pb,pc)):
        recip=tb if target is pb else tc
        f=ok("request_friend",token,p_public_id=target["publicId"])
        ok("respond_friend",recip,p_request=f["requestId"],p_revision=1,p_action="accept")
    slot={"format":"swole-cat-connected-measurement","version":1,"slotId":"bench","exerciseId":"lib_0","loadType":"external","measurement":"reps","workingSets":3,"min":8,"max":12}
    plan=[slot]
    def op(): return str(uuid.uuid4())
    def payload(peer,operation=None): return {"p_peer":peer["publicId"],"p_operation":operation or op(),"p_slots":plan}
    cancelled=payload(pb)
    need(ok("cancel_promotion",ta,p_operation=cancelled["p_operation"])["terminal"] is True,"cancel before create")
    denied("promote_workout",ta,"42501",**cancelled)
    denied("invite_workout",ta,"42501",**cancelled)
    p=payload(pb)
    denied("promote_workout",None,**p)
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(ok,"promote_workout",ta,**p);y=pool.submit(ok,"promote_workout",ta,**p)
        host=x.result(timeout=20);need(host==y.result(timeout=20),"exact promotion retry")
    lid=host["sessionId"]
    need(host["ownerId"]==a and host["role"]=="host" and host["slots"]==plan,"owner-bound promotion")
    need(ok("workout_lobbies",ta)==ok("workout_lobbies",tb)==[],"no prestart projection")
    guest=ok("dropin_invites",tb)[0]
    need(guest["joinState"]=="pending" and guest["direction"]=="incoming","pending invite")
    need(ok("dropin_invites",tc)==[],"outsider list")
    denied("workout_snapshot",tb,"42501",p_session=lid)
    denied("workout_participants",tb,"42501",p_session=lid)
    denied("preview_workout_invite",tb,"42501",p_lobby=lid)
    denied("respond_workout",tb,"42501",p_lobby=lid,p_revision=guest["revision"],p_action="accept")
    denied("start_workout",ta,"42501",p_lobby=lid,p_revision=guest["revision"])
    denied("invite_workout",ta,"22023",**p)
    denied("invite_workout",tb,"55000",**payload(pc))
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select count(*) from connected_identity_private.workout_members where session_id=%s",(lid,))
            need(q.fetchone()[0]==1,"host only before join")
    replacement={**slot,"exerciseId":"lib_1","slotId":"incline"}
    ok("workout_command",ta,p_session=lid,p_operation=op(),p_expected=1,p_kind="replace_slot",p_payload={"oldSlotId":"bench","slot":replacement})
    join={"p_lobby":lid,"p_revision":guest["revision"],"p_operation":op()}
    denied("join_dropin",tc,"42501",**join)
    denied("join_dropin",ta,"42501",**join)
    denied("join_dropin",tb,"PT409",**{**join,"p_revision":0})
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(ok,"join_dropin",tb,**join);y=pool.submit(ok,"join_dropin",tb,**join)
        receipt=x.result(timeout=20);need(receipt==y.result(timeout=20),"exact guest join retry")
    snap=ok("workout_snapshot",tb,p_session=lid)
    need(snap["slots"]==[replacement] and snap["revision"]==3 and snap["planRevision"]==2,"join current plan")
    need(receipt["remoteWorkoutId"]!=host["remoteWorkoutId"] and snap["viewer"]["workoutId"]==receipt["remoteWorkoutId"],"distinct guest association")
    denied("join_dropin",tb,"42501",**{**join,"p_operation":op()})
    denied("cancel_promotion",ta,"42501",p_operation=p["p_operation"])
    ok("workout_command",ta,p_session=lid,p_operation=op(),p_expected=3,p_kind="finish_self",p_payload={"workoutId":host["remoteWorkoutId"]})
    ok("workout_command",tb,p_session=lid,p_operation=op(),p_expected=4,p_kind="finish_self",p_payload={"workoutId":receipt["remoteWorkoutId"]})
    ok("workout_command",ta,p_session=lid,p_operation=op(),p_expected=5,p_kind="close",p_payload={})
    need(ok("dropin_invites",ta)==ok("dropin_invites",tb)==[],"close releases occupancy")
    def cool():
        rollout_admin("update connected_identity_private.workout_lobbies set created_at=created_at-interval '2 minutes',changed_at=clock_timestamp()-interval '2 minutes',expires_at=least(expires_at,created_at+interval '8 minutes') where host_id=%s and guest_id=%s and status<>'started'",(a,b))
    cool()
    p2=payload(pb);h2=ok("promote_workout",ta,**p2);lid2=h2["sessionId"]
    g2=ok("dropin_invites",tb)[0]
    need(ok("decline_dropin",tb,p_lobby=lid2,p_revision=g2["revision"]) is True,"decline")
    need(ok("dropin_invites",tb)==[],"declined guest free")
    denied("join_dropin",tb,"42501",p_lobby=lid2,p_revision=g2["revision"],p_operation=op())
    independent=ok("invite_workout",tb,**payload(pc))
    ok("respond_workout",tb,p_lobby=independent["lobbyId"],p_revision=1,p_action="cancel")
    need(ok("cancel_promotion",ta,p_operation=p2["p_operation"])["terminal"] is True,"cancel unjoined host")
    denied("promote_workout",ta,"42501",**p2)
    cool()
    p3=payload(pb);h3=ok("promote_workout",ta,**p3);lid3=h3["sessionId"]
    g3=ok("dropin_invites",tb)[0]
    ok("workout_command",ta,p_session=lid3,p_operation=op(),p_expected=1,p_kind="finish_self",p_payload={"workoutId":h3["remoteWorkoutId"]})
    denied("join_dropin",tb,"42501",p_lobby=lid3,p_revision=g3["revision"],p_operation=op())
    ok("workout_command",ta,p_session=lid3,p_operation=op(),p_expected=2,p_kind="close",p_payload={})
    cool()
    p4=payload(pb);h4=ok("promote_workout",ta,**p4);lid4=h4["sessionId"]
    g4=ok("dropin_invites",tb)[0]
    ok("block_friend",tb,p_public_id=pa["publicId"])
    ok("unblock_friend",tb,p_public_id=pa["publicId"])
    denied("join_dropin",tb,"42501",p_lobby=lid4,p_revision=g4["revision"],p_operation=op())
    denied("workout_snapshot",ta,"42501",p_session=lid4)
    need(legacy_snapshot()==before,"personal legacy unchanged")
    capture("dropin",db,stack)
    print("CONNECTED_REAL_DROPIN_PASS",flush=True)
