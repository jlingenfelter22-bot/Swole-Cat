"""Actual local provider self-departure and delayed-join recovery proof."""
import os
from pathlib import Path
import time
import tomllib
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
import psycopg2
from connected_local_advisors import capture

def prove_departure(db,stack,account,allow,rollout_admin,ok,denied,request,legacy_snapshot):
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
    def op(): return str(uuid.uuid4())
    before=legacy_snapshot()
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute((Path(__file__).resolve().parent/"fixtures/connected-departure-candidate.sql").read_text())
            q.execute("notify pgrst,'reload schema'")
            q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') from pg_class where oid='connected_identity_private.join_cancellations'::regclass")
            need(q.fetchone()==(True,False,False),"private join tombstones")
    actors=[]
    for handle in ("depart_alpha","depart_bravo","depart_charlie"):
        owner,token=account();allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        p=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,p))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    for _ in range(30):
        code,body=request("/rest/v1/rpc/promotion_status",payload={"p_operation":op()},token=ta,schema="connected_identity_api")
        if code==200: break
        time.sleep(1)
    need(code==200 and body["status"]=="unknown" and body["sessionId"] is None,"unknown not terminal")
    for token,peer,recipient in ((ta,pb,tb),(tb,pc,tc),(ta,pc,tc)):
        f=ok("request_friend",token,p_public_id=peer["publicId"])
        ok("respond_friend",recipient,p_request=f["requestId"],p_revision=1,p_action="accept")
    plan=[{"format":"swole-cat-connected-measurement","version":1,"slotId":"bench","exerciseId":"lib_0","loadType":"external","measurement":"reps","workingSets":3,"min":8,"max":12}]
    def promote(peer):
        key=op();h=ok("promote_workout",ta,p_peer=peer["publicId"],p_operation=key,p_slots=plan)
        return key,h
    def leave_args(session,viewer):
        return {"p_session":session,"p_participant":viewer["participantId"],"p_workout":viewer["workoutId"]}
    def command(t,lid,rev,kind,payload):
        return ok("workout_command",t,p_session=lid,p_operation=op(),p_expected=rev,p_kind=kind,p_payload=payload)
    key,h=promote(pb);lid=h["sessionId"]
    inv=ok("dropin_invites",tb)[0]
    need(ok("promotion_status",ta,p_operation=key)["status"]=="pending","own status")
    need(ok("promotion_status",tc,p_operation=key)["status"]=="unknown","foreign status opaque")
    j={"p_lobby":lid,"p_revision":inv["revision"],"p_operation":op()}
    denied("cancel_join",tc,"42501",p_lobby=lid,p_operation=j["p_operation"])
    denied("cancel_join",None,p_lobby=lid,p_operation=j["p_operation"])
    # Race cancellation and acceptance. Regardless of lock order, this exact
    # operation cannot retain an active guest or be replayed later.
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(request,"/rest/v1/rpc/join_dropin",payload=j,token=tb,schema="connected_identity_api")
        y=pool.submit(ok,"cancel_join",tb,p_lobby=lid,p_operation=j["p_operation"])
        code,body=x.result(timeout=20);terminal=y.result(timeout=20)
    need(code==200 or (code>=400 and body.get("code")=="42501"),"join/cancel serialized")
    need(terminal=={"ownerId":b,"operationId":j["p_operation"],"sessionId":lid,"terminal":True},"exact terminal proof")
    need(ok("cancel_join",tb,p_lobby=lid,p_operation=j["p_operation"])==terminal,"terminal retry")
    denied("join_dropin",tb,"42501",**j)
    denied("workout_snapshot",tb,"42501",p_session=lid)
    hs=ok("workout_snapshot",ta,p_session=lid)
    need(hs["viewer"]["status"]=="active","host still active")
    # Before-join cancellation does not decline the invite itself. Explicit
    # decline or a new join operation remains available in that case.
    if code!=200:
        ok("decline_dropin",tb,p_lobby=lid,p_revision=inv["revision"])
    else:
        denied("cancel_join",tb,"42501",p_lobby=lid,p_operation=op())
    # Departed/declined guest free to start elsewhere; host unaffected.
    other=ok("invite_workout",tb,p_peer=pc["publicId"],p_operation=op(),p_slots=plan)
    ok("respond_workout",tb,p_lobby=other["lobbyId"],p_revision=1,p_action="cancel")
    host_args=leave_args(lid,hs["viewer"])
    denied("leave_session",tb,"42501",**host_args)
    denied("leave_session",ta,"42501",**{**host_args,"p_workout":op()})
    result=ok("leave_session",ta,**host_args)
    need(result["status"]=="removed" and ok("leave_session",ta,**host_args)==result,"immutable own departure")
    denied("workout_snapshot",ta,"42501",p_session=lid)
    need(ok("dropin_invites",ta)==[],"host occupancy released")
    # New prestart session: host departs while guest remains active.
    invite=ok("invite_workout",ta,p_peer=pc["publicId"],p_operation=op(),p_slots=plan)
    second=invite["lobbyId"]
    ok("respond_workout",tc,p_lobby=second,p_revision=1,p_action="accept")
    ok("start_workout",ta,p_lobby=second,p_revision=2)
    hs=ok("workout_snapshot",ta,p_session=second);gs=ok("workout_snapshot",tc,p_session=second)
    command(ta,second,1,"grant_editor",{"participantId":gs["viewer"]["participantId"]})
    ok("leave_session",ta,**leave_args(second,hs["viewer"]))
    gs=ok("workout_snapshot",tc,p_session=second)
    need(gs["viewer"]["status"]=="active" and gs["revision"]==3,"guest remains independent")
    denied("workout_command",tc,"42501",p_session=second,p_operation=op(),p_expected=3,p_kind="change_targets",p_payload={"slotId":"bench","workingSets":4,"min":8,"max":12})
    command(tc,second,3,"finish_self",{"workoutId":gs["viewer"]["workoutId"]})
    need(ok("workout_snapshot",tc,p_session=second)["status"]=="closed","orphan closes on last finish")
    denied("workout_snapshot",ta,"42501",p_session=second)
    # Revoked membership still permits a minimal own departure with valid
    # session and rollout. It never reopens old shared data.
    rollout_admin("update connected_identity_private.workout_lobbies set created_at=created_at-interval '2 minutes',changed_at=clock_timestamp()-interval '2 minutes',expires_at=least(expires_at,created_at+interval '8 minutes') where host_id=%s and guest_id=%s and status<>'started'",(a,c))
    k3,h3=promote(pc);third=h3["sessionId"]
    vs=ok("workout_snapshot",ta,p_session=third)["viewer"]
    rollout_admin("update connected_identity_private.entitlements set enabled=false where owner_id=%s",(a,))
    denied("workout_snapshot",ta,"42501",p_session=third)
    proof=ok("leave_session",ta,**leave_args(third,vs))
    need(proof["status"]=="removed","self cleanup after entitlement revoke")
    rollout_admin("update connected_identity_private.entitlements set enabled=true where owner_id=%s",(a,))
    denied("workout_snapshot",ta,"42501",p_session=third)
    rollout_admin("delete from auth.sessions where user_id=%s",(a,))
    denied("leave_session",ta,"42501",**leave_args(third,vs))
    need(legacy_snapshot()==before,"legacy unchanged")
    capture("departure",db,stack)
    print("CONNECTED_REAL_DEPARTURE_RECOVERY_PASS",flush=True)
