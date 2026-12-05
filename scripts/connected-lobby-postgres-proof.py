"""Phase 03a isolated lobby -> existing session integration proof."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import importlib.util
import uuid
from psycopg2.extras import Json
path=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("friends_fixture",path/"connected-friends-postgres-proof.py")
f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)
connection,execute,wait_blocked,reject=f.connection,f.execute,f.wait_blocked,f.reject
A,B,C,D,E=f.A,f.B,f.C,f.D,f.E
P,API=f.P,f.API
S="connected_fixture_private"
def rpc(c,name,*args):
    assert name in ["mine","update_profile","set_participation","request_friend","respond_friend","block_friend","unblock_friend","invite_workout","workout_lobbies","respond_workout","start_workout"]
    return execute(c,f"select {API}.{name}({','.join(['%s']*len(args))})",args)[0][0]
def commit(c,name,*args):
    r=rpc(c,name,*args);c.commit();return r
def op():return str(uuid.uuid4())
def slot(key,exercise):
    return dict(format="swole-cat-connected-measurement",version=1,slotId=key,exerciseId=exercise,loadType="external",measurement="reps",workingSets=3,min=8,max=12)
def snapshot(c,s):
    r=execute(c,"select connected_fixture_api.snapshot(%s)",(s,))[0][0];c.commit();return r
def cmd(c,s,rev,kind,payload):
    r=execute(c,"select connected_fixture_api.command(%s,%s,%s,%s,%s)",(s,op(),rev,kind,Json(payload)))[0][0];c.commit();return r
def main():
    admin=connection(True);clients=[]
    def client(owner):
        c=connection(False,owner);clients.append(c);return c
    try:
        assert execute(admin,"select current_database()")[0][0]=="connected_isolated_test"
        assert execute(admin,"select to_regclass(%s)",(P+".workout_lobbies",))[0][0] is None
        with admin.cursor() as q:q.execute((path/"fixtures/connected-lobby-postgres.sql").read_text())
        a,b,c,d=[client(x) for x in [A,B,C,D]]
        pa,pb,pd=[commit(x,"mine")["profile"] for x in [a,b,d]]
        aid,bid,did=[p["publicId"] for p in [pa,pb,pd]]
        pb=commit(b,"update_profile",pb["revision"],pb["displayName"],True)
        execute(admin,f"update {P}.friendships set changed_at=now()-interval '2 minutes'")
        plan=[slot("bench-1","bench"),slot("row-1","row")]
        def invite(actor=a,peer=bid,operation=None,slots=plan):
            return commit(actor,"invite_workout",peer,operation or op(),Json(slots))
        def accept(l):return commit(b,"respond_workout",l["lobbyId"],l["revision"],"accept")
        def start(l):return commit(a,"start_workout",l["lobbyId"],l["revision"])
        def connect_friends():
            execute(admin,f"update {P}.friendships set changed_at=now()-interval '2 minutes'")
            req=commit(a,"request_friend",bid)
            return commit(b,"respond_friend",req["requestId"],req["revision"],"accept")
        reject(a,lambda:rpc(a,"invite_workout",bid,op(),Json(plan)),"42501")
        req=commit(a,"request_friend",bid)
        reject(a,lambda:rpc(a,"invite_workout",bid,op(),Json(plan)),"42501")
        commit(b,"respond_friend",req["requestId"],req["revision"],"accept")
        # Existing private friend remains inviteable without public discovery.
        pb=commit(b,"update_profile",pb["revision"],pb["displayName"],False)
        reject(a,lambda:rpc(a,"invite_workout",did,op(),Json(plan)),"42501")
        reject(a,lambda:rpc(a,"invite_workout",bid,op(),Json([plan[0],plan[0]])),"22023")
        reject(a,lambda:rpc(a,"invite_workout",bid,op(),Json([{**plan[0],"loadMg":12}])),"22023")
        operation=op();l=rpc(a,"invite_workout",bid,operation,Json(plan))
        # Duplicate retry from same actor waits for first commit.
        another=client(A)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(commit,another,"invite_workout",bid,operation,Json(plan))
            wait_blocked(admin,a.get_backend_pid(),another.get_backend_pid())
            a.commit();assert future.result(timeout=15)==l
        lid=l["lobbyId"]
        assert l["status"]=="pending" and l["direction"]=="outgoing"
        assert set(l)=={"lobbyId","revision","status","direction","expiresAt","peer"}
        incoming=commit(b,"workout_lobbies")[0];assert incoming["lobbyId"]==lid and incoming["direction"]=="incoming"
        assert commit(d,"workout_lobbies")==[]
        reject(d,lambda:rpc(d,"respond_workout",lid,1,"accept"),"42501")
        reject(a,lambda:rpc(a,"respond_workout",lid,1,"accept"),"42501")
        reject(a,lambda:rpc(a,"start_workout",lid,1),"42501")
        reject(b,lambda:rpc(b,"start_workout",lid,1),"42501")
        reject(b,lambda:rpc(b,"invite_workout",aid,op(),Json(plan)),"55000")
        reject(b,lambda:snapshot(b,lid),"42501")
        reject(b,lambda:execute(b,f"select * from {P}.workout_lobbies"),"42501")
        reject(a,lambda:rpc(a,"invite_workout",bid,operation,Json([plan[0]])),"22023")
        accepted=accept(l)
        reject(b,lambda:rpc(b,"start_workout",lid,accepted["revision"]),"42501")
        reject(a,lambda:rpc(a,"start_workout",lid,1),"40001")
        assert execute(admin,f"select count(*) from {S}.sessions where session_id=%s",(lid,))[0][0]==0
        started=rpc(a,"start_workout",lid,accepted["revision"])
        a.rollback()
        assert execute(admin,f"select count(*) from {S}.sessions where session_id=%s",(lid,))[0][0]==0
        assert commit(a,"workout_lobbies")[0]["status"]=="accepted"
        assert start(accepted)==started
        assert start(accepted)==started
        sa,sb=snapshot(a,lid),snapshot(b,lid)
        assert sa["viewer"]["role"]=="host" and sb["viewer"]["role"]=="participant"
        assert sa["viewer"]["workoutId"]!=sb["viewer"]["workoutId"]
        assert sa["slots"]==sb["slots"]==plan
        reject(d,lambda:snapshot(d,lid),"42501")
        print("CONNECTED_LOBBY_START_ATOMIC_PASS",flush=True)
        cmd(a,lid,0,"grant_editor",{"participantId":sb["viewer"]["participantId"]})
        cmd(b,lid,1,"replace_slot",{"oldSlotId":"bench-1","slot":slot("machine-1","machine")})
        cmd(a,lid,2,"finish_self",{"workoutId":sa["viewer"]["workoutId"]})
        assert snapshot(b,lid)["viewer"]["status"]=="active"
        cmd(b,lid,3,"finish_self",{"workoutId":sb["viewer"]["workoutId"]})
        cmd(a,lid,4,"close",{})
        assert commit(a,"workout_lobbies")==[]
        print("CONNECTED_LOBBY_SESSION_INTEGRATION_PASS",flush=True)
        l=invite()
        assert commit(b,"respond_workout",l["lobbyId"],1,"decline")=={"status":"declined"}
        l=invite();assert commit(a,"respond_workout",l["lobbyId"],1,"cancel")=={"status":"cancelled"}
        l=invite();execute(admin,f"update {P}.workout_lobbies set expires_at=now()-interval '1 minute' where lobby_id=%s",(l["lobbyId"],))
        reject(b,lambda:rpc(b,"respond_workout",l["lobbyId"],1,"accept"),"42501")
        assert commit(b,"workout_lobbies")==[]
        l=invite();accepted=accept(l)
        # Actual friendship mutation, not the legacy seeded session graph.
        graph=commit(a,"mine");commit(a,"block_friend",bid)
        reject(a,lambda:rpc(a,"start_workout",l["lobbyId"],accepted["revision"]),"42501")
        assert commit(b,"workout_lobbies")==[]
        commit(a,"unblock_friend",bid)
        pb=commit(b,"update_profile",pb["revision"],pb["displayName"],True)
        connect_friends()
        reject(a,lambda:rpc(a,"start_workout",l["lobbyId"],accepted["revision"]),"42501")
        l=invite();accepted=accept(l);s=start(accepted)["sessionId"]
        sa=snapshot(a,s);sb=snapshot(b,s)
        # Block wins the graph fence before an already-waiting command.
        rpc(a,"block_friend",bid)
        def waiting():
            try:cmd(b,s,0,"finish_self",{"workoutId":sb["viewer"]["workoutId"]})
            except Exception as ex:
                b.rollback();return getattr(ex,"pgcode",None)
            return "unexpected success"
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(waiting)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            a.commit();assert future.result(timeout=15)=="42501"
        reject(a,lambda:snapshot(a,s),"42501")
        assert execute(admin,f"select revision from {S}.sessions where session_id=%s",(s,))[0][0]==0
        commit(a,"unblock_friend",bid);connect_friends()
        reject(b,lambda:snapshot(b,s),"42501")
        l=invite();accepted=accept(l)
        p=commit(b,"mine")["profile"];p=commit(b,"set_participation",p["revision"],False)
        commit(b,"set_participation",p["revision"],True)
        reject(a,lambda:rpc(a,"start_workout",l["lobbyId"],accepted["revision"]),"42501")
        l=invite();accepted=accept(l)
        execute(admin,f"update {P}.entitlements set enabled=false where owner_id=%s",(B,))
        execute(admin,f"update {P}.entitlements set enabled=true where owner_id=%s",(B,))
        reject(a,lambda:rpc(a,"start_workout",l["lobbyId"],accepted["revision"]),"42501")
        print("CONNECTED_LOBBY_REVOCATION_PASS",flush=True)
        print("CONNECTED_LOBBY_DB_PASS",flush=True)
    finally:
        for c in clients:c.close()
        admin.close()
if __name__=="__main__":main()
