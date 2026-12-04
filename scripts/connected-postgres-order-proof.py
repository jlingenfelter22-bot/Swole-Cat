"""Disposable PostgreSQL integration proof for Connected Phase 00.2.

Runs the repository's legacy migration against a fresh local test DB, not
Supabase. auth.uid() is a fixture shim, not an authentication implementation.
The candidate trigger is installed ONLY inside this disposable database.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import time
import uuid
import psycopg2
from psycopg2.extras import Json

DB = dict(host="127.0.0.1", port=5432, dbname="connected_isolated_test",
          user="postgres", password="connected-fixture-only", connect_timeout=5,
          options="-c statement_timeout=15000 -c lock_timeout=10000")
OWNER_A = "00000000-0000-4000-8000-000000000001"
OWNER_B = "00000000-0000-4000-8000-000000000002"
DEVICE_A = "00000000-0000-4000-8000-000000000011"
DEVICE_B = "00000000-0000-4000-8000-000000000012"
MIGRATION = Path(__file__).resolve().parents[1] / "supabase/migrations/20261005_phase_8_3_sync_foundation.sql"

def connection(autocommit=False, owner=None):
    c = psycopg2.connect(**DB)
    c.autocommit = autocommit
    if owner:
        with c.cursor() as q:
            q.execute("set role authenticated")
            q.execute("select set_config('request.jwt.claim.sub', %s, false)", (owner,))
        if not autocommit:
            c.commit()
    return c

def execute(c, sql, args=()):
    with c.cursor() as q:
        q.execute(sql, args)
        return q.fetchall() if q.description else q.rowcount

def insert(c, owner, device, name):
    return execute(c, """insert into public.sync_records
      (owner_id,record_type,record_id,payload_json,source_device_id,client_updated_at,last_mutation_id)
      values (%s,'routine',%s,%s,%s,now(),%s) returning server_change_seq""",
      (owner,name,Json({"name":name}),device,str(uuid.uuid4())))[0][0]

def pull(c, owner, cursor=0, limit=500):
    return execute(c, """select record_id,server_change_seq,record_version,deleted_at is not null
      from public.sync_records where owner_id=%s and server_change_seq>%s
      order by server_change_seq limit %s""", (owner,cursor,limit))

def update(c, owner, device, name, version, deleted=False):
    return execute(c, """update public.sync_records set payload_json=%s,
        source_device_id=%s,client_updated_at=now(),
        deleted_at=case when %s then now() else null end,last_mutation_id=%s
        where owner_id=%s and record_type='routine' and record_id=%s
          and record_version=%s returning record_version,server_change_seq""",
        (Json({"name":name,"updated":True}),device,deleted,str(uuid.uuid4()),owner,name,version))

def wait_blocked(admin, blocker, blocked):
    deadline=time.monotonic()+5
    while time.monotonic()<deadline:
        if execute(admin,"select %s = any(pg_blocking_pids(%s))",(blocker,blocked))[0][0]:
            return
        time.sleep(.05)
    raise AssertionError("expected second writer to block on first writer")

def expect_denied(c, action):
    try:
        action()
    except psycopg2.errors.InsufficientPrivilege:
        c.rollback()
    else:
        c.rollback()
        raise AssertionError("unauthorized operation was accepted")

def main():
    admin=connection(True)
    clients=[]
    def client(owner, auto=False):
        c=connection(auto,owner)
        clients.append(c)
        return c
    try:
        assert execute(admin,"select current_database()")[0][0]==DB["dbname"]
        assert execute(admin,"select to_regclass('public.sync_records')")[0][0] is None, "requires a fresh fixture DB"
        # These roles and auth shim exist only in the disposable service.
        execute(admin, """create role anon nologin;
          create role authenticated nologin;
          create role service_role nologin bypassrls;
          create schema auth;
          create table auth.users(id uuid primary key);
          create function auth.uid() returns uuid language sql stable as
            $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
          grant usage on schema auth to authenticated;
          grant execute on function auth.uid() to authenticated;""")
        execute(admin,"insert into auth.users(id) values (%s),(%s)",(OWNER_A,OWNER_B))
        sql=MIGRATION.read_text()
        execute(admin,sql)
        for owner,device in [(OWNER_A,DEVICE_A),(OWNER_B,DEVICE_B)]:
            c=client(owner)
            execute(c,"""insert into public.devices(id,owner_id,device_name,platform,app_version)
              values (%s,%s,'fixture','test','0.95.0')""",(device,owner))
            c.commit()
        a=client(OWNER_A)
        b=client(OWNER_A)
        reader=client(OWNER_A,True)
        other=client(OWNER_B)
        other_reader=client(OWNER_B,True)
        # Legacy: two real transactions, independent records, separate reader.
        low=insert(a,OWNER_A,DEVICE_A,"legacy-delayed")
        high=insert(b,OWNER_A,DEVICE_A,"legacy-first-commit")
        assert high>low
        b.commit()
        visible=pull(reader,OWNER_A)
        assert [r[0] for r in visible]==["legacy-first-commit"]
        cursor=visible[-1][1]
        a.commit()
        assert pull(reader,OWNER_A,cursor)==[]
        assert [r[0] for r in pull(reader,OWNER_A)]==["legacy-delayed","legacy-first-commit"]
        print("CONNECTED_PG_LEGACY_GAP_PASS",flush=True)
        # Candidate: retain old table shape and cursor query for legacy clients.
        # Lock the owner BEFORE the authoritative nextval; keep cache=1.
        # Do not confuse this experimental trigger with a migration/cutover.
        start=sql.index("create or replace function public.swolecat_sync_record_server_fields()")
        end=sql.index("$$;",start)+3
        trigger=sql[start:end]
        anchor="  new.server_change_seq := nextval('public.swolecat_sync_change_seq');"
        assert trigger.count(anchor)==1
        trigger=trigger.replace(anchor,
          "  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.owner_id::text, 908175));\n"+anchor)
        execute(admin,"alter sequence public.swolecat_sync_change_seq cache 1")
        execute(admin,trigger)
        first=insert(a,OWNER_A,DEVICE_A,"ordered-A")
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(insert,b,OWNER_A,DEVICE_A,"ordered-B")
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            assert not future.done()
            # Another owner's writes do not depend on this account lock.
            foreign=insert(other,OWNER_B,DEVICE_B,"independent-owner")
            other.commit()
            assert foreign>first
            assert pull(reader,OWNER_A,cursor)==[]
            assert [r[0] for r in pull(other_reader,OWNER_B)]==["independent-owner"]
            a.commit()
            second=future.result(timeout=10)
            assert second>first
            # B's allocated revision still invisible until B commits.
            assert [r[0] for r in pull(reader,OWNER_A,cursor)]==["ordered-A"]
            b.commit()
        # Cursor and bounded pagination cannot omit a committed same-owner write.
        page1=pull(reader,OWNER_A,cursor,1)
        page2=pull(reader,OWNER_A,page1[-1][1],1)
        assert [r[0] for r in page1+page2]==["ordered-A","ordered-B"]
        assert pull(reader,OWNER_A,page2[-1][1])==[]
        print("CONNECTED_PG_SERIALIZED_ORDER_PASS",flush=True)
        # Rollback releases the lock; sequence gaps are fine, invisible rows are not.
        rolled=insert(a,OWNER_A,DEVICE_A,"rolled-back")
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(insert,b,OWNER_A,DEVICE_A,"after-rollback")
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            a.rollback()
            after=future.result(timeout=10)
            b.commit()
        assert after>rolled
        assert [r[0] for r in pull(reader,OWNER_A,second)]==["after-rollback"]
        assert not any(r[0]=="rolled-back" for r in pull(reader,OWNER_A))
        # Legacy direct UPDATE path, optimistic version, and tombstone.
        changed=update(a,OWNER_A,DEVICE_A,"ordered-A",1)
        assert len(changed)==1 and changed[0][0]==2
        a.commit()
        assert update(b,OWNER_A,DEVICE_A,"ordered-A",1)==[]
        b.rollback()
        tomb=update(b,OWNER_A,DEVICE_A,"ordered-A",2,True)
        assert len(tomb)==1 and tomb[0][0]==3
        b.commit()
        rows=pull(reader,OWNER_A,after)
        assert rows==[("ordered-A",tomb[0][1],3,True)]
        print("CONNECTED_PG_ROLLBACK_VERSION_TOMBSTONE_PASS",flush=True)
        # Existing migration's policy shape, not real Supabase auth validation.
        assert pull(other_reader,OWNER_A)==[]
        assert pull(reader,OWNER_B)==[]
        expect_denied(other,lambda:insert(other,OWNER_A,DEVICE_A,"spoofed-owner"))
        expect_denied(other,lambda:insert(other,OWNER_B,DEVICE_A,"foreign-device"))
        assert update(other,OWNER_A,DEVICE_B,"ordered-A",3)==[]
        other.rollback()
        assert pull(reader,OWNER_A,after)==rows
        print("CONNECTED_PG_OWNER_ISOLATION_PASS",flush=True)
        # Competing edits to the same record: PostgreSQL rechecks the version
        # predicate after the first writer commits. No implicit overwrite.
        edit=update(a,OWNER_A,DEVICE_A,"ordered-B",1)
        assert len(edit)==1 and edit[0][0]==2
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(update,b,OWNER_A,DEVICE_A,"ordered-B",1)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            a.commit()
            assert future.result(timeout=10)==[]
            b.rollback()
        assert [r[2] for r in pull(reader,OWNER_A) if r[0]=="ordered-B"]==[2]
        print("CONNECTED_PG_CONCURRENT_VERSION_PASS",flush=True)

        # Lost acknowledgement: the legacy last_mutation_id identifies the
        # latest accepted mutation only. A subsequent valid edit replaces it.
        mutation=str(uuid.uuid4())
        receipt_sql="""update public.sync_records set payload_json=%s,
            client_updated_at=now(),last_mutation_id=%s
            where owner_id=%s and record_type='routine' and record_id=%s
              and record_version=%s returning record_version,server_change_seq"""
        args=(Json({"name":"ordered-B","edit":"lost-ack"}),mutation,OWNER_A,"ordered-B",2)
        receipt=execute(a,receipt_sql,args)
        assert len(receipt)==1 and receipt[0][0]==3
        a.commit()
        assert execute(b,receipt_sql,args)==[]
        b.rollback()
        lookup="select record_version from public.sync_records where owner_id=%s and last_mutation_id=%s"
        assert execute(reader,lookup,(OWNER_A,mutation))==[(3,)]
        assert update(b,OWNER_A,DEVICE_A,"ordered-B",3)[0][0]==4
        b.commit()
        assert execute(reader,lookup,(OWNER_A,mutation))==[]
        print("CONNECTED_PG_LEGACY_RECEIPT_LIMIT_PASS",flush=True)

        # Demonstrate the limitation of acquiring an owner lock from a row
        # trigger: A owns the advisory lock, B owns a different row lock.
        # B waits for A's advisory lock; A then requests B's row.
        # One transaction must be aborted, and its partial changes roll back.
        first_edit=update(a,OWNER_A,DEVICE_A,"ordered-B",4)
        assert first_edit[0][0]==5
        def transaction_attempt(c, name, version):
            try:
                result=update(c,OWNER_A,DEVICE_A,name,version)
                assert len(result)==1
                c.commit()
                return "committed"
            except psycopg2.errors.DeadlockDetected:
                c.rollback()
                return "deadlock"
            except Exception:
                c.rollback()
                raise
        with ThreadPoolExecutor(max_workers=2) as pool:
            attempt_b=pool.submit(transaction_attempt,b,"after-rollback",1)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            attempt_a=pool.submit(transaction_attempt,a,"after-rollback",1)
            result_a=attempt_a.result(timeout=15)
            result_b=attempt_b.result(timeout=15)
        assert sorted([result_a,result_b])==["committed","deadlock"]
        versions={r[0]:r[2] for r in pull(reader,OWNER_A)}
        assert versions["after-rollback"]==2
        assert versions["ordered-B"]==(5 if result_a=="committed" else 4)
        # Recovery uses fresh versions; it does not silently replay stale values.
        if result_a=="deadlock":
            assert update(a,OWNER_A,DEVICE_A,"ordered-B",4)[0][0]==5
            a.commit()
        assert {r[0]:r[2] for r in pull(reader,OWNER_A)}["ordered-B"]==5
        print("CONNECTED_PG_TRIGGER_DEADLOCK_LIMIT_PASS",flush=True)

        # Lock-first transaction contract: both writers obtain the same owner
        # lock BEFORE touching any rows. The losing writer sees fresh versions.
        # This is a fixture for the future command/RPC boundary, not a client API.
        lock_sql="select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(%s::text,908175))"
        execute(a,lock_sql,(OWNER_A,))
        assert update(a,OWNER_A,DEVICE_A,"ordered-B",5)[0][0]==6
        def lock_first_writer():
            try:
                execute(b,lock_sql,(OWNER_A,))
                assert update(b,OWNER_A,DEVICE_A,"ordered-B",5)==[]
                assert update(b,OWNER_A,DEVICE_A,"ordered-B",6)[0][0]==7
                assert update(b,OWNER_A,DEVICE_A,"after-rollback",3)[0][0]==4
                b.commit()
                return True
            except Exception:
                b.rollback()
                raise
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(lock_first_writer)
            wait_blocked(admin,a.get_backend_pid(),b.get_backend_pid())
            assert update(a,OWNER_A,DEVICE_A,"after-rollback",2)[0][0]==3
            a.commit()
            assert future.result(timeout=15)
        versions={r[0]:r[2] for r in pull(reader,OWNER_A)}
        assert versions["ordered-B"]==7 and versions["after-rollback"]==4
        print("CONNECTED_PG_LOCK_FIRST_PASS",flush=True)

        # A new ordering trigger does NOT recover earlier skipped records.
        # A read-only repeatable-read snapshot can capture all current records
        # including a previously skipped record and a tombstone at one boundary.
        snapshot=client(OWNER_A)
        snapshot.set_session(isolation_level="REPEATABLE READ",readonly=True)
        captured=pull(snapshot,OWNER_A)
        boundary=max(r[1] for r in captured)
        assert any(r[0]=="legacy-delayed" for r in captured)
        assert any(r[0]=="ordered-A" and r[3] for r in captured)
        late=insert(other,OWNER_B,DEVICE_B,"snapshot-independent")
        other.commit()
        new_seq=insert(a,OWNER_A,DEVICE_A,"after-snapshot")
        a.commit()
        assert new_seq>boundary
        assert pull(snapshot,OWNER_A)==captured
        snapshot.commit()
        assert [r[0] for r in pull(reader,OWNER_A,boundary)]==["after-snapshot"]
        print("CONNECTED_PG_SNAPSHOT_BOUNDARY_PASS",flush=True)
        print("CONNECTED_PG_PROOF_PASS",flush=True)
    finally:
        for c in clients:
            c.close()
        admin.close()

if __name__=="__main__":
    main()
