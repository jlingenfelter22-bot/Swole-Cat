"""Compare read-only hosted catalog exports. No database connections or writes.
Usage: python scripts/connected-hosted-preflight-compare.py observed.json
Pass a JSON manifest object or one-row [{"manifest": {...}}] SQL result.
"""
import json
from pathlib import Path
import sys

def load(path):
    value=json.loads(Path(path).read_text())
    if isinstance(value,list) and len(value)==1:
        value=value[0]["manifest"]
    if not isinstance(value,dict):
        raise SystemExit("Expected manifest object")
    return value

expected=load(Path(__file__).resolve().parent/"fixtures"/"connected-hosted-preflight-baseline.json")
actual=load(sys.argv[1])
changed=[key for key in sorted(set(expected)|set(actual)) if expected.get(key)!=actual.get(key) or (key in expected)!=(key in actual)]
if changed:
    print("HOSTED_PREFLIGHT_DRIFT: "+", ".join(changed))
    raise SystemExit(1)
print("HOSTED_PREFLIGHT_METADATA_MATCH")
print("This checks metadata only; recovery, candidate validation and deployment approval are separate gates.")
