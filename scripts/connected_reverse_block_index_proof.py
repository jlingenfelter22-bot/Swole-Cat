"""Generate and prove an additive reverse-block index, local CI only."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tomllib
from urllib.parse import urlsplit
import psycopg2
from connected_local_advisors import capture

def prove_index(db, stack, actors, ok, denied, legacy_snapshot):
    stack = Path(stack).resolve()
    target = urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or stack != (Path(os.environ["RUNNER_TEMP"]) / "connected-local-stack").resolve()
            or stack != Path(os.environ["LOCAL_STACK"]).resolve()
            or target.scheme not in ("postgres", "postgresql")
            or target.hostname != "127.0.0.1" or target.port != 54322
            or target.path != "/postgres" or target.query or target.fragment
            or (stack / "supabase/.temp/project-ref").exists()
            or tomllib.loads((stack / "supabase/config.toml").read_text())["project_id"] != "connected-local-stack"):
        raise RuntimeError("exact disposable CI target required")
    def require(okay, label):
        if not okay:
            raise AssertionError(label)
    root = Path(__file__).resolve().parent
    fixture = root / "fixtures/connected-reverse-block-index-candidate.sql"
    pinned = root / "fixtures/connected-release"
    manifest = json.loads((pinned / "manifest.json").read_text())
    migrations = stack / "supabase/migrations"
    foundation = migrations / manifest["filename"]
    require(hashlib.sha256(foundation.read_bytes()).hexdigest() == manifest["sha256"], "pinned foundation unchanged")
    before = legacy_snapshot()
    require(len(actors) == 2 and actors[0][0] != actors[1][0], "two distinct synthetic accounts")
    (a, ta), (b, tb) = actors
    # The transport proof leaves A opted out, B discoverable. Re-enable A
    # with its original real local token after the issuer has been restored.
    pa = ok("mine", ta)["profile"]
    pb = ok("mine", tb)["profile"]
    require(pa["handle"] == "wire_alpha" and pb["handle"] == "wire_bravo", "expected synthetic transport profiles")
    require(not pa["optedIn"] and pb["discoverable"], "expected fixture state")
    pa = ok("set_participation", ta, p_revision=pa["revision"], p_enabled=True)
    pa = ok("update_profile", ta, p_revision=pa["revision"], p_discoverable=True)
    require(ok("find_handle", ta, p_handle="wire_bravo")["publicId"] == pb["publicId"], "A can discover B")
    require(ok("find_handle", tb, p_handle="wire_alpha")["publicId"] == pa["publicId"], "B can discover A")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("select to_regclass('connected_identity_private.blocks_blocked_idx')")
            require(q.fetchone()[0] is None, "index not yet present")
            q.execute("select count(*) from connected_identity_private.blocks where blocker in (%s,%s) or blocked in (%s,%s)", (a,b,a,b))
            require(q.fetchone()[0] == 0, "clean fixture block graph")
            q.execute("insert into connected_identity_private.blocks values (%s,%s)", (a,b))
    require(ok("find_handle", ta, p_handle="wire_bravo") is None, "blocked before index A to B")
    require(ok("find_handle", tb, p_handle="wire_alpha") is None, "blocked before index B to A")
    # CLI generates the migration version; do not invent a timestamp.
    env = {k:v for k,v in os.environ.items() if not k.startswith(("SUPABASE_", "PG"))}
    def cli(*args):
        subprocess.run(["supabase", *args], cwd=stack, env=env, check=True, timeout=90)
    # Replay the exact independently verified D153 artifact, not a new timestamp.
    index_release = root / "fixtures/connected-reverse-block-release"
    index_manifest = json.loads((index_release / "manifest.json").read_text())
    source = index_release / index_manifest["filename"]
    require(hashlib.sha256(source.read_bytes()).hexdigest() == index_manifest["sha256"], "pinned index hash")
    require(source.read_bytes() == fixture.read_bytes(), "pinned index source equality")
    require(index_manifest["foundation_sha256"] == manifest["sha256"] and index_manifest["foundation_filename"] == foundation.name, "pinned index lineage")
    candidate = migrations / source.name
    require(not candidate.exists(), "index migration not already staged")
    require(re.fullmatch(r"[0-9]{14}_connected_reverse_block_index[.]sql", candidate.name) is not None, "valid migration version")
    version = candidate.name.split("_",1)[0]
    require(version > foundation.name.split("_",1)[0], "index follows foundation")
    shutil.copyfile(fixture, candidate)
    cli("migration", "up", "--help")
    cli("migration", "up", "--local")
    cli("migration", "list", "--help")
    cli("migration", "list", "--local")
    cli("migration", "up", "--local")
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("""select i.indisvalid, i.indisready, i.indisunique, i.indnkeyatts,
                         am.amname, a.attname, i.indpred is null, i.indexprs is null
                         from pg_index i join pg_class c on c.oid=i.indexrelid
                         join pg_am am on am.oid=c.relam
                         join pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
                         where c.oid='connected_identity_private.blocks_blocked_idx'::regclass
                           and i.indrelid='connected_identity_private.blocks'::regclass""")
            require(q.fetchone() == (True,True,False,1,"btree","blocked",True,True), "correct covering index")
            q.execute("select count(*) from supabase_migrations.schema_migrations where version=%s and name='connected_reverse_block_index'", (version,))
            require(q.fetchone()[0] == 1, "index ledger exactly once")
            q.execute("select relrowsecurity, has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'), has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') from pg_class where oid='connected_identity_private.blocks'::regclass")
            require(q.fetchone() == (True,False,False), "private block graph remains denied")
    require(ok("find_handle", ta, p_handle="wire_bravo") is None, "blocked after index A to B")
    require(ok("find_handle", tb, p_handle="wire_alpha") is None, "blocked after index B to A")
    # Reverse the single edge. Both directions must still be invisible.
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("delete from connected_identity_private.blocks where blocker=%s and blocked=%s", (a,b))
            q.execute("insert into connected_identity_private.blocks values (%s,%s)", (b,a))
    require(ok("find_handle", ta, p_handle="wire_bravo") is None, "reverse edge hides B")
    require(ok("find_handle", tb, p_handle="wire_alpha") is None, "reverse edge hides A")
    # Delete only a freshly generated synthetic account (not a legacy test user).
    # Keep both edges to test both FK cascade directions.
    with psycopg2.connect(db) as conn:
        with conn.cursor() as q:
            q.execute("insert into connected_identity_private.blocks values (%s,%s)", (a,b))
            q.execute("delete from auth.users where id=%s", (b,))
            require(q.rowcount == 1, "synthetic account deleted")
            q.execute("select count(*) from connected_identity_private.blocks where blocker=%s or blocked=%s", (b,b))
            require(q.fetchone()[0] == 0, "both block FK cascades")
            q.execute("select count(*) from connected_identity_private.profiles where owner_id=%s", (b,))
            require(q.fetchone()[0] == 0, "deleted profile absent")
    require(ok("find_handle", ta, p_handle="wire_bravo") is None, "deleted account not discoverable")
    denied("mine", tb, "42501")
    require(legacy_snapshot() == before, "legacy app rows and security unchanged")
    require(candidate.read_bytes() == fixture.read_bytes(), "generated index matches reviewed source")
    require(hashlib.sha256(foundation.read_bytes()).hexdigest() == manifest["sha256"], "foundation still unchanged")
    capture("post_index", db, stack)
    reports = stack / "connected-advisor-report"
    before_advisors = json.loads((reports / "candidate.json").read_text())
    after_advisors = json.loads((reports / "post_index.json").read_text())
    target_key = "unindexed_foreign_keys_connected_identity_private_blocks_blocks_blocked_fkey"
    require(any(x.get("cache_key") == target_key for x in before_advisors), "original finding reproduced")
    require(not any(x.get("cache_key") == target_key for x in after_advisors), "reverse FK finding removed")
    require(not any(x.get("level") in ("WARN","ERROR") and x.get("cache_key") not in {y.get("cache_key") for y in before_advisors} for x in after_advisors), "no new warning/error")
    output = stack / "reverse-block-index-output"
    output.mkdir()
    shutil.copyfile(candidate, output / candidate.name)
    (output / "manifest.json").write_text(json.dumps({
        "filename": candidate.name,
        "sha256": hashlib.sha256(candidate.read_bytes()).hexdigest(),
        "foundation_filename": foundation.name,
        "foundation_sha256": manifest["sha256"],
        "advisor_finding_removed": target_key,
        "status": "disposable proof only; separate review required"
    }, indent=2) + "\n")
    print("CONNECTED_REVERSE_BLOCK_INDEX_PASS", flush=True)
