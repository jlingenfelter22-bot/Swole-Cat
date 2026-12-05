"""Phase 02a disposable friendship proof; run after identity proof only."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import importlib.util
import psycopg2
path=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("identity_fixture",path/"connected-identity-postgres-proof.py")
f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)
connection,execute,wait_blocked,reject=f.connection,f.execute,f.wait_blocked,f.reject
A,B,C,D,E=f.A,f.B,f.C,f.D,f.E
P,API=f.P,f.API

def rpc(c,name,*args):
    assert name in ["mine","create_profile","update_profile","set_participation","find_handle","friends","request_friend","respond_friend","block_friend","unblock_friend","own_blocks"]
    return execute(c,f"select {API}.{name}({','.join(['%s']*len(args))})",args)[0][0]
def commit_rpc(c,name,*args):
    result=rpc(c,name,*args);c.commit();return result
def main():
    admin=connection(True);clients=[]
    def client(owner):
        c=connection(False,owner);clients.append(c);return c
    try:
        assert execute(admin,"select current_database()")[0][0]=="connected_isolated_test"
        assert execute(admin,"select to_regclass(%s)",(P+".friendships",))[0][0] is None
        with admin.cursor() as q:q.execute((path/"fixtures/connected-friends-postgres.sql").read_text())
        a,b,c,d,e=[client(x) for x in [A,B,C,D,E]]
        execute(admin,f"update {P}.entitlements set enabled=true where owner_id=%s",(A,))
        p=commit_rpc(a,"mine")["profile"]
        p=commit_rpc(a,"set_participation",p["revision"],True)
        pa=commit_rpc(a,"update_profile",p["revision"],"Jake",True)
        pb=commit_rpc(b,"mine")["profile"]
        pc=commit_rpc(c,"create_profile","third_friend","Third",True,True)
        pd=commit_rpc(d,"mine")["profile"]
        aid,bid,cid,did=[p["publicId"] for p in [pa,pb,pc,pd]]
        assert commit_rpc(a,"friends")==[]
        assert commit_rpc(a,"find_handle","trainingpartner")["publicId"]==bid
        reject(e,lambda:rpc(e,"request_friend",bid),"42501")
        reject(a,lambda:rpc(a,"request_friend",aid),"42501")
        reject(a,lambda:rpc(a,"request_friend",did),"42501")
        reject(b,lambda:execute(b,f"select * from {P}.friendships"),"42501")
        reject(b,lambda:execute(b,f"update {P}.friendships set status='accepted'"),"42501")
        first=rpc(a,"request_friend",bid)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(commit_rpc,b,"request_friend",aid)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            a.commit()
            crossed=future.result(timeout=15)
        assert first["requestId"]==crossed["requestId"]
        assert first["status"]==crossed["status"]=="pending"
        assert first["direction"]=="outgoing" and crossed["direction"]=="incoming"
        assert commit_rpc(a,"request_friend",bid)==first
        rid,rev=first["requestId"],first["revision"]
        assert execute(admin,f"select count(*) from {P}.friendships")[0][0]==1
        reject(a,lambda:rpc(a,"respond_friend",rid,rev,"accept"),"42501")
        reject(c,lambda:rpc(c,"respond_friend",rid,rev,"accept"),"42501")
        reject(b,lambda:rpc(b,"respond_friend",rid,rev+1,"accept"),"40001")
        accepted=commit_rpc(b,"respond_friend",rid,rev,"accept")
        assert accepted["status"]=="accepted"
        assert commit_rpc(a,"friends")[0]["profile"]=={"publicId":bid,"handle":pb["handle"],"displayName":pb["displayName"]}
        assert commit_rpc(c,"friends")==[]
        assert set(accepted)=={"requestId","revision","status","direction","profile"}
        print("CONNECTED_FRIEND_REQUEST_CONCURRENCY_PASS",flush=True)

        # Privacy changes hide search but do not break existing friendships.
        pb=commit_rpc(b,"update_profile",pb["revision"],pb["displayName"],False)
        assert commit_rpc(a,"find_handle",pb["handle"]) is None
        assert commit_rpc(a,"friends")[0]["status"]=="accepted"
        assert commit_rpc(a,"request_friend",bid)["status"]=="accepted"
        # Block updates the same identity graph atomically.
        assert commit_rpc(a,"block_friend",bid)
        assert commit_rpc(a,"own_blocks")==[{"publicId":bid,"handle":pb["handle"]}]
        assert commit_rpc(b,"own_blocks")==[]
        assert commit_rpc(c,"own_blocks")==[]
        assert commit_rpc(a,"friends")==commit_rpc(b,"friends")==[]
        reject(b,lambda:rpc(b,"request_friend",aid),"42501")
        assert commit_rpc(b,"find_handle",pa["handle"]) is None
        assert commit_rpc(b,"unblock_friend",aid) # cannot remove A's block
        reject(b,lambda:rpc(b,"request_friend",aid),"42501")
        assert commit_rpc(a,"unblock_friend",bid)
        assert commit_rpc(a,"own_blocks")==[]
        assert commit_rpc(a,"friends")==[]
        reject(b,lambda:rpc(b,"request_friend",aid),"54000")
        execute(admin,f"update {P}.friendships set changed_at=now()-interval '2 minutes'")
        retry=commit_rpc(b,"request_friend",aid)
        assert retry["requestId"]!=rid
        reject(a,lambda:rpc(a,"respond_friend",rid,rev,"accept"),"42501")
        assert commit_rpc(a,"respond_friend",retry["requestId"],retry["revision"],"decline")=={"status":"declined"}
        assert commit_rpc(b,"friends")==[]
        print("CONNECTED_FRIEND_BLOCK_RETRY_PASS",flush=True)

        # Sender-only cancellation, then fresh request; opt-out cancels
        # pending requests and prevents revival of old IDs.
        req=commit_rpc(a,"request_friend",cid)
        reject(c,lambda:rpc(c,"respond_friend",req["requestId"],req["revision"],"cancel"),"42501")
        assert commit_rpc(a,"respond_friend",req["requestId"],req["revision"],"cancel")=={"status":"cancelled"}
        execute(admin,f"update {P}.friendships set changed_at=now()-interval '2 minutes'")
        req=commit_rpc(a,"request_friend",cid)
        pc=commit_rpc(c,"set_participation",pc["revision"],False)
        assert commit_rpc(a,"friends")==[]
        reject(c,lambda:rpc(c,"respond_friend",req["requestId"],req["revision"],"accept"),"42501")
        pc=commit_rpc(c,"set_participation",pc["revision"],True)
        assert commit_rpc(c,"friends")==[]
        pc=commit_rpc(c,"update_profile",pc["revision"],pc["displayName"],True)
        execute(admin,f"update {P}.friendships set changed_at=now()-interval '2 minutes'")
        req=commit_rpc(a,"request_friend",cid)
        accepted=commit_rpc(c,"respond_friend",req["requestId"],req["revision"],"accept")
        execute(admin,f"update {P}.entitlements set enabled=false where owner_id=%s",(C,))
        assert commit_rpc(a,"friends")==[]
        reject(c,lambda:rpc(c,"friends"),"42501")
        assert commit_rpc(c,"respond_friend",accepted["requestId"],accepted["revision"],"remove")=={"status":"removed"}
        assert commit_rpc(a,"friends")==[]
        print("CONNECTED_FRIEND_PRIVACY_EXIT_PASS",flush=True)
        assert execute(admin,"select relrowsecurity from pg_class where oid=%s::regclass",(P+".friendships",))[0][0]
        print("CONNECTED_FRIENDS_DB_PASS",flush=True)
    finally:
        for c in clients:c.close()
        admin.close()
if __name__=="__main__":main()
