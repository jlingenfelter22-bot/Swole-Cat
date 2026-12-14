"""Network-free tests of exact CI evidence identity; no real approval."""
import copy
import importlib.util
import unittest
from pathlib import Path
from unittest.mock import Mock

spec = importlib.util.spec_from_file_location("evidence", Path(__file__).with_name("connected-retained-lab-ci-evidence.py"))
evidence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evidence)
COMMIT = "a" * 40
APPROVAL = dict(version=1, approvedForArtifactRetention=True, deviceApproved=False,
                signingMode="ephemeral-discarded", applicationId="com.jlingenfelter.swolecat.connectedlab",
                reviewedCommit=COMMIT, reviewedCumulativeRun=123, reviewedProviderRun=124)


def fixtures():
    result = {}
    for kind, run_id in (("cumulative", 123), ("provider", 124)):
        workflow, names = evidence.WORKFLOWS[kind]
        path = f"/actions/runs/{run_id}"
        result[path] = dict(id=run_id, workflow_id=workflow, head_sha=COMMIT,
                            head_branch=evidence.BRANCH, event="pull_request",
                            repository={"full_name": evidence.REPO}, head_repository={"full_name": evidence.REPO},
                            status="completed", conclusion="success")
        result[path + "/jobs?filter=latest&per_page=100"] = dict(total_count=len(names), jobs=[
            dict(id=i+1, run_id=run_id, head_sha=COMMIT, name=name, status="completed", conclusion="success")
            for i, name in enumerate(sorted(names))
        ])
    return result


class EvidenceTests(unittest.TestCase):
    def test_valid(self):
        self.assertEqual(evidence.collect(APPROVAL, fixtures().__getitem__), {
            "commit": COMMIT, "cumulativeRun": 123, "providerRun": 124,
            "cumulativeConclusion": "success", "providerConclusion": "success"})

    def test_locked_without_network(self):
        reader = Mock()
        with self.assertRaises(ValueError):
            evidence.collect({**APPROVAL, "approvedForArtifactRetention": False}, reader)
        reader.assert_not_called()

    def test_run_mismatches(self):
        for key, value in (("id", 456), ("workflow_id", 1), ("head_sha", "b"*40),
                           ("head_branch", "main"), ("event", "push"), ("status", "in_progress"),
                           ("conclusion", "failure"), ("head_repository", {"full_name": "fork/other"}),
                           ("repository", {"full_name": "fork/other"})):
            with self.subTest(key=key):
                rows = fixtures()
                rows["/actions/runs/123"][key] = value
                with self.assertRaises(ValueError):
                    evidence.collect(APPROVAL, rows.__getitem__)

    def test_job_mismatches(self):
        path = "/actions/runs/124/jobs?filter=latest&per_page=100"
        for key, value in (("name", "unknown"), ("run_id", 1), ("head_sha", "b"*40),
                           ("status", "queued"), ("conclusion", "skipped"), ("id", 0)):
            with self.subTest(key=key):
                rows = fixtures()
                rows[path]["jobs"][0][key] = value
                with self.assertRaises(ValueError):
                    evidence.collect(APPROVAL, rows.__getitem__)
        for mode in ("missing", "duplicate", "count"):
            with self.subTest(mode=mode):
                rows = fixtures()
                if mode == "missing":
                    rows[path]["jobs"].pop()
                elif mode == "duplicate":
                    rows[path]["jobs"][1] = copy.deepcopy(rows[path]["jobs"][0])
                else:
                    rows[path]["total_count"] += 1
                with self.assertRaises(ValueError):
                    evidence.collect(APPROVAL, rows.__getitem__)

    def test_fixed_api_path(self):
        reader = evidence.api_reader("synthetic-token")
        for path in ("https://example.invalid/", "/actions/runs/123/../secrets", "/actions/runs/123/jobs?per_page=5"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                reader(path)


if __name__ == "__main__":
    unittest.main()
