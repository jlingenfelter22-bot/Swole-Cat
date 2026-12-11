"""Actual Friends JS flow against guarded disposable Auth/Data API."""
import base64
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import urlsplit
from connected_local_jwt_proof import local_signer

def prove_friends_wire(account, rollout_admin, allow, base, db, status, status_path, issuer):
    stack=Path(os.environ["LOCAL_STACK"]).resolve()
    if (os.environ.get("GITHUB_ACTIONS")!="true"
            or stack!=(Path(os.environ["RUNNER_TEMP"])/"connected-local-stack").resolve()
            or status_path.resolve()!=stack/"stack-status.json"
            or base!="http://127.0.0.1:54321"
            or urlsplit(db).hostname!="127.0.0.1" or urlsplit(db).port!=54322
            or (stack/"supabase/.temp/project-ref").exists()):
        raise RuntimeError("disposable CI target required")
    key=status.get("PUBLISHABLE_KEY","")
    if not key.startswith("sb_publishable_"): raise RuntimeError("actual publishable key required")
    fixture_issuer="https://connected-proof.invalid/auth/v1"
    actors=[]
    for _ in range(2):
        owner,token=account()
        part=token.split(".")[1]
        claims=json.loads(base64.urlsafe_b64decode(part+"="*(-len(part)%4)))
        if claims.get("iss")!=issuer or claims.get("sub")!=owner: raise RuntimeError("local token subject/issuer mismatch")
        signer=local_signer(token,claims,base,db,status_path)
        actors.append({"owner":owner,"token":signer(iss=fixture_issuer)})
        allow(owner)
        rollout_admin("insert into connected_identity_private.entitlements values (%s,true,clock_timestamp()+interval '1 hour')",(owner,))
    rollout_admin("update connected_identity_private.rollout_control set expected_issuer=%s where singleton",(fixture_issuer,))
    try:
        env={k:v for k,v in os.environ.items() if not k.startswith(("SUPABASE_","PG"))}
        env["CONNECTED_REAL_TRANSPORT_PROOF"]="1"
        r=subprocess.run(["node",str(Path(__file__).with_name("connected-real-friends-transport-proof.mjs"))],
            input=json.dumps({"a":actors[0],"b":actors[1],"key":key,"base":base}).encode(),
            env=env,capture_output=True,timeout=120)
        if r.returncode or r.stdout.strip()!=b"CONNECTED_REAL_JS_FRIENDS_FLOW_PASS":
            raise RuntimeError("real JS Friends proof failed; raw output withheld")
        print("CONNECTED_REAL_JS_FRIENDS_FLOW_PASS",flush=True)
    finally:
        rollout_admin("update connected_identity_private.rollout_control set expected_issuer=%s where singleton",(issuer,))
