"""Disposable real Auth/Data API command and completion proof."""
import os
from pathlib import Path
import time
import tomllib
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
import psycopg2
from connected_local_advisors import capture

def prove_commands(db,stack,account,allow,rollout_admin,ok,denied,request,legacy_snapshot):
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
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute((Path(__file__).resolve().parent/"fixtures/connected-workout-command-candidate.sql").read_text())
            q.execute("notify pgrst,'reload schema'")
            for table in ("workout_command_receipts","workout_plan_events"):
                q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') from pg_class where oid=%s::regclass",("connected_identity_private."+table,))
                need(q.fetchone()==(True,False,False),"private command history")
    actors=[]
    for handle in ("command_alpha","command_bravo","command_charlie"):
        owner,token=account();allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        p=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,p))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    for _ in range(30):
        code,body=request("/rest/v1/rpc/workout_participants",payload={"p_session":str(uuid.uuid4())},token=ta,schema="connected_identity_api")
        if code==403 and isinstance(body,dict) and body.get("code")=="42501": break
        time.sleep(1)
    need(code==403 and body.get("code")=="42501","command endpoint ready")
    for token,peer in ((tb,pb),(tc,pc)):
        f=ok("request_friend",ta,p_public_id=peer["publicId"])
        ok("respond_friend",token,p_request=f["requestId"],p_revision=1,p_action="accept")
    slot={"format":"swole-cat-connected-measurement","version":1,"slotId":"bench","exerciseId":"lib_0","loadType":"external","measurement":"reps","workingSets":3,"min":8,"max":12}
    timed={**slot,"slotId":"hang","exerciseId":"lib_307","loadType":"bodyweight","measurement":"duration","min":20000,"max":45000}
    def launch(peer,token):
        invite=ok("invite_workout",ta,p_peer=peer["publicId"],p_operation=str(uuid.uuid4()),p_slots=[slot,timed])
        lid=invite["lobbyId"]
        ok("respond_workout",token,p_lobby=lid,p_revision=1,p_action="accept")
        ok("start_workout",ta,p_lobby=lid,p_revision=2)
        return lid
    lid=launch(pb,tb)
    def snap(t): return ok("workout_snapshot",t,p_session=lid)
    def args(rev,kind,payload,op=None): return {"p_session":lid,"p_operation":op or str(uuid.uuid4()),"p_expected":rev,"p_kind":kind,"p_payload":payload}
    def run(t,rev,kind,payload): return ok("workout_command",t,**args(rev,kind,payload))
    def deny(t,rev,kind,payload,code="42501"): denied("workout_command",t,code,**args(rev,kind,payload))
    va,vb=snap(ta)["viewer"],snap(tb)["viewer"]
    target={"participantId":vb["participantId"]}
    roster=ok("workout_participants",ta,p_session=lid)
    need(set(roster)=={"sessionId","revision","status","selfParticipantId","roster"} and len(roster["roster"])==2 and all(set(r)=={"participantId","role","status"} for r in roster["roster"]),"minimal roster")
    denied("workout_participants",tc,"42501",p_session=lid)
    change={"slotId":"bench","workingSets":4,"min":8,"max":10}
    deny(tb,1,"change_targets",change);deny(tc,1,"change_targets",change)
    deny(tb,1,"grant_editor",target)
    denied("workout_command",None,**args(1,"change_targets",change))
    grant=run(ta,1,"grant_editor",target)
    need(grant["acceptedRevision"]==2 and snap(tb)["viewer"]["role"]=="editor","explicit delegation")
    cmd=args(2,"change_targets",change)
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(ok,"workout_command",tb,**cmd);y=pool.submit(ok,"workout_command",tb,**cmd)
        receipt=x.result(timeout=20)
        need(receipt==y.result(timeout=20) and receipt["acceptedRevision"]==3 and receipt["planRevision"]==2,"exact retry once")
    denied("workout_command",tb,"22023",**{**cmd,"p_payload":{**change,"max":11}})
    deny(ta,2,"reorder_slots",{"slotIds":["hang","bench"]},"PT409")
    deny(ta,3,"change_targets",{**change,"notes":"private"},"22023")
    replacement={**slot,"slotId":"incline","exerciseId":"lib_1"}
    run(tb,3,"replace_slot",{"oldSlotId":"bench","slot":replacement})
    deny(tb,4,"replace_slot",{"oldSlotId":"incline","slot":slot},"22023")
    run(ta,4,"reorder_slots",{"slotIds":["hang","incline"]})
    need([x["slotId"] for x in snap(tb)["slots"]]==["hang","incline"],"shared plan converges")
    run(ta,5,"revoke_editor",target)
    denied("workout_command",tb,"42501",**cmd)
    deny(tb,6,"change_targets",{"slotId":"hang","workingSets":2,"min":20000,"max":40000})
    deny(tb,6,"finish_self",{"workoutId":va["workoutId"]})
    deny(ta,6,"close",{})
    ownfinish=args(6,"finish_self",{"workoutId":va["workoutId"]})
    finish=ok("workout_command",ta,**ownfinish)
    need(finish["acceptedRevision"]==7 and snap(ta)["viewer"]["status"]=="finished" and snap(tb)["viewer"]["status"]=="active","independent finish")
    deny(ta,7,"close",{})
    deny(ta,7,"grant_editor",target)
    run(tb,7,"finish_self",{"workoutId":vb["workoutId"]})
    deny(tb,8,"close",{})
    close=args(8,"close",{})
    result=ok("workout_command",ta,**close)
    need(result["acceptedRevision"]==9 and ok("workout_command",ta,**close)==result,"idempotent close")
    need(ok("workout_command",ta,**ownfinish)==finish,"finish receipt remains recoverable")
    need(snap(ta)["status"]==snap(tb)["status"]=="closed","closed confirmation")
    need(ok("workout_lobbies",ta)==[] and ok("workout_lobbies",tb)==[],"occupancy released")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select count(*) from connected_identity_private.workout_command_receipts where session_id=%s",(lid,))
            need(q.fetchone()[0]==8,"eight accepted commands only")
            q.execute("select plan_revision,kind from connected_identity_private.workout_plan_events where session_id=%s order by plan_revision",(lid,))
            need(q.fetchall()==[(2,"change_targets"),(3,"replace_slot"),(4,"reorder_slots")],"exact plan history")
    old=lid
    lid=launch(pc,tc)
    need(lid!=old,"fresh session after closure")
    # Closed authority cannot revive after block/unblock; active unrelated pair remains.
    ok("block_friend",tb,p_public_id=pa["publicId"]);ok("unblock_friend",tb,p_public_id=pa["publicId"])
    denied("workout_snapshot",ta,"42501",p_session=old)
    denied("workout_command",ta,"42501",**close)
    need(snap(ta)["status"]=="active","unrelated session unaffected")
    ok("block_friend",tc,p_public_id=pa["publicId"])
    denied("workout_snapshot",ta,"42501",p_session=lid)
    need(legacy_snapshot()==before,"personal legacy unchanged")
    capture("session_commands",db,stack)
    print("CONNECTED_REAL_SESSION_COMMANDS_PASS",flush=True)
