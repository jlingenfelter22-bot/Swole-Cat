"""Read exact GitHub CI evidence for the offline Lab retention gate.

No retention or device approval is issued here. No redirects, external hosts,
or caller-supplied repository/workflow names are accepted.
"""
import argparse
import json
import os
import re
import urllib.request
from pathlib import Path

REPO = "jlingenfelter22-bot/Swole-Cat"
BRANCH = "connected-phase-00-foundation"
API = "https://api.github.com/repos/" + REPO
WORKFLOWS = {
    "cumulative": (441018998, {
        "postgres-proof", "native-lock-candidate", "native-minimal-lock-review",
        "native-generation-rehearsal", "unsigned-android-compile-rehearsal",
        "maven-upstream-review", "maven-strict-rehearsal",
    }),
    "provider": (445158988, {
        "real-auth-profile (scripts/connected-supabase-profile-proof.py)",
        "real-auth-profile (scripts/connected-legacy-history-replay.py)",
        "real-auth-profile (scripts/connected-profile-migration-candidate-proof.py)",
    }),
}
APPROVAL = Path(__file__).resolve().parents[1] / "dev/connected/retained-lab-approval.json"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def positive(value):
    return type(value) is int and 0 < value <= 9007199254740991


def validate_approval(a):
    require(a.get("version") == 1 and a.get("approvedForArtifactRetention") is True
            and a.get("deviceApproved") is False
            and a.get("signingMode") == "ephemeral-discarded"
            and a.get("applicationId") == "com.jlingenfelter.swolecat.connectedlab"
            and isinstance(a.get("reviewedCommit"), str)
            and re.fullmatch(r"[a-f0-9]{40}", a["reviewedCommit"])
            and positive(a.get("reviewedCumulativeRun"))
            and positive(a.get("reviewedProviderRun"))
            and a["reviewedCumulativeRun"] != a["reviewedProviderRun"],
            "Retention authorization locked")


def verify_run(run, jobs, run_id, commit, kind):
    workflow, expected_jobs = WORKFLOWS[kind]
    require(run.get("id") == run_id and run.get("workflow_id") == workflow
            and run.get("head_sha") == commit and run.get("head_branch") == BRANCH
            and run.get("event") == "pull_request"
            and run.get("repository", {}).get("full_name") == REPO
            and run.get("head_repository", {}).get("full_name") == REPO
            and run.get("status") == "completed" and run.get("conclusion") == "success",
            "Reviewed run identity or conclusion differs")
    rows = jobs.get("jobs")
    require(isinstance(rows, list) and jobs.get("total_count") == len(rows) == len(expected_jobs),
            "Reviewed job coverage differs")
    require({j.get("name") for j in rows} == expected_jobs
            and all(j.get("run_id") == run_id and j.get("head_sha") == commit
                    and j.get("status") == "completed" and j.get("conclusion") == "success"
                    and positive(j.get("id")) for j in rows)
            and len({j["id"] for j in rows}) == len(rows),
            "Reviewed job identity or conclusion differs")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api_reader(token):
    require(isinstance(token, str) and bool(token) and "\n" not in token and "\r" not in token,
            "Read-only Actions token required")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def read(path):
        require(re.fullmatch(r"/actions/runs/[0-9]+(?:/jobs\?filter=latest&per_page=100)?", path),
                "Unexpected GitHub API path")
        request = urllib.request.Request(API + path, headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "SwoleCat-Connected-Lab-Evidence",
        })
        with opener.open(request, timeout=30) as response:
            require(response.status == 200 and response.geturl() == API + path,
                    "Unexpected GitHub API response")
            data = response.read(4 * 1024**2 + 1)
        require(len(data) <= 4 * 1024**2, "GitHub API response too large")
        return json.loads(data)
    return read


def collect(approval, read):
    validate_approval(approval)
    commit = approval["reviewedCommit"]
    for kind, field in (("cumulative", "reviewedCumulativeRun"), ("provider", "reviewedProviderRun")):
        run_id = approval[field]
        path = "/actions/runs/" + str(run_id)
        verify_run(read(path), read(path + "/jobs?filter=latest&per_page=100"), run_id, commit, kind)
    return {"commit": commit, "cumulativeRun": approval["reviewedCumulativeRun"],
            "providerRun": approval["reviewedProviderRun"],
            "cumulativeConclusion": "success", "providerConclusion": "success"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    try:
        approval = json.loads(APPROVAL.read_bytes())
        validate_approval(approval)
        evidence = collect(approval, api_reader(os.environ.get("GITHUB_TOKEN")))
    except Exception:
        # Never print raw HTTP errors, request headers, or credentials.
        raise SystemExit("Retained Lab CI evidence unavailable or rejected") from None
    print(json.dumps(evidence, separators=(",", ":")))


if __name__ == "__main__":
    main()
