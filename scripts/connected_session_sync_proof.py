"""Disposable actual provider coherent revision/history reads."""
import os
from pathlib import Path
import time
import tomllib
import uuid
from urllib.parse import urlsplit
import psycopg2
from connected_local_advisors import capture

def prove_sync(db,stack,account,allow,rollout_admin,ok,denied,request,legacy_snapshot):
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
            q.execute((Path(__file__).resolve().parent/"fixtures/connected-session-sync-candidate.sql").read_text())
            q.execute("notify pgrst,'reload schema'")
    actors=[]
    for handle in ("sync_alpha","sync_bravo","sync_charlie"):
        owner,token=account();allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        p=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,p))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    for _ in range(30):
        code,body=request("/rest/v1/rpc/participation_snapshot",payload={"p_session":op()},token=ta,schema="connected_identity_api")
        if code==403 and isinstance(body,dict) and body.get("code")=="42501": break
        time.sleep(1)
    need(code==403 and body.get("code")=="42501","sync endpoint ready")
    f=ok("request_friend",ta,p_public_id=pb["publicId"])
    ok("respond_friend",tb,p_request=f["requestId"],p_revision=1,p_action="accept")
    slot={"format":"swole-cat-connected-measurement","version":1,"slotId":"bench","exerciseId":"lib_0","loadType":"external","measurement":"reps","workingSets":3,"min":8,"max":12}
    host=ok("promote_workout",ta,p_peer=pb["publicId"],p_operation=op(),p_slots=[slot])
    lid=host["sessionId"]
    def watch(t): return ok("participation_snapshot",t,p_session=lid)
    def structure(t): return ok("structure_snapshot",t,p_session=lid)
    need(watch(ta)["peerStatus"]=="pending" and structure(ta)["planEvents"]==[],"initial state")
    denied("participation_snapshot",tb,"42501",p_session=lid)
    denied("structure_snapshot",tb,"42501",p_session=lid)
    denied("structure_snapshot",tc,"42501",p_session=lid)
    denied("structure_snapshot",None,p_session=lid)
    inv=ok("dropin_invites",tb)[0]
    receipt=ok("join_dropin",tb,p_lobby=lid,p_revision=inv["revision"],p_operation=op())
    need(watch(ta)["peerStatus"]==watch(tb)["peerStatus"]=="active","joined peers")
    change={"slotId":"bench","workingSets":4,"min":8,"max":12}
    ok("workout_command",ta,p_session=lid,p_operation=op(),p_expected=2,p_kind="change_targets",p_payload=change)
    replacement={**slot,"slotId":"incline","exerciseId":"lib_1"}
    ok("workout_command",ta,p_session=lid,p_operation=op(),p_expected=3,p_kind="replace_slot",p_payload={"oldSlotId":"bench","slot":replacement})
    x,y=structure(ta),structure(tb)
    need(x["planEvents"]==y["planEvents"] and x["snapshot"]["slots"]==y["snapshot"]["slots"]==[replacement],"missed edits recover current plan")
    need([e["planRevision"] for e in x["planEvents"]]==[2,3] and x["snapshot"]["planRevision"]==3 and x["snapshot"]["revision"]==4,"complete ordered history")
    need(x["planEvents"][0]["before"]==slot and x["snapshot"]["retired"][0]["slot"]["workingSets"]==4,"old occurrence retained")
    need(x["snapshot"]["viewer"]["workoutId"]!=y["snapshot"]["viewer"]["workoutId"],"viewer isolation")
    need(all(set(e)=={"planRevision","revision","type","payload","before"} for e in x["planEvents"]),"minimal history")
    ok("leave_session",tb,p_session=lid,p_participant=receipt["participantId"],p_workout=receipt["remoteWorkoutId"])
    after=watch(ta)
    need(after["peerStatus"]=="left" and len(after["roster"])==1 and after["revision"]==5,"departure propagated")
    denied("participation_snapshot",tb,"42501",p_session=lid)
    denied("structure_snapshot",tb,"42501",p_session=lid)
    ok("block_friend",tb,p_public_id=pa["publicId"])
    denied("structure_snapshot",ta,"42501",p_session=lid)
    need(legacy_snapshot()==before,"private data unchanged")
    capture("session_sync",db,stack)
    print("CONNECTED_REAL_SESSION_SYNC_READ_PASS",flush=True)
