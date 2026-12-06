"""Phase 01a disposable identity test. Runs after session DB proof."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import importlib.util
import psycopg2

path=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("session_fixture",path/"connected-session-postgres-proof.py")
f=importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)
connection,execute,wait_blocked,reject=f.connection,f.execute,f.wait_blocked,f.reject
A,B,C,D,E=f.A,f.B,f.C,f.D,f.E
P="connected_identity_private"
API="connected_identity_api"

def rpc(c,name,*args):
    assert name in ["mine","create_profile","update_profile","set_participation","find_handle"]
    placeholders=",".join(["%s"]*len(args))
    result=execute(c,f"select {API}.{name}({placeholders})",args)[0][0]
    return result

def commit_rpc(c,name,*args):
    result=rpc(c,name,*args)
    c.commit()
    return result

def main():
    admin=connection(True)
    clients=[]
    def client(owner):
        c=connection(False,owner);clients.append(c);return c
    try:
        assert execute(admin,"select current_database()")[0][0]=="connected_isolated_test"
        assert execute(admin,"select to_regnamespace(%s)",(P,))[0][0] is None
        with admin.cursor() as q:q.execute((path/"fixtures/connected-identity-postgres.sql").read_text())
        for x in [C,D,E]:
            execute(admin,"insert into auth.users(id) values(%s) on conflict do nothing",(x,))
        for x in [A,B,C,D]:
            execute(admin,f"insert into {P}.entitlements values(%s,true,now()+interval '1 day')",(x,))
        execute(admin,f"insert into {P}.entitlements values(%s,true,now()-interval '1 day')",(E,))
        a,b,c,d,e=[client(x) for x in [A,B,C,D,E]]
        anon=connection();clients.append(anon)
        execute(anon,"set role anon");anon.commit()
        assert commit_rpc(a,"mine")=={"eligible":True,"profile":None}
        assert commit_rpc(e,"mine")=={"eligible":False,"profile":None}
        reject(e,lambda:rpc(e,"create_profile","expired","Expired",True,False),"42501")
        reject(anon,lambda:rpc(anon,"mine"),"42501")
        for sql in [
          f"select * from {P}.profiles",
          f"update {P}.entitlements set enabled=true",
          f"delete from {P}.profiles",
          f"insert into {P}.blocks values('{A}','{B}')"
        ]:reject(b,lambda sql=sql:execute(b,sql),"42501")
        reject(a,lambda:rpc(a,"create_profile","admin","Name",True,False),"22023")
        reject(a,lambda:rpc(a,"create_profile","MixedCase","Name",True,False),"22023")
        reject(a,lambda:rpc(a,"create_profile","example","Name",False,False),"22023")
        reject(a,lambda:rpc(a,"create_profile","example","bad\u202e",True,False),"22023")
        reject(a,lambda:rpc(a,"create_profile","example"," ",True,False),"22023")
        first=rpc(a,"create_profile","jakeswole","Jake L",True,False)
        def competing_claim():
            try:commit_rpc(b,"create_profile","jakeswole","Partner",True,True)
            except psycopg2.Error as ex:
                b.rollback();return ex.pgcode
            return "unexpected success"
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(competing_claim)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            a.commit()
            assert future.result(timeout=15)=="P1001"
        assert commit_rpc(a,"mine")["profile"]==first
        assert commit_rpc(b,"mine")["profile"] is None
        reject(a,lambda:rpc(a,"create_profile","anothername","Other",True,True),"P1002")
        reject(b,lambda:rpc(b,"create_profile","jakeswole","Other",True,False),"P1001")
        second=commit_rpc(b,"create_profile","trainingpartner","Zoë 猫",True,True)
        assert first["publicId"]!=second["publicId"]
        assert set(first)=={"publicId","handle","displayName","optedIn","discoverable","revision"}
        print("CONNECTED_IDENTITY_UNIQUE_OWNER_PASS",flush=True)

        # Exact lookup returns only minimal public data. No enumeration,
        # auth UUID or access to private profiles. Default flow private.
        assert commit_rpc(b,"find_handle","jakeswole") is None
        assert commit_rpc(b,"find_handle","not_present") is None
        reject(c,lambda:rpc(c,"find_handle","trainingpartner"),"42501")
        assert commit_rpc(a,"find_handle","trainingpartner")=={
          "publicId":second["publicId"],"handle":"trainingpartner","displayName":"Zoë 猫"}
        assert commit_rpc(a,"find_handle","training") is None
        revised=commit_rpc(a,"update_profile",1,"Jake",True)
        assert revised["revision"]==2 and revised["publicId"]==first["publicId"]
        reject(a,lambda:rpc(a,"update_profile",1,"Stale",False),"40001")
        found=commit_rpc(b,"find_handle","jakeswole")
        assert found=={"publicId":first["publicId"],"handle":"jakeswole","displayName":"Jake"}
        assert commit_rpc(b,"mine")["profile"]==second
        print("CONNECTED_IDENTITY_DISCOVERY_PASS",flush=True)

        # Graph changes use the same fence. Block hides both directions;
        # membership/relationship endpoints are not implemented here.
        graph=connection();clients.append(graph)
        execute(graph,"select pg_catalog.pg_advisory_xact_lock(741003,1)")
        execute(graph,f"insert into {P}.blocks values(%s,%s)",(A,B))
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(commit_rpc,b,"find_handle","jakeswole")
            wait_blocked(admin,graph.get_backend_pid(),b.get_backend_pid())
            graph.commit()
            assert future.result(timeout=15) is None
        assert commit_rpc(a,"find_handle","trainingpartner") is None
        execute(graph,"select pg_catalog.pg_advisory_xact_lock(741003,1)")
        execute(graph,f"delete from {P}.blocks where blocker=%s and blocked=%s",(A,B));graph.commit()
        off=commit_rpc(a,"set_participation",2,False)
        assert off["revision"]==3 and not off["optedIn"] and not off["discoverable"]
        reject(c,lambda:rpc(c,"create_profile","jakeswole","Other",True,False),"P1001")
        assert commit_rpc(b,"find_handle","jakeswole") is None
        reject(a,lambda:rpc(a,"find_handle","trainingpartner"),"42501")
        resumed=commit_rpc(a,"set_participation",3,True)
        assert resumed["revision"]==4 and resumed["optedIn"] and not resumed["discoverable"]
        assert commit_rpc(b,"find_handle","jakeswole") is None
        commit_rpc(a,"update_profile",4,"Jake",True)
        execute(graph,"select pg_catalog.pg_advisory_xact_lock(741003,1)")
        execute(graph,f"update {P}.entitlements set enabled=false where owner_id=%s",(A,));graph.commit()
        assert commit_rpc(b,"find_handle","jakeswole") is None
        reject(a,lambda:rpc(a,"update_profile",5,"Denied",True),"42501")
        assert commit_rpc(a,"mine")["eligible"] is False
        assert commit_rpc(a,"set_participation",5,False)["optedIn"] is False
        reject(a,lambda:rpc(a,"set_participation",6,True),"42501")
        print("CONNECTED_IDENTITY_PRIVACY_ENTITLEMENT_PASS",flush=True)

        # Lookup budget: separate committed requests. At most 40 successful
        # calls even if this rapid burst spans one fixed-minute boundary.
        commit_rpc(d,"create_profile","lookup_tester","Tester",True,False)
        denied=0
        for _ in range(45):
            try:commit_rpc(d,"find_handle","not_present")
            except psycopg2.Error as ex:
                assert ex.pgcode=="54000",str(ex);d.rollback();denied+=1
        assert denied>=5
        assert execute(admin,"select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=%s and c.relkind='r' and not c.relrowsecurity",(P,))[0][0]==0
        print("CONNECTED_IDENTITY_LOOKUP_BUDGET_PASS",flush=True)
        print("CONNECTED_IDENTITY_DB_PASS",flush=True)
    finally:
        for c in clients:c.close()
        admin.close()

if __name__=="__main__":main()
