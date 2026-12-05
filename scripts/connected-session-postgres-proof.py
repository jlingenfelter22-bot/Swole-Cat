"""Phase 00.4b isolated session DB proof. Never run against production.

The prior connected-postgres-order-proof creates authenticated/anon roles and
auth.uid() fixture shim. This test uses SET ROLE and synthetic claims as a
trusted test harness, not real Supabase JWT validation.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import importlib.util
import psycopg2
from psycopg2.extras import Json

path=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("ordering_fixture",path/"connected-postgres-order-proof.py")
fixture=importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
connection,execute,wait_blocked=fixture.connection,fixture.execute,fixture.wait_blocked
A,B=fixture.OWNER_A,fixture.OWNER_B
C="00000000-0000-4000-8000-000000000003"
D="00000000-0000-4000-8000-000000000004"
E="00000000-0000-4000-8000-000000000005"
P="connected_fixture_private"
API="connected_fixture_api"

def slot(key,exercise):
    return dict(format="swole-cat-connected-measurement",version=1,slotId=key,
                exerciseId=exercise,loadType="external",measurement="reps",workingSets=3,min=8,max=12)

def replace(old,new,exercise):
    return {"oldSlotId":old,"slot":slot(new,exercise)}

def cmd(c,s,op,rev,kind,payload):
    return execute(c,f"select {API}.command(%s,%s,%s,%s,%s)",(s,op,rev,kind,Json(payload)))[0][0]

def snapshot(c,s):
    return execute(c,f"select {API}.snapshot(%s)",(s,))[0][0]

def reject(c,fn,code):
    try:
        fn()
    except psycopg2.Error as e:
        assert e.pgcode==code,(e.pgcode,str(e))
        c.rollback()
    else:
        c.rollback()
        raise AssertionError("expected rejection "+code)

def committed(c,s,op,rev,kind,payload):
    result=cmd(c,s,op,rev,kind,payload)
    c.commit()
    return result

def main():
    admin=connection(True)
    clients=[]
    def client(owner,auto=False):
        c=connection(auto,owner)
        clients.append(c)
        return c
    try:
        assert execute(admin,"select current_database()")[0][0]=="connected_isolated_test"
        assert execute(admin,"select to_regnamespace(%s)",(P,))[0][0] is None
        # Execute literal fixture DDL without parameter interpolation (%rowtype).
        with admin.cursor() as q:
            q.execute((path/"fixtures/connected-session-postgres.sql").read_text())
        for owner in [A,B,C,D,E]:
            execute(admin,f"insert into {P}.accounts values(%s,true)",(owner,))
        for x,y in [(A,B),(D,E)]:
            execute(admin,f"insert into {P}.relationships values(%s,%s,true,false)",(x,y))
        for ex in ["bench","row","dumbbell","machine","curl"]:
            execute(admin,f"insert into {P}.catalog values(%s,'external','reps')",(ex,))
        def seed(s,host,partner):
            execute(admin,f"insert into {P}.sessions(session_id,host_id,status,slots) values(%s,%s,'active',%s)",(s,host,Json([slot("bench-1","bench"),slot("row-1","row")])))
            for owner,participant,workout,role in [(host,"host","workout-host","host"),(partner,"partner","workout-partner","participant")]:
                execute(admin,f"insert into {P}.members(session_id,owner_id,participant_id,workout_id,role,status) values(%s,%s,%s,%s,%s,'active')",(s,owner,participant,workout,role))
        seed("push",A,B);seed("other",D,E);seed("removal",A,B);seed("block",A,B)
        a,b,c,d=client(A),client(B),client(C),client(D)
        reader=client(A,True);partner_reader=client(B,True)
        anon=connection();clients.append(anon)
        execute(anon,"set role anon");anon.commit()
        for q in [
          f"select * from {P}.sessions",
          f"update {P}.members set role='host'",
          f"insert into {P}.events values('push',99,'{B}','fake')",
          f"delete from {P}.receipts",
          f"select {P}.can_read('push','{A}')"
        ]:
            reject(b,lambda q=q:execute(b,q),"42501")
        reject(anon,lambda:snapshot(anon,"push"),"42501")
        reject(c,lambda:snapshot(c,"push"),"42501")
        reject(c,lambda:snapshot(c,"not-found"),"42501")
        reject(c,lambda:cmd(c,"push","guess",0,"replace_slot",replace("bench-1","db-1","dumbbell")),"42501")
        reject(b,lambda:cmd(b,"push","no-editor",0,"replace_slot",replace("bench-1","db-1","dumbbell")),"42501")
        assert snapshot(reader,"push")["revision"]==0
        assert snapshot(partner_reader,"push")["viewer"]["role"]=="participant"
        print("CONNECTED_DB_DIRECT_DENIAL_PASS",flush=True)

        grant=committed(a,"push","grant",0,"grant_editor",{"participantId":"partner"})
        assert grant["acceptedRevision"]==1
        reject(b,lambda:cmd(b,"push","escalate",1,"grant_editor",{"participantId":"host"}),"42501")
        payload=replace("bench-1","db-1","dumbbell")
        before=snapshot(reader,"push")
        first=cmd(a,"push","replace-A",1,"replace_slot",payload)
        assert first["acceptedRevision"]==2
        # Other session can commit while first transaction is open.
        other=committed(d,"other","other-replace",0,"replace_slot",replace("bench-1","other-1","machine"))
        assert other["acceptedRevision"]==1
        def losing_writer():
            try:
                cmd(b,"push","replace-B",1,"replace_slot",replace("bench-1","machine-1","machine"))
            except psycopg2.Error as e:
                b.rollback()
                return e.pgcode
            b.commit()
            return "unexpected success"
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(losing_writer)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            a.commit()
            assert future.result(timeout=15)=="40001"
        after=snapshot(partner_reader,"push")
        assert after["revision"]==2 and after["planRevision"]==1
        assert after["slots"][0]["slotId"]=="db-1"
        assert after["retired"][0]["slot"]==before["slots"][0]
        assert execute(admin,f"select count(*) from {P}.events where session_id='push'")[0][0]==2
        print("CONNECTED_DB_CONCURRENT_EDIT_PASS",flush=True)

        # Same command on two connections while first holds lock: one effect.
        same_actor=client(A)
        duplicate_payload=replace("db-1","curl-1","curl")
        once=cmd(a,"push","duplicate",2,"replace_slot",duplicate_payload)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(committed,same_actor,"push","duplicate",2,"replace_slot",duplicate_payload)
            wait_blocked(admin,a.get_backend_pid(),same_actor.get_backend_pid())
            a.commit()
            assert future.result(timeout=15)==once
        assert committed(a,"push","replace-A",1,"replace_slot",payload)==first
        reject(a,lambda:cmd(a,"push","replace-A",1,"replace_slot",replace("bench-1","another","machine")),"22023")
        assert execute(admin,f"select count(*) from {P}.receipts where session_id='push'")[0][0]==3
        assert snapshot(reader,"push")["revision"]==3
        # A different actor's same ID is not the host's receipt.
        reject(b,lambda:cmd(b,"push","duplicate",2,"replace_slot",duplicate_payload),"40001")
        print("CONNECTED_DB_RECEIPT_REPLAY_PASS",flush=True)

        # A command result before transaction commit is NOT durable.
        trial=replace("curl-1","rolled-slot","machine")
        draft=cmd(a,"push","rollback-op",3,"replace_slot",trial)
        assert draft["acceptedRevision"]==4
        a.rollback()
        assert snapshot(reader,"push")["revision"]==3
        assert execute(admin,f"select count(*) from {P}.receipts where operation_id='rollback-op'")[0][0]==0
        assert execute(admin,f"select count(*) from {P}.events where session_id='push' and revision=4")[0][0]==0
        assert committed(a,"push","rollback-op",3,"replace_slot",trial)==draft
        # Force receipt insertion error after session and event writes; entire
        # SQL statement must roll back (fixture trigger installed by admin).
        execute(admin,f"""create function {P}.test_fail_receipt() returns trigger language plpgsql as $$
          begin if new.operation_id='forced-failure' then raise exception 'injected failure' using errcode='P0001'; end if; return new; end $$;
          create trigger test_fail_receipt before insert on {P}.receipts for each row execute function {P}.test_fail_receipt()""")
        reject(a,lambda:cmd(a,"push","forced-failure",4,"replace_slot",replace("rolled-slot","bad","bench")),"P0001")
        assert snapshot(reader,"push")["revision"]==4
        assert execute(admin,f"select count(*) from {P}.events where session_id='push' and revision=5")[0][0]==0
        execute(admin,f"drop trigger test_fail_receipt on {P}.receipts; drop function {P}.test_fail_receipt()")
        print("CONNECTED_DB_ATOMIC_ROLLBACK_PASS",flush=True)

        # Revocation gets lock first; editor submits revision it expects to
        # exist after revoke. Authorization must be reread after lock release.
        cmd(a,"push","revoke",4,"revoke_editor",{"participantId":"partner"})
        def revoked_writer():
            try:
                cmd(b,"push","revoked-edit",5,"replace_slot",replace("rolled-slot","forbidden","bench"))
            except psycopg2.Error as e:
                b.rollback();return e.pgcode
            b.commit();return "unexpected success"
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(revoked_writer)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            a.commit()
            assert future.result(timeout=15)=="42501"
        assert snapshot(partner_reader,"push")["viewer"]["role"]=="participant"
        bad=replace("rolled-slot","bad-load","bench");bad["slot"]["loadMg"]=123
        reject(a,lambda:cmd(a,"push","invalid",5,"replace_slot",bad),"22023")
        reject(a,lambda:cmd(a,"push","retired-reuse",5,"replace_slot",replace("rolled-slot","bench-1","bench")),"22023")
        reject(a,lambda:cmd(a,"push","unknown",5,"replace_slot",replace("rolled-slot","bad","unknown")),"22023")
        # Grant editor again, then host completes; active editor cannot change plan.
        committed(a,"push","grant2",5,"grant_editor",{"participantId":"partner"})
        reject(b,lambda:cmd(b,"push","foreign-finish",6,"finish_self",{"workoutId":"workout-host"}),"42501")
        committed(a,"push","finish-host",6,"finish_self",{"workoutId":"workout-host"})
        assert snapshot(partner_reader,"push")["viewer"]["status"]=="active"
        reject(b,lambda:cmd(b,"push","after-host",7,"replace_slot",replace("rolled-slot","forbidden","bench")),"42501")
        reject(a,lambda:cmd(a,"push","early-close",7,"close",{}),"42501")
        committed(b,"push","finish-partner",7,"finish_self",{"workoutId":"workout-partner"})
        committed(a,"push","close",8,"close",{})
        assert snapshot(partner_reader,"push")["status"]=="closed"
        print("CONNECTED_DB_ROLE_LIFECYCLE_PASS",flush=True)

        # Separate structure fixture. Stable slot identity through reorder
        # and target changes, with complete actor-free structural history.
        seed("structure",A,B)
        def structure(c):
            return execute(c,f"select {API}.structure_snapshot(%s)",("structure",))[0][0]
        order={"slotIds":["row-1","bench-1"]}
        targets={"slotId":"row-1","workingSets":2,"min":6,"max":10}
        reject(b,lambda:cmd(b,"structure","denied",0,"reorder_slots",order),"42501")
        reject(c,lambda:structure(c),"42501")
        reject(b,lambda:execute(b,f"select * from {P}.plan_events"),"42501")
        for bad in [{"slotIds":["row-1","row-1"]},{"slotIds":["row-1"]},{"slotIds":["row-1","unknown"]},{"slotIds":["row-1",123]},{"slotIds":["bench-1","row-1"]}]:
            reject(a,lambda bad=bad:cmd(a,"structure","invalid-order",0,"reorder_slots",bad),"22023")
        reorder=committed(a,"structure","order",0,"reorder_slots",order)
        assert committed(a,"structure","order",0,"reorder_slots",order)==reorder
        assert structure(reader)["snapshot"]["slots"]==[slot("row-1","row"),slot("bench-1","bench")]
        reject(a,lambda:cmd(a,"structure","stale",0,"change_targets",targets),"40001")
        for bad in [{**targets,"workingSets":0},{**targets,"min":11},{**targets,"max":"10"},{**targets,"slotId":"unknown"},{**targets,"weight":123}]:
            reject(a,lambda bad=bad:cmd(a,"structure","invalid-target",1,"change_targets",bad),"22023")
        committed(a,"structure","grant",1,"grant_editor",{"participantId":"partner"})
        target_receipt=committed(b,"structure","targets",2,"change_targets",targets)
        assert committed(b,"structure","targets",2,"change_targets",targets)==target_receipt
        committed(a,"structure","revoke",3,"revoke_editor",{"participantId":"partner"})
        reject(b,lambda:cmd(b,"structure","targets",2,"change_targets",targets),"42501")
        # Replacing a target-adjusted slot records its actual last prescription.
        committed(a,"structure","replace",4,"replace_slot",replace("row-1","row-2","machine"))
        result=structure(partner_reader)
        assert result["version"]==2
        assert result["snapshot"]["revision"]==5 and result["snapshot"]["planRevision"]==3
        history=result["planEvents"]
        assert [e["type"] for e in history]==["reorder_slots","change_targets","replace_slot"]
        assert [e["revision"] for e in history]==[1,3,5]
        assert [e["planRevision"] for e in history]==[1,2,3]
        assert history[0]["before"]==["bench-1","row-1"]
        assert history[1]["before"]==slot("row-1","row")
        assert history[2]["before"]=={**slot("row-1","row"),"workingSets":2,"min":6,"max":10}
        assert all(set(e)=={"type","revision","planRevision","payload","before"} for e in history)
        assert result["snapshot"]["retired"][0]["slot"]==history[2]["before"]
        cmd(a,"structure","rollback",5,"reorder_slots",{"slotIds":["bench-1","row-2"]})
        a.rollback()
        assert structure(reader)==result | {"snapshot":snapshot(reader,"structure")}
        print("CONNECTED_DB_STRUCTURE_HISTORY_PASS",flush=True)

        # Removal invalidates snapshots and access to old accepted receipts.
        committed(a,"removal","r-grant",0,"grant_editor",{"participantId":"partner"})
        rpayload=replace("bench-1","new","machine")
        committed(b,"removal","r-edit",1,"replace_slot",rpayload)
        committed(a,"removal","r-remove",2,"remove_member",{"participantId":"partner"})
        assert snapshot(reader,"removal")["topicGeneration"]==2
        reject(b,lambda:snapshot(b,"removal"),"42501")
        reject(b,lambda:cmd(b,"removal","r-edit",1,"replace_slot",rpayload),"42501")
        assert execute(admin,f"select count(*) from {P}.receipts where session_id='removal'")[0][0]==3
        print("CONNECTED_DB_REMOVAL_PASS",flush=True)

        # Coarse graph lock fence: a block is committed before a waiting
        # command reads eligibility. Admin fixture simulates graph writer.
        committed(a,"block","b-grant",0,"grant_editor",{"participantId":"partner"})
        graph=connection();clients.append(graph)
        execute(graph,"select pg_catalog.pg_advisory_xact_lock(741003,1)")
        execute(graph,f"update {P}.relationships set blocked=true where owner_a=%s and owner_b=%s",(A,B))
        def blocked_writer():
            try:
                cmd(b,"block","b-edit",1,"replace_slot",replace("bench-1","blocked","machine"))
            except psycopg2.Error as e:
                b.rollback();return e.pgcode
            b.commit();return "unexpected success"
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(blocked_writer)
            wait_blocked(admin,graph.get_backend_pid(),b.get_backend_pid())
            graph.commit()
            assert future.result(timeout=15)=="42501"
        reject(b,lambda:snapshot(b,"block"),"42501")
        assert execute(admin,f"select revision from {P}.sessions where session_id='block'")[0][0]==1
        # Private fixture role owns the functions, not postgres/BYPASSRLS.
        assert execute(admin,"select rolsuper,rolbypassrls,rolcanlogin from pg_roles where rolname='connected_fixture_owner'")==[(False,False,False)]
        assert execute(admin,f"select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=%s and c.relkind='r' and not c.relrowsecurity",(P,))[0][0]==0
        print("CONNECTED_DB_GRAPH_FENCE_PASS",flush=True)
        print("CONNECTED_DB_SESSION_PROOF_PASS",flush=True)
    finally:
        for c in clients:c.close()
        admin.close()

if __name__=="__main__":
    main()
