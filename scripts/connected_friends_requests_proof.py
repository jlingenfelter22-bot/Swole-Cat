"""Disposable real Auth/API request and response proof, no production data."""
import os
from pathlib import Path
import time
import tomllib
from urllib.parse import urlsplit
from concurrent.futures import ThreadPoolExecutor
import psycopg2
from connected_local_advisors import capture

def prove_requests(db, stack, account, allow, rollout_admin, ok, denied, request, legacy_snapshot):
    stack = Path(stack).resolve()
    target = urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or stack != (Path(os.environ["RUNNER_TEMP"]) / "connected-local-stack").resolve()
            or stack != Path(os.environ["LOCAL_STACK"]).resolve()
            or target.scheme not in ("postgres","postgresql")
            or target.hostname != "127.0.0.1" or target.port != 54322
            or target.path != "/postgres" or target.query or target.fragment
            or (stack / "supabase/.temp/project-ref").exists()
            or tomllib.loads((stack / "supabase/config.toml").read_text())["project_id"] != "connected-local-stack"):
        raise RuntimeError("exact disposable CI target required")
    def need(value,label):
        if not value:
            raise AssertionError(label)
    before = legacy_snapshot()
    actors = []
    for handle in ("req_alpha","req_bravo","req_charlie"):
        owner,token = account()
        allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values (%s,true,clock_timestamp()+interval '1 hour')",(owner,))
        profile=ok("create_profile",token,p_handle=handle,p_opt_in=True,p_discoverable=True)
        actors.append((owner,token,profile))
    (a,ta,pa),(b,tb,pb),(c,tc,pc)=actors
    # Requests are installed as part of the combined Friends migration.
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select to_regclass('connected_identity_private.friend_request_budget')")
            need(q.fetchone()[0] is not None,"combined request schema installed")
    # A denied self-request establishes schema cache readiness without a write.
    for _ in range(30):
        code,body=request("/rest/v1/rpc/request_friend",payload={"p_public_id":pa["publicId"]},token=ta,schema="connected_identity_api")
        if code==403 and isinstance(body,dict) and body.get("code")=="42501": break
        time.sleep(1)
    need(code==403 and body.get("code")=="42501","request endpoint ready")
    denied("request_friend",None,p_public_id=pb["publicId"])
    # Reciprocal simultaneous requests create one pending relationship, never
    # implicit consent. Determine sender from authoritative response.
    with ThreadPoolExecutor(max_workers=2) as pool:
        x=pool.submit(ok,"request_friend",ta,p_public_id=pb["publicId"])
        y=pool.submit(ok,"request_friend",tb,p_public_id=pa["publicId"])
        ra,rb=x.result(timeout=20),y.result(timeout=20)
    need(ra["requestId"]==rb["requestId"] and ra["revision"]==rb["revision"]==1
         and ra["status"]==rb["status"]=="pending" and {ra["direction"],rb["direction"]}=={"incoming","outgoing"},"crossing requests")
    sender,recipient=(ta,tb) if ra["direction"]=="outgoing" else (tb,ta)
    rid=ra["requestId"]
    denied("respond_friend",sender,"42501",p_request=rid,p_revision=1,p_action="accept")
    denied("respond_friend",tc,"42501",p_request=rid,p_revision=1,p_action="accept")
    denied("respond_friend",recipient,"PT409",p_request=rid,p_revision=0,p_action="accept")
    accepted=ok("respond_friend",recipient,p_request=rid,p_revision=1,p_action="accept")
    need(accepted["status"]=="accepted" and accepted["revision"]==2,"explicit acceptance")
    need(ok("friends",ta)[0]["status"]=="accepted" and ok("friends",tb)[0]["status"]=="accepted","mutual list")
    denied("respond_friend",sender,"PT409",p_request=rid,p_revision=1,p_action="remove")
    need(ok("respond_friend",sender,p_request=rid,p_revision=2,p_action="remove")=={"status":"removed"},"terminal minimal response")
    denied("request_friend",ta,"54000",p_public_id=pb["publicId"])
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '2 minutes' where request_id=%s",(rid,))
    again=ok("request_friend",ta,p_public_id=pb["publicId"])
    need(again["requestId"]!=rid and again["revision"]==1,"new request identity after cooldown")
    denied("respond_friend",tb,"42501",p_request=rid,p_revision=1,p_action="accept")
    need(ok("respond_friend",tb,p_request=again["requestId"],p_revision=1,p_action="decline")=={"status":"declined"},"recipient decline")
    third=ok("request_friend",ta,p_public_id=pc["publicId"])
    need(ok("respond_friend",ta,p_request=third["requestId"],p_revision=1,p_action="cancel")=={"status":"cancelled"},"sender cancel")
    # Opt-out invalidates pending requests. Expired requests cannot be accepted.
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '2 minutes' where request_id=%s",(third["requestId"],))
    fourth=ok("request_friend",ta,p_public_id=pc["publicId"])
    pa=ok("set_participation",ta,p_revision=pa["revision"],p_enabled=False)
    denied("respond_friend",tc,"42501",p_request=fourth["requestId"],p_revision=1,p_action="accept")
    need(ok("friends",tc)==[],"optout cancellation")
    pa=ok("set_participation",ta,p_revision=pa["revision"],p_enabled=True)
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '2 minutes' where request_id=%s",(fourth["requestId"],))
    expired=ok("request_friend",ta,p_public_id=pc["publicId"])
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '8 days',expires_at=clock_timestamp()-interval '1 day' where request_id=%s",(expired["requestId"],))
    denied("respond_friend",tc,"42501",p_request=expired["requestId"],p_revision=1,p_action="accept")
    need(ok("friends",tc)==[],"expired pending hidden")
    renewed=ok("request_friend",ta,p_public_id=pc["publicId"])
    need(renewed["requestId"]!=expired["requestId"],"expired request replaced")
    # Commit revoke under graph fence before a queued accept can proceed.
    with psycopg2.connect(db) as admin:
        with admin.cursor() as q:
            q.execute("update connected_identity_private.entitlements set enabled=false where owner_id=%s",(c,))
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending=pool.submit(request,"/rest/v1/rpc/respond_friend",payload={"p_request":renewed["requestId"],"p_revision":1,"p_action":"accept"},token=tc,schema="connected_identity_api")
            blocked=False
            try:
                with psycopg2.connect(db) as observer:
                    observer.autocommit=True
                    with observer.cursor() as q:
                        until=time.monotonic()+8
                        while time.monotonic()<until:
                            q.execute("select exists(select 1 from pg_locks where locktype='advisory' and classid=741003 and objid=1 and objsubid=2 and not granted)")
                            if q.fetchone()[0]: blocked=True;break
                            if pending.done(): break
                            time.sleep(.05)
                need(blocked,"accept queued behind entitlement fence")
            finally:
                admin.commit()
            code,body=pending.result(timeout=15)
            need(code>=400 and body.get("code")=="42501","committed revoke denies queued accept")
    need(ok("respond_friend",tc,p_request=renewed["requestId"],p_revision=1,p_action="decline")=={"status":"declined"},"own terminal action after entitlement loss")
    rollout_admin("update connected_identity_private.friend_request_budget set used=20,day_bucket=floor(extract(epoch from clock_timestamp())/86400)::bigint where owner_id=%s",(a,))
    rollout_admin("update connected_identity_private.friendships set changed_at=clock_timestamp()-interval '2 minutes' where request_id=%s",(again["requestId"],))
    denied("request_friend",ta,"54000",p_public_id=pb["publicId"])
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') from pg_class where oid='connected_identity_private.friend_request_budget'::regclass")
            need(q.fetchone()==(True,False,False),"request budget private")
    need(legacy_snapshot()==before,"legacy unchanged")
    capture("post_requests",db,stack)
    print("CONNECTED_REAL_FRIEND_REQUESTS_PASS",flush=True)
