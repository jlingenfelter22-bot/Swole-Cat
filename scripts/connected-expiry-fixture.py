"""Test-driver only: expire one disposable drop-in invitation.
No application endpoint, no browser credentials, no live database support.
"""
from pathlib import Path
import importlib.util
import json
import sys
import uuid

path=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("lobby_fixture",path/"connected-lobby-postgres-proof.py")
f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)

def main():
    request=json.load(sys.stdin)
    assert set(request)=={"sessionId","ownerId"}
    sid,owner=[str(uuid.UUID(request[k])) for k in ("sessionId","ownerId")]
    admin=f.connection(True)
    try:
        assert f.execute(admin,"select current_database()")[0][0]=="connected_isolated_test"
        admin.autocommit=False
        with admin.cursor() as q:
            q.execute("select pg_catalog.pg_advisory_xact_lock(741003,1)")
            q.execute(f"""update {f.P}.workout_lobbies
              set expires_at=clock_timestamp()-interval '1 second'
              where lobby_id=%s and host_id=%s and mode='dropin' and status='started'
              and join_state='pending' and expires_at>clock_timestamp()
              returning lobby_id""",(sid,owner))
            assert str(q.fetchone()[0])==sid
        admin.commit()
    finally:
        admin.close()
if __name__=="__main__":main()
