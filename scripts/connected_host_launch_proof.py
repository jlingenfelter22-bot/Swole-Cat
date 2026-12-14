"""Actual local provider atomic launch proof, only disposable synthetic accounts."""
import os
from pathlib import Path
import time
import tomllib
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
import psycopg2
from connected_local_advisors import capture

def prove_launch(db,stack,account,allow,rollout_admin,ok,denied,request,legacy_snapshot):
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
            q.execute((Path(__file__).resolve().parent/"fixtures/connected-host-launch-candidate.sql").read_text())
            q.execute("notify pgrst,'reload schema'")
            for table in ("workout_sessions","workout_members"):
                q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') from pg_class where oid=%s::regclass",("connected_identity_private."+table,))
                need(q.fetchone()==(True,False,False),"private session tables")
            q.execute("""select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='connected_identity_api' and p.proname in('start_workout','workout_snapshot') and not p.prosecdef
            and not has_function_privilege('anon',p.oid,'EXECUTE') and has_function_privilege('authenticated',p.oid,'EXECUTE')""")
            need(q.fetchone()[0]==2,"narrow invoker wrappers")
    actors=[]
    for handle in ("launch_alpha","launch_bravo","launch_charlie"):
        owner,token=account();allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        p=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,p))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    for _ in range(30):
        code,body=request("/rest/v1/rpc/workout_snapshot",payload={"p_session":str(uuid.uuid4())},token=ta,schema="connected_identity_api")
        if code==403 and isinstance(body,dict) and body.get("code")=="42501": break
        time.sleep(1)
    need(code==403 and body.get("code")=="42501","snapshot endpoint ready")
    for token,peer in ((tb,pb),(tc,pc)):
        f=ok("request_friend",ta,p_public_id=peer["publicId"])
        ok("respond_friend",token,p_request=f["requestId"],p_revision=1,p_action="accept")
    plan=[{"format":"swole-cat-connected-measurement","version":1,"slotId":"slot1","exerciseId":"lib_0","loadType":"external","measurement":"reps","workingSets":3,"min":8,"max":12}]
    invite=ok("invite_workout",ta,p_peer=pb["publicId"],p_operation=str(uuid.uuid4()),p_slots=plan)
    lid=invite["lobbyId"]
    def start(token,rev): return ok("start_workout",token,p_lobby=lid,p_revision=rev)
    def deny_start(token,rev,code="42501"): denied("start_workout",token,code,p_lobby=lid,p_revision=rev)
    deny_start(ta,1)
    denied("workout_snapshot",tb,"42501",p_session=lid)
    accepted=ok("respond_workout",tb,p_lobby=lid,p_revision=1,p_action="accept")
    deny_start(tb,2);deny_start(tc,2);deny_start(ta,1,"PT409")
    denied("start_workout",None,p_lobby=lid,p_revision=2)
    # Deliberate failure on the second membership; prove one transaction rolls
    # back session and both associations, leaving invitation accepted.
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("""create function connected_identity_private.test_launch_abort() returns trigger
            language plpgsql set search_path='' as $abort$ begin
            if new.role='participant' then raise exception 'fixture abort' using errcode='23514'; end if;
            return new; end $abort$;
            revoke all on function connected_identity_private.test_launch_abort() from public,anon,authenticated;
            create trigger test_launch_abort before insert on connected_identity_private.workout_members
            for each row execute function connected_identity_private.test_launch_abort()""")
    try:
        deny_start(ta,2,"23514")
        with psycopg2.connect(db) as conn:
            with conn.cursor() as q:
                q.execute("select (select count(*) from connected_identity_private.workout_sessions where session_id=%s),(select count(*) from connected_identity_private.workout_members where session_id=%s),(select status from connected_identity_private.workout_lobbies where lobby_id=%s)",(lid,lid,lid))
                need(q.fetchone()==(0,0,"accepted"),"atomic rollback")
    finally:
        with psycopg2.connect(db) as conn:
            with conn.cursor() as q:
                q.execute("drop trigger test_launch_abort on connected_identity_private.workout_members; drop function connected_identity_private.test_launch_abort()")
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(start,ta,2);y=pool.submit(start,ta,2)
        need(x.result(timeout=20)==y.result(timeout=20)=={"sessionId":lid,"status":"started"},"same exact retry")
    deny_start(ta,3,"PT409")
    sa=ok("workout_snapshot",ta,p_session=lid);sb=ok("workout_snapshot",tb,p_session=lid)
    need(set(sa)==set(sb)=={"sessionId","revision","planRevision","status","slots","viewer"} and sa["slots"]==sb["slots"]==plan,"minimal shared snapshot")
    va,vb=sa["viewer"],sb["viewer"]
    need(set(va)==set(vb)=={"participantId","workoutId","role","status","authorityRevision"},"own association projection")
    need(va["role"]=="host" and vb["role"]=="participant" and va["participantId"]!=vb["participantId"] and va["workoutId"]!=vb["workoutId"],"independent associations")
    need(ok("workout_snapshot",ta,p_session=lid)==sa,"stable retry snapshot")
    denied("workout_snapshot",tc,"42501",p_session=lid)
    denied("workout_snapshot",None,p_session=lid)
    denied("invite_workout",ta,"55000",p_peer=pc["publicId"],p_operation=str(uuid.uuid4()),p_slots=plan)
    need(ok("workout_lobbies",ta)[0]["status"]=="started" and ok("workout_lobbies",tb)[0]["status"]=="started","occupied shared session")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select count(*) from connected_identity_private.workout_members where session_id=%s",(lid,))
            need(q.fetchone()[0]==2,"exactly two members")
            q.execute("select s.expires_at<=min(e.valid_until) from connected_identity_private.workout_sessions s join connected_identity_private.workout_members m using(session_id) join connected_identity_private.entitlements e using(owner_id) where s.session_id=%s group by s.expires_at",(lid,))
            need(q.fetchone()[0],"session deadline bounded by entitlement")
    # Permanent access loss revokes the lobby AND active session.
    ok("block_friend",tb,p_public_id=pa["publicId"])
    ok("unblock_friend",tb,p_public_id=pa["publicId"])
    for token in (ta,tb):
        denied("workout_snapshot",token,"42501",p_session=lid)
        need(ok("workout_lobbies",token)==[],"revoked session hidden")
    deny_start(ta,2)
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select status from connected_identity_private.workout_sessions where session_id=%s",(lid,))
            need(q.fetchone()==("revoked",),"permanently revoked")
            q.execute("delete from auth.users where id=%s",(b,))
            need(q.rowcount==1,"synthetic guest deletion")
            q.execute("select (select count(*) from connected_identity_private.workout_sessions where session_id=%s),(select count(*) from connected_identity_private.workout_members where session_id=%s)",(lid,lid))
            need(q.fetchone()==(0,0),"session association cascade")
    need(legacy_snapshot()==before,"existing personal cloud data unchanged")
    capture("host_launch",db,stack)
    print("CONNECTED_REAL_HOST_LAUNCH_PASS",flush=True)
