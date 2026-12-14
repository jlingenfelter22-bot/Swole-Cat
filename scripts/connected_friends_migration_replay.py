"""Package reviewed Friends fixtures and replay as one migration, disposable CI only."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tomllib
import time
from urllib.parse import urlsplit
import psycopg2

SOURCES=("connected-friends-read-candidate.sql","connected-friends-requests-candidate.sql","connected-friends-privacy-candidate.sql")
ROUTES={"friends":{}, "own_blocks":{}, "request_friend":{"p_public_id":"00000000-0000-4000-8000-000000000001"},
 "respond_friend":{"p_request":"00000000-0000-4000-8000-000000000001","p_revision":1,"p_action":"accept"},
 "block_friend":{"p_public_id":"00000000-0000-4000-8000-000000000001"},
 "unblock_friend":{"p_public_id":"00000000-0000-4000-8000-000000000001"}}
def sha(data): return hashlib.sha256(data).hexdigest()
def need(value,label):
    if not value: raise AssertionError(label)

def install_friends(db, stack, actor_token, rollout_admin, request, legacy_snapshot):
    stack=Path(stack).resolve()
    url=urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS")!="true"
        or stack!=(Path(os.environ["RUNNER_TEMP"])/"connected-local-stack").resolve()
        or stack!=Path(os.environ["LOCAL_STACK"]).resolve()
        or url.scheme not in ("postgres","postgresql")
        or url.hostname!="127.0.0.1" or url.port!=54322 or url.path!="/postgres"
        or url.query or url.fragment or (stack/"supabase/.temp/project-ref").exists()
        or tomllib.loads((stack/"supabase/config.toml").read_text())["project_id"]!="connected-local-stack"):
        raise RuntimeError("exact disposable CI target required")
    fixtures=Path(__file__).resolve().parent/"fixtures"
    migrations=stack/"supabase/migrations"
    parents=[]
    for folder in ("connected-release","connected-reverse-block-release"):
        manifest=json.loads((fixtures/folder/"manifest.json").read_text())
        p=migrations/manifest["filename"]
        need(p.is_file() and sha(p.read_bytes())==manifest["sha256"],"pinned parent bytes")
        parents.append({"filename":p.name,"sha256":manifest["sha256"]})
    existing=list(migrations.glob("*.sql"))
    need(len(existing)==3,"only bootstrap and two pinned parents")
    parts=[]; sources=[]
    # Strip only the reviewed outer transaction markers; preserve all SQL bodies.
    for name in SOURCES:
        data=(fixtures/name).read_bytes()
        lines=data.decode("utf-8").splitlines(keepends=True)
        start=[i for i,l in enumerate(lines) if l.strip().lower()=="begin;"]
        end=[i for i,l in enumerate(lines) if l.strip().lower()=="commit;"]
        need(len(start)==len(end)==1 and start[0]<end[0] and all(not l.strip() or l.lstrip().startswith("--") for l in lines[:start[0]]) and all(not l.strip() for l in lines[end[0]+1:]),"exact outer transaction markers")
        parts.append("-- Source: "+name+"\n"+"".join(lines[start[0]+1:end[0]]))
        sources.append({"filename":name,"sha256":sha(data)})
    body=("begin;\n"+"\n".join(parts)+"\ncommit;\n").encode()
    before=legacy_snapshot()
    env={k:v for k,v in os.environ.items() if not k.startswith(("SUPABASE_","PG"))}
    def cli(*args):
        subprocess.run(["supabase",*args],cwd=stack,env=env,check=True,timeout=120)
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select enabled,expected_issuer from connected_identity_private.rollout_control where singleton")
            prior=q.fetchone()
            need(prior is not None and prior[0] is True and prior[1] is not None,"expected synthetic rollout state")
            q.execute("select to_regclass('connected_identity_private.friendships')")
            need(q.fetchone()[0] is None,"Friends not installed yet")
    rollout_admin("update connected_identity_private.rollout_control set enabled=false where singleton")
    try:
        release=fixtures/"connected-friends-release"
        pinned=json.loads((release/"manifest.json").read_text())
        source=release/pinned["filename"]
        need(pinned["parents"]==parents and pinned["sources"]==sources,"exact pinned lineage")
        need(sha(source.read_bytes())==pinned["sha256"] and source.read_bytes()==body,"exact pinned candidate bytes")
        candidate=migrations/source.name
        need(not candidate.exists(),"Friends migration not already staged")
        need(re.fullmatch(r"[0-9]{14}_connected_friends_foundation[.]sql",candidate.name) is not None,"valid version")
        version=candidate.name.split("_",1)[0]
        need(all(version>p["filename"].split("_",1)[0] for p in parents),"ordered after both parents")
        candidate.write_bytes(body)
        cli("migration","up","--help")
        cli("migration","up","--local")
        cli("migration","list","--help")
        cli("migration","list","--local")
        cli("migration","up","--local")
        with psycopg2.connect(db) as conn:
            with conn.cursor() as q:
                q.execute("select enabled,expected_issuer from connected_identity_private.rollout_control where singleton")
                need(q.fetchone()==(False,prior[1]),"installation does not enable rollout or change issuer")
                q.execute("select count(*) from supabase_migrations.schema_migrations where version=%s and name='connected_friends_foundation'",(version,))
                need(q.fetchone()[0]==1,"ledger once")
                for table in ("friendships","friend_request_budget"):
                    q.execute("select relrowsecurity,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') from pg_class where oid=%s::regclass",("connected_identity_private."+table,))
                    need(q.fetchone()==(True,False,False),"private RLS/no table access")
                    # Names are fixed constants above.
                    q.execute("select count(*) from connected_identity_private."+table)
                    need(q.fetchone()[0]==0,"no seeded production relationships or budgets")
                q.execute("""select p.proname,p.prosecdef,has_function_privilege('anon',p.oid,'EXECUTE'),
                  has_function_privilege('authenticated',p.oid,'EXECUTE') from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                  where n.nspname='connected_identity_api' and p.proname=any(%s)""",(list(ROUTES),))
                rows=q.fetchall()
                need(len(rows)==len(ROUTES) and {r[0] for r in rows}==set(ROUTES)
                  and all(r[1:]==(False,False,True) for r in rows),"six narrow invoker wrappers")
                q.execute("notify pgrst,'reload schema'")
        for route,payload in ROUTES.items():
            for _ in range(30):
                code,result=request("/rest/v1/rpc/"+route,payload=payload,token=actor_token,schema="connected_identity_api")
                if code==403 and isinstance(result,dict) and result.get("code")=="42501": break
                time.sleep(.2)
            need(code==403 and isinstance(result,dict) and result.get("code")=="42501","disabled authenticated RPC denied")
        need(legacy_snapshot()==before,"legacy unchanged by migration")
        need(candidate.read_bytes()==body,"exact combined candidate")
        for parent in parents:
            need(sha((migrations/parent["filename"]).read_bytes())==parent["sha256"],"parent remains unchanged")
        # This remains a candidate until all following actual API proofs pass.
        output=stack/"friends-migration-output"
        output.mkdir()
        shutil.copyfile(candidate,output/candidate.name)
        (output/"manifest.json").write_text(json.dumps({"filename":candidate.name,"sha256":sha(body),
            "parents":parents,"sources":sources,"status":"candidate; publish only after all provider proofs pass"},indent=2)+"\n")
        print("CONNECTED_FRIENDS_MIGRATION_REPLAY_PASS",flush=True)
    finally:
        rollout_admin("update connected_identity_private.rollout_control set enabled=%s where singleton",(prior[0],))
