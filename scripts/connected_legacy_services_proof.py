"""Legacy byte-transfer and real plan-share Edge Function coexistence proof.
Only loopback, only synthetic accounts/data. No credentials or share codes logged.
"""
import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import psycopg2

def prove_legacy_services(label, owner, token, outsider, base, db, key, http, request, require):
    u,d=urllib.parse.urlsplit(base),urllib.parse.urlsplit(db)
    require(u.scheme=="http" and u.hostname in ("127.0.0.1","localhost") and u.port==54321 and not u.path,"local storage only")
    require(d.hostname in ("127.0.0.1","localhost") and d.port==54322 and d.path=="/postgres","local share database only")
    name=owner+"/fixture-"+label+"-"+uuid.uuid4().hex+".json"
    bucket="/storage/v1/object/swole-cat-backups/"
    data=json.dumps({"fixture":label,"workouts":[{"id":"sample","sets":[1,2,3]}]},sort_keys=True).encode()
    def storage(method,path,who,body=None,content_type="application/json"):
        headers={"apikey":key,"Content-Type":content_type}
        if who is not None: headers["Authorization"]="Bearer "+who
        req=urllib.request.Request(base+path,data=body,headers=headers,method=method)
        try:
            with http.open(req,timeout=15) as res: return res.status,res.read()
        except urllib.error.HTTPError as ex: return ex.code,ex.read()
    status,_=storage("POST",bucket+name,token,data)
    require(status in (200,201),"backup upload status "+str(status))
    status,actual=storage("GET","/storage/v1/object/authenticated/swole-cat-backups/"+name,token)
    require(status==200 and hashlib.sha256(actual).digest()==hashlib.sha256(data).digest(),"backup byte integrity")
    for who in (outsider,None):
        status,_=storage("GET","/storage/v1/object/authenticated/swole-cat-backups/"+name,who)
        require(status>=400,"foreign/anonymous backup read denied")
    status,_=storage("GET","/storage/v1/object/public/swole-cat-backups/"+name,None)
    require(status>=400,"private bucket not publicly readable")
    status,_=storage("POST",bucket+name+".foreign.json",outsider,data)
    require(status>=400,"foreign folder upload denied")
    # Storage may report success with zero rows on RLS-filtered delete.
    storage("DELETE",bucket+name,outsider)
    status,actual=storage("GET","/storage/v1/object/authenticated/swole-cat-backups/"+name,token)
    require(status==200 and actual==data,"foreign delete leaves bytes unchanged")
    status,_=storage("DELETE",bucket+name,token)
    require(status in (200,204),"owner delete allowed")
    status,_=storage("GET","/storage/v1/object/authenticated/swole-cat-backups/"+name,token)
    require(status>=400,"owner deleted backup no longer readable")
    print("CONNECTED_STORAGE_"+label.upper()+"_PASS",flush=True)

    envelope={"format":"swole-cat-share","version":1,"kind":"routine","routine":{"name":"Fixture "+label,"exercises":[]}}
    endpoint="/functions/v1/plan-share"
    status,response=request(endpoint,{"action":"create","envelope":envelope},token)
    require(status==200 and isinstance(response,dict) and response.get("ok") is True,"real plan-share create "+str(status))
    code=response.get("code")
    require(isinstance(code,str) and len(code)==22 and code.startswith("SC-"),"share code format")
    digest=hashlib.sha256(code.encode()).hexdigest()
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select owner_id::text,payload_json,expires_at>now(),code_hash from public.plan_shares where code_hash=%s",(digest,))
            row=q.fetchone()
            require(row==(owner,envelope,True,digest),"hashed share persisted with owner and payload")
    status,response=request(endpoint,{"action":"resolve","code":code},outsider)
    require(status==200 and response.get("envelope")==envelope,"another account resolves valid share")
    status,response=request(endpoint,{"action":"resolve","code":code})
    require(status==200 and response.get("envelope")==envelope,"existing anonymous share resolution preserved")
    status,_=request(endpoint,{"action":"create","envelope":envelope})
    require(status==401,"unauthenticated share creation denied")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("update public.plan_shares set created_at=now()-interval '8 days',expires_at=now()-interval '1 day' where code_hash=%s",(digest,))
    status,_=request(endpoint,{"action":"resolve","code":code},outsider)
    require(status==404,"expired share cannot resolve")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select count(*) from public.plan_shares where code_hash=%s",(digest,))
            require(q.fetchone()[0]==0,"expired share removed by existing function")
    print("CONNECTED_PLAN_SHARE_"+label.upper()+"_PASS",flush=True)
