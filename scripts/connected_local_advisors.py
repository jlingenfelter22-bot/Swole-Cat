"""Read-only advisor capture for the disposable candidate stack, never hosted.
Keep the already validated stack CLI pinned; invoke a separate exact advisor CLI.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

VERSION = "2.122.1"
STAGES = {"legacy", "candidate", "post_index", "post_requests", "post_privacy", "invite_foundation", "prestart", "host_launch", "session_commands", "dropin", "departure", "session_sync", "prestart_terminal"}

def capture(stage, db, stack):
    if stage not in STAGES:
        raise ValueError("invalid advisor stage")
    stack = Path(stack).resolve()
    target = urlsplit(db)
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or os.environ.get("CONNECTED_CAPTURE_ADVISORS") != "1"
            or stack != (Path(os.environ["RUNNER_TEMP"]) / "connected-local-stack").resolve()
            or target.scheme not in ("postgres", "postgresql")
            or target.hostname != "127.0.0.1"
            or target.port != 54322 or target.path != "/postgres"
            or target.query or target.fragment):
        raise RuntimeError("advisor capture requires exact disposable CI loopback database")
    if (stack / "supabase/.temp/project-ref").exists():
        raise RuntimeError("linked project not permitted")
    # No hosted access token, no inherited target override, no credential logging.
    env = {k: v for k, v in os.environ.items() if not k.startswith(("SUPABASE_", "PG"))}
    cli = ["npx", "--yes", "supabase@" + VERSION]
    def invoke(args):
        r = subprocess.run(cli + args, cwd=stack, env=env,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=240)
        if r.returncode:
            raise RuntimeError("local advisor CLI failed, exit " + str(r.returncode)
                               + "; raw diagnostics withheld")
        return r.stdout
    version = invoke(["--version"]).decode().strip()
    if version.lstrip("v") != VERSION:
        raise RuntimeError("unexpected advisor CLI version")
    help_text = invoke(["db", "advisors", "--help"]).decode()
    for flag in ("--db-url", "--level", "--fail-on"):
        if flag not in help_text:
            raise RuntimeError("advisor CLI missing required flag " + flag)
    raw = invoke(["db", "advisors", "--db-url", db,
                  "--level", "info", "--fail-on", "none", "-o", "json"])
    try:
        report = json.loads(raw)
    except ValueError:
        raise RuntimeError("advisor output was not JSON") from None
    if not isinstance(report, (list, dict)):
        raise RuntimeError("unexpected advisor JSON shape")
    # Synthetic CI only. Capture all findings including info; no automatic
    # waiver based on severity. Human review of candidate delta remains required.
    output = stack / "connected-advisor-report"
    output.mkdir(exist_ok=True)
    (output / (stage + ".json")).write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    (output / (stage + "-capture.json")).write_text(json.dumps({
        "stage": stage, "cli": VERSION, "target": "disposable loopback",
        "raw_sha256": hashlib.sha256(raw).hexdigest(),
        "review_required": True
    }, indent=2) + "\n")
    print("CONNECTED_ADVISOR_CAPTURE_" + stage.upper() + "_PASS", flush=True)
