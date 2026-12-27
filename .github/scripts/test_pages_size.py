import io
import json
import subprocess
import unittest
import zipfile
from datetime import datetime, timedelta, timezone

from pages_size import check


REPO = "example/blog"
JOB = f"https://github.com/{REPO}/actions/runs/42/job/21"
NOW = datetime(2026, 12, 27, 12, tzinfo=timezone.utc)
CREATED = "2026-12-27T11:10:00Z"


def archive(report):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr("pages-size.json", json.dumps(report))
    return buffer.getvalue()


class PagesSizeTest(unittest.TestCase):
    def setUp(self):
        self.report = {
            "bytes": 900_000_000, "files": 100, "warningBytes": 850_000_000,
            "largest": [{"name": name, "bytes": (6 - i) * 10_000_000, "files": 10} for i, name in
                        enumerate(["Articles", "Previews", "Tags", "Search index", "Media"])],
        }
        self.build = dict(id=20, name="build", conclusion="success", run_attempt=1,
                          started_at="2026-12-27T11:00:00Z", completed_at="2026-12-27T11:12:00Z")
        self.deploy = dict(id=21, name="deploy", conclusion="success", run_attempt=1)
        self.artifact = dict(id=50, name="pages-size", workflow_run={"id": 42, "head_sha": "abc"},
                             created_at=CREATED, expired=False, expires_at="2027-01-10T11:10:00Z",
                             size_in_bytes=450)
        self.responses = {
            "deployments?environment=github-pages&per_page=20": [{"id": 3}, {"id": 2, "sha": "abc"}],
            "deployments/3/statuses": [{"state": "failure"}],
            "deployments/2/statuses": [{"state": "success", "log_url": JOB}],
            "actions/runs/42": dict(path=".github/workflows/deploy-pages.yml", head_branch="main",
                                    head_sha="abc", conclusion="cancelled"),
            "actions/runs/42/jobs?filter=all&per_page=100": {"jobs": [
                self.build, self.deploy, dict(id=22, name="indexnow", conclusion="cancelled")
            ]},
            "actions/runs/42/artifacts?name=pages-size": {"artifacts": [self.artifact]},
        }

    def get(self, path):
        if path == "actions/artifacts/50/zip":
            return archive(self.report)
        return self.responses[path]

    def verify(self, expected, message, limit="900", now=NOW):
        ok, summary = check(REPO, self.get, limit, now)
        self.assertEqual(expected, ok, summary)
        self.assertIn(message, summary)
        self.assertIn(JOB, summary)
        return summary

    def test_exact_limit_passes_despite_later_failed_deployment_and_cancelled_indexnow(self):
        summary = self.verify(True, "Within the 900 MB limit")
        self.assertIn("900,000,000 bytes in 100 files", summary)
        self.assertIn("/runs/42/artifacts/50", summary)

    def test_over_limit_by_one_byte_and_manual_limit_include_groups(self):
        self.report["bytes"] += 1
        for limit in ("900", "1"):
            summary = self.verify(False, f"exceed {limit} MB", limit)
            for group in self.report["largest"]:
                self.assertIn(group["name"], summary)
        self.verify(False, "positive whole number", "not-a-number")

    def test_stale_expired_and_missing_are_distinct(self):
        self.verify(True, "Within the", now=datetime.fromisoformat(CREATED[:-1] + "+00:00") + timedelta(days=7))
        self.assertIn("Search index", self.verify(False, "stale", now=NOW + timedelta(days=7)))
        self.artifact["expired"] = True
        self.verify(False, "expired")
        self.responses["actions/runs/42/artifacts?name=pages-size"]["artifacts"].clear()
        self.verify(False, "Missing pages-size report")

    def test_ambiguous_reports_are_not_interchangeable(self):
        self.responses["actions/runs/42/artifacts?name=pages-size"]["artifacts"].append(
            dict(self.artifact, id=51))
        self.verify(False, "Multiple pages-size reports")

    def test_deploy_only_retry_can_reuse_build_but_rebuild_needs_its_own_report(self):
        self.deploy["run_attempt"] = 2
        self.verify(True, "Within the")
        self.responses["actions/runs/42/jobs?filter=all&per_page=100"]["jobs"].append(
            dict(self.build, run_attempt=2, started_at="2026-12-27T11:11:00Z"))
        self.verify(False, "Missing pages-size report")

    def test_never_substitute_a_different_run_or_commit(self):
        self.artifact["workflow_run"]["id"] = 41
        self.verify(False, "Missing pages-size report")
        self.responses["actions/runs/42"]["head_sha"] = "previous"
        self.verify(False, "does not match")

    def test_malformed_report_never_gives_a_green_result(self):
        self.report["bytes"] = True
        self.verify(False, "Invalid pages-size totals")
        self.report["bytes"] = 1
        self.verify(False, "Inconsistent")
        self.report["largest"][0]["name"] = "broken\n| Markdown"
        self.verify(False, "Invalid group")
        self.report["largest"].pop()
        self.verify(False, "five largest groups")
        del self.report["files"]
        self.verify(False, "Malformed")

    def test_broken_archive_and_api_failure_point_to_the_source(self):
        normal = self.get
        self.get = lambda path: b"bad zip" if path.endswith("/zip") else normal(path)
        self.verify(False, "Malformed")

        def unavailable(path):
            if path.endswith("/zip"):
                raise subprocess.CalledProcessError(1, ["gh", "api"])
            return normal(path)
        self.get = unavailable
        self.verify(False, "Could not read")

    def test_missing_deployment_includes_workflow_link(self):
        self.responses["deployments/2/statuses"] = [{"state": "in_progress"}]
        ok, summary = check(REPO, self.get, "900", NOW)
        self.assertFalse(ok)
        self.assertIn("No successful GitHub Pages deployment", summary)
        self.assertIn("/actions/workflows/deploy-pages.yml", summary)
