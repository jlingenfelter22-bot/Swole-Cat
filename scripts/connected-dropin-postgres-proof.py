"""Phase 04b real disposable PostgreSQL proof; no actual user data."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import importlib.util
import psycopg2
from psycopg2.extras import Json
path=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("lobby_fixture",path/"connected-lobby-postgres-proof.py")
f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)
connection,execute,wait_blocked,reject=f.connection,f.execute,f.wait_blocked,f.reject
A,B,C,D=f.A,f.B,f.C,f.D
P,API,S=f.P,f.API,f.S
op,slot,snapshot,cmd=f.op,f.slot,f.snapshot,f.cmd
def rpc(c,name,*args):
    assert name in ["mine","update_profile","request_friend","respond_friend","block_friend","unblock_friend","promote_workout","dropin_invites","join_dropin","cancel_promotion","decline_dropin","workout_lobbies","promotion_status","leave_session","cancel_join","participation_snapshot"]
    return execute(c,f"select {API}.{name}({','.join(['%s']*len(args))})",args)[0][0]
def commit(c,name,*args):
    r=rpc(c,name,*args);c.commit();return r
def main():
    admin=connection(True);clients=[]
    def client(owner):
        c=connection(False,owner);clients.append(c);return c
    try:
        assert execute(admin,"select current_database()")[0][0]=="connected_isolated_test"
        assert execute(admin,"select to_regclass(%s)",(P+".promotion_cancellations",))[0][0] is None
        with admin.cursor() as q:q.execute((path/"fixtures/connected-dropin-postgres.sql").read_text())
        a,b,d=[client(x) for x in [A,B,D]]
        pa,pb=[commit(x,"mine")["profile"] for x in [a,b]]
        bid=pb["publicId"]
        plan=[slot("bench-1","bench"),slot("row-1","row")]
        def promote(operation=None):return commit(a,"promote_workout",bid,operation or op(),Json(plan))
        def invite():return commit(b,"dropin_invites")[0]
        # Tombstone before delayed creation, scoped to actor.
        cancelled=op()
        assert commit(a,"cancel_promotion",cancelled)=={"ownerId":A,"operationId":cancelled,"terminal":True}
        assert commit(a,"promotion_status",cancelled)=={"ownerId":A,"operationId":cancelled,"sessionId":None,"status":"cancelled"}
        reject(a,lambda:rpc(a,"promote_workout",bid,cancelled,Json(plan)),"42501")
        key=op();proof=promote(key);s=proof["sessionId"]
        assert proof["ownerId"]==A and proof["role"]=="host" and proof["slots"]==plan
        assert promote(key)==proof
        assert commit(a,"promotion_status",key)=={"ownerId":A,"operationId":key,"sessionId":s,"status":"pending"}
        for other,owner in [(b,B),(d,D)]:
            assert commit(other,"promotion_status",key)=={"ownerId":owner,"operationId":key,"sessionId":None,"status":"unknown"}
        assert commit(a,"workout_lobbies")==commit(b,"workout_lobbies")==[]
        assert commit(d,"dropin_invites")==[]
        l=invite();assert l["joinState"]=="pending"
        projection=commit(a,"participation_snapshot",s)
        assert set(projection)=={"sessionId","revision","planRevision","status","selfParticipantId","roster","peerStatus"}
        assert projection["peerStatus"]=="pending" and len(projection["roster"])==1
        reject(b,lambda:rpc(b,"participation_snapshot",s),"42501")
        reject(d,lambda:rpc(d,"participation_snapshot",s),"42501")
        assert execute(admin,f"select count(*) from {S}.members where session_id=%s",(s,))[0][0]==1
        reject(b,lambda:snapshot(b,s),"42501")
        reject(d,lambda:rpc(d,"join_dropin",s,l["revision"],op()),"42501")
        reject(a,lambda:rpc(a,"join_dropin",s,l["revision"],op()),"42501")
        reject(b,lambda:execute(b,f"select * from {P}.promotion_cancellations"),"42501")
        reject(a,lambda:rpc(a,"promote_workout",bid,key,Json([plan[0]])),"22023")
        # Host edits while guest acceptance waits at the graph fence.
        cmd(a,s,0,"replace_slot",{"oldSlotId":"bench-1","slot":slot("machine-1","machine")})
        joinop=op()
        rejected=rpc(b,"join_dropin",s,l["revision"],joinop);b.rollback()
        assert execute(admin,f"select count(*) from {S}.members where session_id=%s",(s,))[0][0]==1
        joined=commit(b,"join_dropin",s,l["revision"],joinop)
        assert commit(b,"join_dropin",s,l["revision"],joinop)==joined
        assert commit(a,"promotion_status",key)["status"]=="joined"
        reject(b,lambda:rpc(b,"join_dropin",s,l["revision"],op()),"42501")
        sb=snapshot(b,s);sa=snapshot(a,s)
        assert sb["slots"][0]["slotId"]=="machine-1" and sb["planRevision"]==1 and sb["revision"]==2
        assert sb["viewer"]["workoutId"]!=sa["viewer"]["workoutId"]
        assert sb["viewer"]["role"]=="participant" and "loadMg" not in str(sb)
        assert commit(a,"participation_snapshot",s)["peerStatus"]=="active"
        reject(a,lambda:rpc(a,"cancel_promotion",key),"42501")
        cmd(a,s,2,"finish_self",{"workoutId":sa["viewer"]["workoutId"]})
        assert snapshot(b,s)["viewer"]["status"]=="active"
        assert commit(b,"participation_snapshot",s)["peerStatus"]=="finished"
        cmd(b,s,3,"finish_self",{"workoutId":sb["viewer"]["workoutId"]})
        cmd(a,s,4,"close",{})
        assert commit(b,"dropin_invites")==[]
        print("CONNECTED_DROPIN_CURRENT_PLAN_PASS",flush=True)
        # Host finish races pending acceptance; join denied after commit.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        execute(a,"select connected_fixture_api.command(%s,%s,%s,%s,%s)",(s,op(),0,"finish_self",Json({"workoutId":proof["remoteWorkoutId"]})))
        def waiting_join():
            try:commit(b,"join_dropin",s,l["revision"],op())
            except psycopg2.Error as e:b.rollback();return e.pgcode
            return "unexpected success"
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(waiting_join);wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid());a.commit()
            assert future.result(timeout=15)=="42501"
        assert commit(b,"dropin_invites")==[]
        assert commit(a,"participation_snapshot",s)["peerStatus"]=="ended"
        cmd(a,s,1,"close",{})
        assert commit(a,"participation_snapshot",s)["peerStatus"]=="ended"
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        execute(admin,f"update {P}.workout_lobbies set expires_at=now()-interval '1 minute' where lobby_id=%s",(s,))
        assert commit(a,"promotion_status",key)=={"ownerId":A,"operationId":key,"sessionId":s,"status":"expired"}
        assert commit(a,"participation_snapshot",s)["peerStatus"]=="expired"
        assert commit(b,"dropin_invites")==[]
        assert execute(admin,f"select status from {S}.sessions where session_id=%s",(s,))[0][0]=="active"
        reject(b,lambda:rpc(b,"join_dropin",s,l["revision"],op()),"42501")
        reject(a,lambda:rpc(a,"promote_workout",bid,key,Json(plan)),"42501")
        assert commit(a,"cancel_promotion",key)["terminal"]
        assert commit(a,"promotion_status",key)["status"]=="cancelled"
        assert commit(a,"cancel_promotion",key)["terminal"]
        reject(a,lambda:rpc(a,"promote_workout",bid,key,Json(plan)),"42501")
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        assert commit(b,"decline_dropin",s,l["revision"])
        assert commit(a,"promotion_status",key)["status"]=="declined"
        assert commit(a,"participation_snapshot",s)["peerStatus"]=="declined"
        assert commit(b,"dropin_invites")==[]
        assert commit(a,"cancel_promotion",key)["terminal"]
        print("CONNECTED_PROMOTION_STATUS_EXPIRY_PASS",flush=True)
        print("CONNECTED_DROPIN_FINISH_CANCEL_PASS",flush=True)
        # Graph revoke wins against waiting join; no resurrection on restore.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        rpc(a,"block_friend",bid)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(waiting_join);wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid());a.commit()
            assert future.result(timeout=15)=="42501"
        reject(a,lambda:snapshot(a,s),"42501")
        assert execute(admin,f"select count(*) from {S}.members where session_id=%s",(s,))[0][0]==1
        commit(a,"unblock_friend",bid)
        pb=commit(b,"mine")["profile"]
        commit(b,"update_profile",pb["revision"],pb["displayName"],True)
        execute(admin,f"update {P}.friendships set changed_at=now()-interval '2 minutes'")
        req=commit(a,"request_friend",bid);commit(b,"respond_friend",req["requestId"],req["revision"],"accept")
        reject(b,lambda:rpc(b,"join_dropin",s,l["revision"],op()),"42501")
        assert commit(a,"cancel_promotion",key)["terminal"]
        print("CONNECTED_DROPIN_REVOCATION_PASS",flush=True)
        # Host can leave a joined session without finishing the guest.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        joined=commit(b,"join_dropin",s,l["revision"],op())
        args=(s,proof["participantId"],proof["remoteWorkoutId"])
        reject(b,lambda:rpc(b,"leave_session",*args),"42501")
        reject(d,lambda:rpc(d,"leave_session",*args),"42501")
        reject(a,lambda:rpc(a,"leave_session",s,proof["participantId"],joined["remoteWorkoutId"]),"42501")
        before=snapshot(b,s)
        left=commit(a,"leave_session",*args)
        assert left=={"ownerId":A,"sessionId":s,"participantId":proof["participantId"],"remoteWorkoutId":proof["remoteWorkoutId"],"status":"removed"}
        assert commit(a,"leave_session",*args)==left
        reject(a,lambda:snapshot(a,s),"42501")
        remaining=snapshot(b,s)
        assert remaining["revision"]==before["revision"]+1 and remaining["status"]=="active"
        assert remaining["viewer"]["status"]=="active" and remaining["slots"]==before["slots"]
        projected=commit(b,"participation_snapshot",s)
        assert projected["peerStatus"]=="left" and len(projected["roster"])==1 and projected["revision"]==remaining["revision"]
        assert proof["participantId"] not in str(projected) and proof["remoteWorkoutId"] not in str(projected)
        reject(a,lambda:rpc(a,"participation_snapshot",s),"42501")
        reject(b,lambda:cmd(b,s,remaining["revision"],"change_targets",{"slotId":"bench-1","workingSets":3,"min":9,"max":12}),"42501")
        cmd(b,s,remaining["revision"],"finish_self",{"workoutId":joined["remoteWorkoutId"]})
        assert snapshot(b,s)["status"]=="closed"
        assert commit(a,"leave_session",*args)==left
        print("CONNECTED_DEPARTURE_HOST_FREEZE_PASS",flush=True)
        # Guest departure must not close an active host's workout.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        joined=commit(b,"join_dropin",s,l["revision"],op())
        args=(s,joined["participantId"],joined["remoteWorkoutId"])
        assert commit(b,"leave_session",*args)["status"]=="removed"
        reject(b,lambda:snapshot(b,s),"42501")
        remaining=snapshot(a,s)
        assert remaining["status"]=="active" and remaining["viewer"]["status"]=="active"
        cmd(a,s,remaining["revision"],"finish_self",{"workoutId":proof["remoteWorkoutId"]})
        cmd(a,s,remaining["revision"]+1,"close",{})
        print("CONNECTED_DEPARTURE_GUEST_INDEPENDENCE_PASS",flush=True)
        # A host whose finish committed before departure stays finished,
        # but relinquishes access and no longer needs to issue close.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        joined=commit(b,"join_dropin",s,l["revision"],op())
        current=snapshot(a,s)
        cmd(a,s,current["revision"],"finish_self",{"workoutId":proof["remoteWorkoutId"]})
        args=(s,proof["participantId"],proof["remoteWorkoutId"])
        left=commit(a,"leave_session",*args)
        assert left["status"]=="finished" and commit(a,"leave_session",*args)==left
        reject(a,lambda:snapshot(a,s),"42501")
        remaining=snapshot(b,s)
        assert remaining["status"]=="active" and remaining["viewer"]["status"]=="active"
        assert len(remaining["roster"])==1
        assert commit(b,"participation_snapshot",s)["peerStatus"]=="left"
        cmd(b,s,remaining["revision"],"finish_self",{"workoutId":joined["remoteWorkoutId"]})
        assert snapshot(b,s)["status"]=="closed"
        print("CONNECTED_DEPARTURE_FINISHED_HOST_PASS",flush=True)
        # Cancelling an unacknowledged join before it reaches the graph
        # fence cannot create membership later, even on exact retry.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite();joinop=op()
        reject(a,lambda:rpc(a,"cancel_join",s,joinop),"42501")
        reject(d,lambda:rpc(d,"cancel_join",s,joinop),"42501")
        reject(b,lambda:execute(b,f"select * from {P}.join_cancellations"),"42501")
        expected={"ownerId":B,"operationId":joinop,"sessionId":s,"terminal":True}
        assert commit(b,"cancel_join",s,joinop)==expected
        reject(b,lambda:rpc(b,"join_dropin",s,l["revision"],joinop),"42501")
        assert execute(admin,f"select count(*) from {S}.members where session_id=%s",(s,))[0][0]==1
        assert invite()["lobbyId"]==s
        # A different, deliberate acceptance may still succeed.
        later=op();joined=commit(b,"join_dropin",s,l["revision"],later)
        assert commit(b,"cancel_join",s,joinop)==expected
        assert snapshot(b,s)["viewer"]["status"]=="active"
        reject(b,lambda:rpc(b,"cancel_join",s,op()),"42501")
        before=snapshot(a,s)
        actual={"ownerId":B,"operationId":later,"sessionId":s,"terminal":True}
        assert commit(b,"cancel_join",s,later)==actual
        assert commit(b,"cancel_join",s,later)==actual
        reject(b,lambda:rpc(b,"join_dropin",s,l["revision"],later),"42501")
        reject(b,lambda:snapshot(b,s),"42501")
        after=snapshot(a,s)
        assert after["revision"]==before["revision"]+1 and after["slots"]==before["slots"]
        assert after["status"]=="active" and after["viewer"]["status"]=="active"
        cmd(a,s,after["revision"],"finish_self",{"workoutId":proof["remoteWorkoutId"]})
        cmd(a,s,after["revision"]+1,"close",{})
        print("CONNECTED_JOIN_CANCEL_EXACT_FENCE_PASS",flush=True)
        # Race: cancellation holds graph lock before a delayed acceptance.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite();joinop=op()
        delayed=client(B)
        rpc(b,"cancel_join",s,joinop)
        def delayed_acceptance():
            try:commit(delayed,"join_dropin",s,l["revision"],joinop)
            except psycopg2.Error as e:delayed.rollback();return e.pgcode
            return "unexpected success"
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(delayed_acceptance);wait_blocked(admin,b.get_backend_pid(),delayed.get_backend_pid());b.commit()
            assert future.result(timeout=15)=="42501"
        assert execute(admin,f"select count(*) from {S}.members where session_id=%s",(s,))[0][0]==1
        assert commit(a,"cancel_promotion",key)["terminal"]
        print("CONNECTED_JOIN_CANCEL_DELAYED_ACCEPTANCE_PASS",flush=True)
        # Forced removal is not voluntary departure; no removed member
        # identifier is exposed to the remaining authorized member.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        joined=commit(b,"join_dropin",s,l["revision"],op())
        current=snapshot(a,s)
        cmd(a,s,current["revision"],"remove_member",{"participantId":joined["participantId"]})
        p=commit(a,"participation_snapshot",s)
        assert p["peerStatus"]=="removed" and len(p["roster"])==1
        assert joined["participantId"] not in str(p)
        reject(b,lambda:rpc(b,"participation_snapshot",s),"42501")
        cmd(a,s,p["revision"],"finish_self",{"workoutId":proof["remoteWorkoutId"]})
        cmd(a,s,p["revision"]+1,"close",{})
        print("CONNECTED_PARTNER_STATUS_PROJECTION_PASS",flush=True)
        # Actual finish/leave overlap, both transaction orderings.
        # Finish winning preserves finished; leave winning fences finish.
        for finish_first in [True,False]:
            key=op();proof=promote(key);s=proof["sessionId"];l=invite()
            joined=commit(b,"join_dropin",s,l["revision"],op())
            own=client(A)
            current=snapshot(a,s);revision=current["revision"];finish_op=op()
            args=(s,proof["participantId"],proof["remoteWorkoutId"])
            def finish(c):
                return execute(c,"select connected_fixture_api.command(%s,%s,%s,%s,%s)",(s,finish_op,revision,"finish_self",Json({"workoutId":proof["remoteWorkoutId"]})))[0][0]
            def waiting():
                try:
                    result=rpc(own,"leave_session",*args) if finish_first else finish(own)
                    own.commit();return result
                except psycopg2.Error as e:own.rollback();return e.pgcode
            if finish_first:finish(a)
            else:rpc(a,"leave_session",*args)
            with ThreadPoolExecutor(max_workers=1) as pool:
                future=pool.submit(waiting);wait_blocked(admin,a.get_backend_pid(),own.get_backend_pid());a.commit()
                result=future.result(timeout=15)
            if finish_first:assert result["status"]=="finished"
            else:assert result=="42501"
            assert commit(a,"leave_session",*args)["status"]==("finished" if finish_first else "removed")
            p=commit(b,"participation_snapshot",s)
            assert p["peerStatus"]=="left" and p["status"]=="active"
            cmd(b,s,p["revision"],"finish_self",{"workoutId":joined["remoteWorkoutId"]})
            assert snapshot(b,s)["status"]=="closed"
        print("CONNECTED_FINISH_DEPARTURE_TRANSACTION_ORDER_PASS",flush=True)
        # An expired/declined invite or departed guest must not occupy
        # the recipient; the still-active original host remains occupied.
        pd=commit(d,"mine")["profile"]
        pd=commit(d,"update_profile",pd["revision"],pd["displayName"],True)
        request=commit(b,"request_friend",pd["publicId"])
        commit(d,"respond_friend",request["requestId"],request["revision"],"accept")
        for terminal in ["expired","declined","left","host-finished"]:
            key=op();proof=promote(key);s=proof["sessionId"];l=invite()
            alternate=lambda:commit(b,"promote_workout",pd["publicId"],op(),Json(plan))
            reject(b,alternate,"55000")
            if terminal=="expired":
                execute(admin,f"update {P}.workout_lobbies set expires_at=clock_timestamp()-interval '1 second' where lobby_id=%s",(s,))
            elif terminal=="declined":
                assert commit(b,"decline_dropin",s,l["revision"])
            elif terminal=="left":
                joined=commit(b,"join_dropin",s,l["revision"],op())
                reject(b,alternate,"55000")
                assert commit(b,"leave_session",s,joined["participantId"],joined["remoteWorkoutId"])["status"]=="removed"
            else:
                cmd(a,s,0,"finish_self",{"workoutId":proof["remoteWorkoutId"]})
            next_proof=alternate()
            assert next_proof["sessionId"]!=s
            assert snapshot(b,next_proof["sessionId"])["viewer"]["status"]=="active"
            assert snapshot(a,s)["status"]=="active"
            reject(a,lambda:rpc(a,"promote_workout",bid,op(),Json(plan)),"55000")
            reject(b,lambda:rpc(b,"join_dropin",s,l["revision"],op()),"42501")
            assert commit(b,"cancel_promotion",next_proof["operationId"])["terminal"]
            if terminal=="left":
                current=snapshot(a,s);cmd(a,s,current["revision"],"finish_self",{"workoutId":proof["remoteWorkoutId"]})
                cmd(a,s,current["revision"]+1,"close",{})
            else:
                assert commit(a,"cancel_promotion",key)["terminal"]
        print("CONNECTED_TERMINAL_INVITATION_OCCUPANCY_PASS",flush=True)
        # Revocation denies shared reads, but neither owner is trapped.
        key=op();proof=promote(key);s=proof["sessionId"];l=invite()
        joined=commit(b,"join_dropin",s,l["revision"],op())
        commit(a,"block_friend",bid)
        reject(b,lambda:snapshot(b,s),"42501")
        reject(a,lambda:snapshot(a,s),"42501")
        reject(b,lambda:rpc(b,"participation_snapshot",s),"42501")
        reject(a,lambda:rpc(a,"participation_snapshot",s),"42501")
        saved_join=execute(admin,f"select join_operation from {P}.workout_lobbies where lobby_id=%s",(s,))[0][0]
        assert commit(b,"cancel_join",s,str(saved_join))["terminal"]
        assert commit(b,"leave_session",s,joined["participantId"],joined["remoteWorkoutId"])["status"]=="removed"
        print("CONNECTED_JOIN_CANCEL_REVOKED_ACCESS_PASS",flush=True)
        assert commit(a,"leave_session",s,proof["participantId"],proof["remoteWorkoutId"])["status"]=="removed"
        assert execute(admin,f"select status from {S}.sessions where session_id=%s",(s,))[0][0]=="closed"
        print("CONNECTED_DEPARTURE_REVOKED_ACCESS_PASS",flush=True)
        print("CONNECTED_DROPIN_DB_PASS",flush=True)
    finally:
        for c in clients:c.close()
        admin.close()
if __name__=="__main__":main()
