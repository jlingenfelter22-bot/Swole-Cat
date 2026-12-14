"""Disposable actual Auth/Data API pre-start invitation lifecycle proof."""
import os
from pathlib import Path
import time
import tomllib
import uuid
from urllib.parse import urlsplit
from concurrent.futures import ThreadPoolExecutor
import psycopg2
from connected_local_advisors import capture

def prove_prestart(db,stack,account,allow,rollout_admin,ok,denied,request,legacy_snapshot):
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
    root=Path(__file__).resolve().parent
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute((root/"fixtures/connected-prestart-invitations-candidate.sql").read_text())
            q.execute("notify pgrst,'reload schema'")
            for table in ("workout_lobbies","workout_invite_budget"):
                q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') from pg_class where oid=%s::regclass",("connected_identity_private."+table,))
                need(q.fetchone()==(True,False,False),"private tables")
            q.execute("""select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
             where n.nspname='connected_identity_api' and p.proname in('invite_workout','workout_lobbies','preview_workout_invite','respond_workout')
             and not p.prosecdef and not has_function_privilege('anon',p.oid,'EXECUTE') and has_function_privilege('authenticated',p.oid,'EXECUTE')""")
            need(q.fetchone()[0]==4,"four narrow authenticated invoker wrappers")
    actors=[]
    for handle in ("lobby_alpha","lobby_bravo","lobby_charlie"):
        owner,token=account();allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        p=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,p))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    for _ in range(30):
        code,body=request("/rest/v1/rpc/workout_lobbies",payload={},token=ta,schema="connected_identity_api")
        if code==200: break
        time.sleep(1)
    need(code==200 and body==[],"lobby endpoint ready")
    def slot(ex,load,metric,key,maxi):
        return {"format":"swole-cat-connected-measurement","version":1,"slotId":key,
          "exerciseId":ex,"loadType":load,"measurement":metric,"workingSets":3,"min":1,"max":maxi}
    plan=[slot("lib_0","external","reps","bench",12),
          slot("lib_307","bodyweight","duration","hang",45000),
          slot("lib_305","external","distance","drag",30000)]
    def op(): return str(uuid.uuid4())
    def args(peer,operation=None,slots=None):
        return {"p_peer":peer,"p_operation":operation or op(),"p_slots":plan if slots is None else slots}
    def new_invite(): return ok("invite_workout",ta,**args(pb["publicId"]))
    def respond(token,row,action,revision=None):
        return ok("respond_workout",token,p_lobby=row["lobbyId"],p_revision=row["revision"] if revision is None else revision,p_action=action)
    def no_access(row):
        denied("preview_workout_invite",ta,"42501",p_lobby=row["lobbyId"])
        denied("preview_workout_invite",tb,"42501",p_lobby=row["lobbyId"])
    def cool():
        # Only synthetic time adjustment; keep the original deadline.
        rollout_admin("""update connected_identity_private.workout_lobbies set
          created_at=created_at-interval '2 minutes',changed_at=clock_timestamp()-interval '2 minutes',
          expires_at=least(expires_at,created_at+interval '8 minutes')
          where host_id in (%s,%s) and guest_id in (%s,%s) and status in('declined','cancelled','revoked')""",(a,b,a,b))
    denied("workout_lobbies",None)
    denied("invite_workout",None,**args(pb["publicId"]))
    denied("invite_workout",ta,"42501",**args(pb["publicId"]))
    fr=ok("request_friend",ta,p_public_id=pb["publicId"])
    denied("invite_workout",ta,"42501",**args(pb["publicId"]))
    ok("respond_friend",tb,p_request=fr["requestId"],p_revision=1,p_action="accept")
    pb=ok("update_profile",tb,p_revision=pb["revision"],p_discoverable=False)
    denied("invite_workout",ta,"42501",**args(pc["publicId"]))
    denied("invite_workout",ta,"22023",**args(pb["publicId"],slots=[{**plan[0],"notes":"private"}]))
    first_args=args(pb["publicId"])
    with ThreadPoolExecutor(max_workers=2) as pool:
        f=pool.submit(ok,"invite_workout",ta,**first_args)
        g=pool.submit(ok,"invite_workout",ta,**first_args)
        first,duplicate=f.result(timeout=20),g.result(timeout=20)
    need(first==duplicate and first["direction"]=="outgoing" and first["status"]=="pending","exact concurrent retry")
    need(set(first)=={"lobbyId","revision","status","direction","expiresAt","peer"},"minimal listing")
    incoming=ok("workout_lobbies",tb)
    need(len(incoming)==1 and incoming[0]["lobbyId"]==first["lobbyId"] and incoming[0]["direction"]=="incoming","recipient listing")
    need(ok("workout_lobbies",tc)==[],"outsider list empty")
    need(ok("preview_workout_invite",tb,p_lobby=first["lobbyId"])=={"lobbyId":first["lobbyId"],"revision":1,"slots":plan},"shared plan preview")
    denied("preview_workout_invite",tc,"42501",p_lobby=first["lobbyId"])
    denied("respond_workout",tc,"42501",p_lobby=first["lobbyId"],p_revision=1,p_action="accept")
    denied("respond_workout",ta,"42501",p_lobby=first["lobbyId"],p_revision=1,p_action="accept")
    denied("invite_workout",ta,"22023",**{**first_args,"p_slots":[plan[0]]})
    denied("invite_workout",tb,"55000",**args(pa["publicId"]))
    denied("respond_workout",tb,"PT409",p_lobby=first["lobbyId"],p_revision=0,p_action="accept")
    accepted=respond(tb,first,"accept")
    need(accepted["status"]=="accepted" and accepted["revision"]==2 and accepted["expiresAt"]==first["expiresAt"],"explicit acceptance does not extend deadline")
    need(ok("invite_workout",ta,**first_args)["status"]=="accepted","exact retry after consent")
    need(respond(ta,accepted,"cancel")=={"status":"cancelled"},"host cancellation")
    need(ok("workout_lobbies",ta)==[] and ok("workout_lobbies",tb)==[],"cancel hidden")
    no_access(first);denied("invite_workout",ta,"42501",**first_args)
    denied("invite_workout",ta,"54000",**args(pb["publicId"]))
    cool()
    second=new_invite();need(respond(tb,second,"decline")=={"status":"declined"},"recipient decline");cool()
    # Explicit expiry bounded by access horizon, not extended by renewal.
    rollout_admin("update connected_identity_private.entitlements set valid_until=clock_timestamp()+interval '2 minutes' where owner_id=%s",(b,))
    short=new_invite()
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select l.expires_at<=e.valid_until from connected_identity_private.workout_lobbies l join connected_identity_private.entitlements e on e.owner_id=l.guest_id where l.lobby_id=%s",(short["lobbyId"],))
            need(q.fetchone()[0],"deadline capped by entitlement")
    rollout_admin("update connected_identity_private.entitlements set valid_until=clock_timestamp()+interval '1 hour' where owner_id=%s",(b,))
    need(ok("workout_lobbies",ta)[0]["expiresAt"]==short["expiresAt"],"renewal cannot extend invite")
    rollout_admin("update connected_identity_private.workout_lobbies set created_at=clock_timestamp()-interval '3 minutes',changed_at=clock_timestamp()-interval '3 minutes',expires_at=clock_timestamp()-interval '1 minute' where lobby_id=%s",(short["lobbyId"],))
    need(ok("workout_lobbies",ta)==[],"expired hidden");no_access(short)
    denied("respond_workout",tb,"42501",p_lobby=short["lobbyId"],p_revision=1,p_action="accept")
    # Graph fence serializes block with consent. No surviving invitation.
    pending=new_invite()
    with ThreadPoolExecutor(max_workers=2) as pool:
        accept=pool.submit(request,"/rest/v1/rpc/respond_workout",payload={"p_lobby":pending["lobbyId"],"p_revision":1,"p_action":"accept"},token=tb,schema="connected_identity_api")
        block=pool.submit(ok,"block_friend",ta,p_public_id=pb["publicId"])
        code,body=accept.result(timeout=20);need(block.result(timeout=20) is True,"block succeeds")
    need(code==200 or (code>=400 and isinstance(body,dict) and body.get("code")=="42501"),"serialized block and accept")
    need(ok("workout_lobbies",ta)==[] and ok("workout_lobbies",tb)==[],"block revokes");no_access(pending)
    ok("unblock_friend",ta,p_public_id=pb["publicId"])
    no_access(pending)
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '2 minutes' where request_id=%s",(fr["requestId"],))
    pb=ok("update_profile",tb,p_revision=pb["revision"],p_discoverable=True)
    renewed=ok("request_friend",ta,p_public_id=pb["publicId"])
    ok("respond_friend",tb,p_request=renewed["requestId"],p_revision=1,p_action="accept")
    no_access(pending);cool()
    # Opt-out and re-enable cannot revive an accepted invitation.
    consent=new_invite();respond(tb,consent,"accept")
    pb=ok("set_participation",tb,p_revision=pb["revision"],p_enabled=False)
    pb=ok("set_participation",tb,p_revision=pb["revision"],p_enabled=True)
    no_access(consent);cool()
    revoked=new_invite()
    rollout_admin("update connected_identity_private.tester_allowlist set enabled=false where owner_id=%s",(b,))
    rollout_admin("update connected_identity_private.tester_allowlist set enabled=true where owner_id=%s",(b,))
    no_access(revoked);cool()
    revoked2=new_invite()
    rollout_admin("update connected_identity_private.entitlements set enabled=false where owner_id=%s",(b,))
    rollout_admin("update connected_identity_private.entitlements set enabled=true where owner_id=%s",(b,))
    no_access(revoked2);cool()
    revoked3=new_invite()
    rollout_admin("update connected_identity_private.rollout_control set enabled=false where singleton")
    try:
        denied("workout_lobbies",ta,"42501")
        denied("preview_workout_invite",tb,"42501",p_lobby=revoked3["lobbyId"])
    finally:
        rollout_admin("update connected_identity_private.rollout_control set enabled=true where singleton")
    no_access(revoked3);cool()
    rollout_admin("update connected_identity_private.workout_invite_budget set used=20,day_bucket=floor(extract(epoch from clock_timestamp())/86400)::bigint where owner_id=%s",(a,))
    denied("invite_workout",ta,"54000",**args(pb["publicId"]))
    rollout_admin("update connected_identity_private.workout_invite_budget set used=1 where owner_id=%s",(a,))
    last=new_invite()
    rollout_admin("delete from auth.sessions where user_id=%s",(b,))
    denied("preview_workout_invite",tb,"42501",p_lobby=last["lobbyId"])
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("delete from auth.users where id=%s",(b,))
            need(q.rowcount==1,"synthetic account deleted")
            q.execute("select count(*) from connected_identity_private.workout_lobbies where host_id=%s or guest_id=%s",(b,b))
            need(q.fetchone()[0]==0,"account cascade")
    need(ok("workout_lobbies",ta)==[],"deleted peer hidden")
    need(legacy_snapshot()==before,"legacy unchanged")
    capture("prestart",db,stack)
    print("CONNECTED_REAL_PRESTART_INVITATIONS_PASS",flush=True)
