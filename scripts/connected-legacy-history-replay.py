"""Stage proposed historical migration names in a disposable local CLI stack.
No production migration repair, source renames, or hosted access.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tomllib
from urllib.parse import urlsplit
import hashlib
import psycopg2

root=Path(__file__).resolve().parent.parent
status_path=Path(sys.argv[1]).resolve()
stack=status_path.parent
assert status_path.name=="stack-status.json"
assert os.environ.get("GITHUB_ACTIONS")=="true"
assert stack.parent==Path(os.environ["RUNNER_TEMP"]).resolve()
assert stack.name=="connected-local-stack"
assert stack==Path(os.environ["LOCAL_STACK"]).resolve()
assert not (stack/"supabase/.temp/project-ref").exists()
assert tomllib.loads((stack/"supabase/config.toml").read_text())["project_id"]=="connected-local-stack"
status=json.loads((stack/"stack-status.json").read_text())
db=status["DB_URL"]
u=urlsplit(db)
assert u.hostname in ("127.0.0.1","localhost") and u.port==54322 and u.path=="/postgres"
mapping=json.loads((root/"scripts/fixtures/connected-legacy-reconciliation-map.json").read_text())
directory=stack/"supabase/migrations"
directory.mkdir(exist_ok=True)
# This proof uses a fresh stack with no bootstrap schema or local ledger entries.
assert not list(directory.glob("*.sql")), "empty historical replay directory required"
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute("select to_regclass('public.backup_metadata'),to_regclass('public.devices'),to_regclass('public.sync_records'),to_regclass('public.plan_shares')")
        assert q.fetchone()==(None,None,None,None), "fresh legacy schema required"
for entry in mapping:
    original=(root/"supabase/migrations"/entry["source"]).read_bytes()
    content=original
    if entry["overlay"]:
        content+=(root/"scripts/fixtures"/("connected-legacy-"+entry["overlay"]+"-overlay.sql")).read_bytes()
    target=directory/entry["target"]
    assert not target.exists()
    target.write_bytes(content)
    print("Staged",target.name,hashlib.sha256(content).hexdigest())
subprocess.run(["supabase","migration","up","--help"],cwd=stack,check=True)
subprocess.run(["supabase","migration","up","--local"],cwd=stack,check=True)
subprocess.run(["supabase","migration","list","--local"],cwd=stack,check=True)
subprocess.run(["supabase","migration","up","--local"],cwd=stack,check=True)
# Read only the same metadata as the hosted baseline.
with psycopg2.connect(db) as conn:
    with conn.cursor() as q:
        q.execute((root/"scripts/connected-hosted-preflight.sql").read_text().replace("commit;",""))
        observed=q.fetchone()[0]
expected=json.loads((root/"scripts/fixtures/connected-hosted-preflight-baseline.json").read_text())
versions=[e["target"].split("_",1)[0] for e in mapping]
assert [x["version"] for x in observed["migration_ledger"]]==versions,"canonical proposed ledger versions"
# Original ledger hash equality cannot be required for newly reconstructed
# historical entries; record all differences, no silent normalization.
fields=sorted(set(expected)|set(observed))
review_only={"migration_ledger","server_major"}
differences=[f for f in fields if expected.get(f)!=observed.get(f)]
unresolved=[f for f in differences if f not in review_only]
report=stack/"legacy-reconciliation-report"
report.mkdir()
(report/"observed.json").write_text(json.dumps(observed,indent=2))
(report/"differences.json").write_text(json.dumps({f:{"expected":expected.get(f),"observed":observed.get(f)} for f in differences},indent=2))
print("CONNECTED_LEGACY_HISTORY_REPLAY_COMPLETE")
print("Metadata differences:",", ".join(differences) or "none")
assert not unresolved,"Unresolved catalog drift: "+", ".join(unresolved)
assert observed["server_major"]==expected["server_major"],"Postgres major version parity"
print("CONNECTED_LEGACY_CANONICAL_METADATA_PASS")
