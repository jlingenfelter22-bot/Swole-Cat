"""Local-only source preflight: compile Python and check SQL dollar delimiters.
This is not a SQL parser or a replacement for execution against Postgres.
"""
from pathlib import Path
import re
import py_compile

root = Path(__file__).resolve().parent
for name in (
    "connected-supabase-profile-proof.py",
    "connected-profile-migration-candidate-proof.py",
    "connected_legacy_services_proof.py",
    "connected_local_jwt_proof.py",
    "connected-generate-migration.py",
    "connected_migration_replay.py",
    "connected-hosted-preflight-compare.py",
    "connected-legacy-history-replay.py",
    "connected-stage-pinned-migration.py",
    "connected_local_advisors.py",
    "connected_real_transport_proof.py",
    "connected_reverse_block_index_proof.py",
    "connected_friends_read_proof.py",
    "connected_friends_requests_proof.py",
    "connected_friends_privacy_proof.py",
    "connected_real_friends_transport_proof.py",
    "connected_friends_migration_replay.py",
    "connected_workout_invite_foundation_proof.py",
    "connected_prestart_invitation_proof.py",
    "connected_host_launch_proof.py",
    "connected_workout_command_proof.py",
    "connected_dropin_actual_proof.py",
    "connected_departure_actual_proof.py",
    "connected_session_sync_proof.py",
    "connected_real_lifecycle_core_proof.py",
):
    py_compile.compile(str(root / name), doraise=True)

dollar = re.escape(chr(36))
for name in (
    "connected-supabase-profile-local.sql",
    "connected-profile-migration-candidate.sql",
    "connected-workout-invite-foundation.sql",
    "connected-prestart-invitations-candidate.sql",
    "connected-host-launch-candidate.sql",
    "connected-workout-command-candidate.sql",
    "connected-dropin-candidate.sql",
    "connected-departure-candidate.sql",
    "connected-session-sync-candidate.sql",
    "connected-prestart-terminal-candidate.sql",
):
    source = (root / "fixtures" / name).read_text()
    bare = r"(?im)\bas[ \t]+" + dollar + r"[ \t]*$|^\s*" + dollar + ";"
    if re.search(bare, source):
        raise SystemExit(name + ": bare SQL dollar delimiter")
    tags = re.findall(dollar + r"(?:[A-Za-z_][A-Za-z_0-9]*)?" + dollar, source)
    if not tags or any(tags.count(tag) % 2 for tag in set(tags)):
        raise SystemExit(name + ": unmatched SQL dollar delimiter")
    print(name + ": delimiter preflight passed")
print("CONNECTED_SOURCE_PREFLIGHT_PASS")
