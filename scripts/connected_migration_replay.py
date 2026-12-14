"""Replay the generated Connected candidate through the CLI, local CI only."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tomllib
from urllib.parse import urlsplit

def replay(candidate, stack, db):
    stack=stack.resolve()
    assert os.environ.get("GITHUB_ACTIONS")=="true"
    assert stack==Path(os.environ["LOCAL_STACK"]).resolve()
    assert stack.parent==Path(os.environ["RUNNER_TEMP"]).resolve() and stack.name=="connected-local-stack"
    assert candidate.resolve().parent==stack/"migration-output"
    assert not (stack/"supabase/.temp/project-ref").exists()
    cfg=tomllib.loads((stack/"supabase/config.toml").read_text())
    assert cfg["project_id"]=="connected-local-stack"
    local=urlsplit(db)
    assert local.hostname in ("127.0.0.1","localhost") and local.port==54322 and local.path=="/postgres"
    manifest=json.loads((candidate.parent/"manifest.json").read_text())
    assert manifest["filename"]==candidate.name
    assert hashlib.sha256(candidate.read_bytes()).hexdigest()==manifest["sha256"]
    assert re.fullmatch(r"[0-9]{14}_connected_identity_foundation[.]sql",candidate.name)
    migrations=stack/"supabase/migrations"
    existing=list(migrations.glob("*.sql"))
    assert len(existing)==1 and existing[0].name.endswith("_connected_local_api_bootstrap.sql")
    assert existing[0].name.split("_",1)[0]<candidate.name.split("_",1)[0]
    destination=migrations/candidate.name
    assert not destination.exists()
    shutil.copyfile(candidate,destination)
    # Help and replay are explicitly local. Never repair or push a hosted ledger.
    subprocess.run(["supabase","migration","up","--help"],cwd=stack,check=True)
    subprocess.run(["supabase","migration","up","--local"],cwd=stack,check=True)
    subprocess.run(["supabase","migration","list","--help"],cwd=stack,check=True)
    subprocess.run(["supabase","migration","list","--local"],cwd=stack,check=True)
    # A second up must be a no-op, not a duplicate DDL attempt.
    subprocess.run(["supabase","migration","up","--local"],cwd=stack,check=True)
    assert hashlib.sha256(destination.read_bytes()).hexdigest()==manifest["sha256"]
    print("CONNECTED_CLI_MIGRATION_REPLAY_PASS",flush=True)
