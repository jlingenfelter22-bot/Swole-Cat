"""Stage the independently downloaded and hash-verified release candidate.
No new timestamp, no hosted connection, no deployment.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tomllib
from urllib.parse import urlsplit

root=Path(__file__).resolve().parent
release=root/"fixtures/connected-release"
manifest=json.loads((release/"manifest.json").read_text())
assert manifest["filename"]=="20261208210755_connected_identity_foundation.sql"
source=root/"fixtures/connected-profile-migration-candidate.sql"
candidate=release/manifest["filename"]
assert hashlib.sha256(source.read_bytes()).hexdigest()==manifest["source_sha256"]
assert hashlib.sha256(candidate.read_bytes()).hexdigest()==manifest["sha256"]
expected=source.read_bytes().replace(b"-- Phase 07 REVIEW CANDIDATE, disposable validation only. NOT a production migration.",b"-- Connected identity foundation: REVIEW CANDIDATE. Do not deploy before release gates.",1)
assert candidate.read_bytes()==expected,"tested source and pinned artifact differ"
stack=Path(sys.argv[1]).resolve()
assert os.environ.get("GITHUB_ACTIONS")=="true"
assert stack==Path(os.environ["LOCAL_STACK"]).resolve()
assert stack.parent==Path(os.environ["RUNNER_TEMP"]).resolve() and stack.name=="connected-local-stack"
assert not (stack/"supabase/.temp/project-ref").exists()
assert tomllib.loads((stack/"supabase/config.toml").read_text())["project_id"]=="connected-local-stack"
status=json.loads((stack/"stack-status.json").read_text())
db=urlsplit(status["DB_URL"])
assert db.hostname in ("127.0.0.1","localhost") and db.port==54322 and db.path=="/postgres"
output=stack/"migration-output"
output.mkdir()
shutil.copyfile(candidate,output/candidate.name)
shutil.copyfile(release/"manifest.json",output/"manifest.json")
print("CONNECTED_PINNED_MIGRATION_HASH_PASS",candidate.name,flush=True)
