"""Negative JWT test signer for the disposable CI Auth instance only."""
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import tomllib
from urllib.parse import urlsplit

def need(ok, label):
    if not ok:
        raise AssertionError(label)

def b64(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode()

def local_signer(token, claims, base, db, status_path):
    api, database = urlsplit(base), urlsplit(db)
    need(api.scheme=="http" and api.hostname in ("127.0.0.1","localhost") and api.port==54321 and not api.path,"local API only")
    need(database.hostname in ("127.0.0.1","localhost") and database.port==54322 and database.path=="/postgres","local DB only")
    need(os.environ.get("GITHUB_ACTIONS")=="true","disposable CI runner only")
    stack=Path(os.environ["LOCAL_STACK"]).resolve()
    need(stack.parent==Path(os.environ["RUNNER_TEMP"]).resolve() and stack.name=="connected-local-stack","disposable stack only")
    need(status_path.resolve()==stack/"stack-status.json","local status only")
    project=tomllib.loads((stack/"supabase/config.toml").read_text())["project_id"]
    need(project=="connected-local-stack","local project only")
    # The pinned CLI serializes signing JWKs in GOTRUE_JWT_KEYS.
    result=subprocess.run(["docker","inspect","--format","{{json .Config.Env}}","supabase_auth_"+project],capture_output=True,timeout=10)
    need(result.returncode==0,"local Auth inspection")
    env=dict(item.split("=",1) for item in json.loads(result.stdout) if "=" in item)
    head,body,sig=token.split(".")
    header=json.loads(base64.urlsafe_b64decode(head+"="*(-len(head)%4)))
    alg=header.get("alg")
    need(alg in ("ES256","RS256","HS256"),"supported local JWT algorithm")
    keys=json.loads(env.get("GOTRUE_JWT_KEYS","[]"))
    if isinstance(keys,dict): keys=keys.get("keys",[])
    matches=[k for k in keys if k.get("kid")==header.get("kid") and k.get("alg")==alg]
    if alg=="HS256" and not header.get("kid"):
        secret=env.get("GOTRUE_JWT_SECRET","")
        need(len(secret)>=32,"local HMAC key")
        key={"kty":"oct","k":b64(secret.encode())}
    else:
        need(len(matches)==1,"unique matching local JWK")
        key=matches[0]
    # Node built-in crypto; secrets passed through stdin only, never argv/logs.
    js=r"""
const crypto=require('node:crypto');
try {
 const {key,alg,original,signature,data}=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
 if(alg==='HS256'){
  const sign=s=>crypto.createHmac('sha256',Buffer.from(key.k,'base64url')).update(s).digest();
  const actual=Buffer.from(signature,'base64url'),expected=sign(original);
  if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))process.exit(2);
  process.stdout.write(sign(data).toString('base64url'));
 }else{
  const privateKey=crypto.createPrivateKey({key,format:'jwk'});
  const publicKey=crypto.createPublicKey(privateKey);
  const opts=alg==='ES256'?{dsaEncoding:'ieee-p1363'}:{};
  if(!crypto.verify('sha256',Buffer.from(original),{key:publicKey,...opts},Buffer.from(signature,'base64url')))process.exit(2);
  process.stdout.write(crypto.sign('sha256',Buffer.from(data),{key:privateKey,...opts}).toString('base64url'));
 }
}catch{process.exit(3)}
"""
    def variant(**changes):
        unsigned=head+"."+b64(json.dumps(dict(claims,**changes),separators=(",",":")).encode())
        result=subprocess.run(["node","-e",js],input=json.dumps({"key":key,"alg":alg,"original":head+"."+body,"signature":sig,"data":unsigned}).encode(),capture_output=True,timeout=10)
        need(result.returncode==0 and re.fullmatch(rb"[A-Za-z0-9_-]+",result.stdout) is not None,"local signature verification/signing")
        return unsigned+"."+result.stdout.decode()
    print("CONNECTED_LOCAL_JWT_SIGNER_"+alg,flush=True)
    return variant
