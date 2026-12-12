"""Generate a review artifact from the verified fixture, using local CLI only.
Never link a project, push a migration, or run against hosted data.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tomllib
from urllib.parse import urlsplit

stack=Path(sys.argv[1]).resolve()
assert os.environ.get("GITHUB_ACTIONS")=="true"
assert stack.parent==Path(os.environ["RUNNER_TEMP"]).resolve() and stack.name=="connected-local-stack"
assert stack==Path(os.environ["LOCAL_STACK"]).resolve()
assert not (stack/"supabase/.temp/project-ref").exists(), "linked project forbidden"
config=tomllib.loads((stack/"supabase/config.toml").read_text())
assert config["project_id"]=="connected-local-stack"
status=json.loads((stack/"stack-status.json").read_text())
url=urlsplit(status["DB_URL"])
assert url.hostname in ("127.0.0.1","localhost") and url.port==54322 and url.path=="/postgres"
source=Path(__file__).resolve().parent/"fixtures/connected-profile-migration-candidate.sql"
sql=source.read_text()
assert sql.startswith("-- Phase 07 REVIEW CANDIDATE")
assert sql.count("insert into connected_identity_private.rollout_control(singleton,enabled) values(true,false);")==1
assert "create schema if not exists connected_identity_api;" in sql
assert not re.search(r"(?im)^\s*(drop|truncate|delete from|alter default privileges)\b",sql)
# Keep the exact tested SQL semantics; generate a versioned candidate using
# the pinned CLI, not a lossy schema diff that could drop explicit grants.
subprocess.run(["supabase","migration","new","--help"],cwd=stack,check=True)
subprocess.run(["supabase","migration","new","connected_identity_foundation"],cwd=stack,check=True)
files=list((stack/"supabase/migrations").glob("*_connected_identity_foundation.sql"))
assert len(files)==1 and re.fullmatch(r"\d{14}_connected_identity_foundation\.sql",files[0].name)
# Keep candidate out of the executable local migration directory until replay
# proof. No fixture seed accounts are present in this SQL.
output=stack/"migration-output"
output.mkdir(exist_ok=False)
name=files[0].name
files[0].unlink()
# Header only: retain all tested SQL, including transaction and notification.
sql=sql.replace("-- Phase 07 REVIEW CANDIDATE, disposable validation only. NOT a production migration.","-- Connected identity foundation: REVIEW CANDIDATE. Do not deploy before release gates.",1)
(output/name).write_text(sql)
(output/"manifest.json").write_text(json.dumps({"filename":name,"sha256":hashlib.sha256(sql.encode()).hexdigest(),"source_sha256":hashlib.sha256(source.read_bytes()).hexdigest(),"source_commit":subprocess.check_output(["git","rev-parse","HEAD"],cwd=source.parent,text=True).strip(),"status":"review candidate; upload only after real-provider proof passes"},indent=2)+"\n")
print("CONNECTED_MIGRATION_CANDIDATE_GENERATED",name)
