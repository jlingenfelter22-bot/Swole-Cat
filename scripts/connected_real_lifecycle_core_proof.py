"""Actual JS lifecycle and core proof against disposable Auth/Data API only."""
import base64
import json
import os
from pathlib import Path
import subprocess
import tomllib
from urllib.parse import urlsplit
from connected_local_jwt_proof import local_signer
import psycopg2
from connected_local_advisors import capture

def prove_lifecycle_core(account, rollout_admin, allow, base, db, status, status_path, issuer, legacy_snapshot):
    stack=Path(os.environ["LOCAL_STACK"]).resolve()
    target=urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS")!="true"
            or stack!=(Path(os.environ["RUNNER_TEMP"])/"connected-local-stack").resolve()
            or status_path.resolve()!=stack/"stack-status.json"
            or base!="http://127.0.0.1:54321"
            or target.scheme not in ("postgres","postgresql")
            or target.hostname!="127.0.0.1" or target.port!=54322 or target.path!="/postgres"
            or target.query or target.fragment
            or (stack/"supabase/.temp/project-ref").exists()
            or tomllib.loads((stack/"supabase/config.toml").read_text())["project_id"]!="connected-local-stack"):
        raise RuntimeError("exact disposable CI target required")
    key=status.get("PUBLISHABLE_KEY","")
    if not key.startswith("sb_publishable_"): raise RuntimeError("actual publishable key required")
    before=legacy_snapshot()
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute((Path(__file__).resolve().parent/"fixtures/connected-prestart-terminal-candidate.sql").read_text())
            q.execute("notify pgrst,'reload schema'")
            q.execute("select has_function_privilege('anon','connected_identity_api.cancel_prestart_invite(uuid)','EXECUTE'),prosecdef from pg_proc where oid='connected_identity_api.cancel_prestart_invite(uuid)'::regprocedure")
            if q.fetchone()!=(False,False): raise RuntimeError("prestart cancellation grants invalid")
    fixture_issuer="https://connected-proof.invalid/auth/v1"
    actors=[]
    for _ in range(10):
        owner,token=account()
        part=token.split(".")[1]
        claims=json.loads(base64.urlsafe_b64decode(part+"="*(-len(part)%4)))
        if claims.get("iss")!=issuer or claims.get("sub")!=owner:
            raise RuntimeError("actual local token subject/issuer mismatch")
        signer=local_signer(token,claims,base,db,status_path)
        actors.append({"owner":owner,"token":signer(iss=fixture_issuer)})
        allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values(%s,true,clock_timestamp()+interval '1 hour')",(owner,))
    rollout_admin("update connected_identity_private.rollout_control set expected_issuer=%s where singleton",(fixture_issuer,))
    try:
        env={k:v for k,v in os.environ.items() if not k.startswith(("SUPABASE_","PG"))}
        env["CONNECTED_REAL_TRANSPORT_PROOF"]="1"
        r=subprocess.run(["node",str(Path(__file__).with_name("connected-real-lifecycle-core-proof.mjs"))],
            input=json.dumps({**dict(zip("abcdefghij",actors)), "key":key,"base":base}).encode(),
            env=env,capture_output=True,timeout=120)
        if r.returncode or not {b"CONNECTED_REAL_JS_LIFECYCLE_CORE_PASS", b"CONNECTED_REAL_JS_TERMINAL_CORE_PASS", b"CONNECTED_REAL_JS_PRESTART_CORE_PASS", b"CONNECTED_REAL_JS_PRESTART_CANCEL_PASS", b"CONNECTED_REAL_JS_DURABLE_EDITING_PASS"}.issubset(r.stdout.splitlines()):
            # Only fixed stage labels may leave this subprocess. Never print
            # assertion values, HTTP bodies, credentials or raw output.
            for label in ("input","friendship","promotion","late join history","late join invitation","late join attachment","late join roster","departure","terminal friendship","terminal completion","terminal closure","terminal promotion cancellation","terminal join release","prestart friendship","prestart create","prestart acceptance","prestart start","prestart attach","prestart durable editing","prestart completion","prestart terminal setup","prestart terminal lost reply","prestart terminal race"):
                if ("Connected actual lifecycle proof failed at "+label).encode() in r.stderr.splitlines():
                    print("Lifecycle proof failed at stage: "+label,flush=True)
            raise RuntimeError("real JS lifecycle proof failed; raw output withheld")
        if legacy_snapshot()!=before:
            raise RuntimeError("legacy data changed during lifecycle proof")
        print("CONNECTED_REAL_JS_LIFECYCLE_CORE_PASS",flush=True)
        print("CONNECTED_REAL_JS_TERMINAL_CORE_PASS",flush=True)
        print("CONNECTED_REAL_JS_PRESTART_CORE_PASS",flush=True)
        print("CONNECTED_REAL_JS_PRESTART_CANCEL_PASS",flush=True)
        print("CONNECTED_REAL_JS_DURABLE_EDITING_PASS",flush=True)
    finally:
        rollout_admin("update connected_identity_private.rollout_control set expected_issuer=%s where singleton",(issuer,))
    capture("prestart_terminal",db,stack)
