"""Check the newest successful GitHub Pages deployment without building the site."""
import io
import json
import os
import re
import subprocess
import sys
import zipfile
import zlib
from datetime import datetime, timedelta, timezone


MAX_AGE = timedelta(days=7)
MAX_REPORT = 32_768


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def published_job(repo, get):
    # A successful Pages deployment can have a cancelled or failed IndexNow job.
    # The environment status links directly to the job that actually published.
    for deploy in get("deployments?environment=github-pages&per_page=20"):
        statuses = get(f"deployments/{deploy['id']}/statuses")
        for status in statuses:
            if status["state"] != "success":
                continue
            match = re.fullmatch(
                rf"https://github\.com/{re.escape(repo)}/actions/runs/(\d+)/job/(\d+)",
                status["log_url"], re.I,
            )
            if not match:
                raise ValueError("The latest successful deployment has no matching Actions job link.")
            return deploy["sha"], int(match[1]), int(match[2])
    raise ValueError("No successful GitHub Pages deployment found in the last 20 deployments.")


def matching_artifact(get, sha, run_id, job_id):
    run_path = f"actions/runs/{run_id}"
    run = get(run_path)
    if (run["path"] != ".github/workflows/deploy-pages.yml"
            or run["head_branch"] != "main" or run["head_sha"] != sha):
        raise ValueError("Deployment does not match the main Pages workflow and commit.")

    # A deploy-only retry can reuse a previous build within this run. A later
    # rebuild of the same commit must never supply a report for an older deploy.
    jobs = get(f"{run_path}/jobs?filter=all&per_page=100")["jobs"]
    deploy = next((j for j in jobs if j["id"] == job_id and j["name"] == "deploy"
                   and j["conclusion"] == "success"), None)
    if not deploy:
        raise ValueError("Successful Pages deploy job not found in the source run.")
    builds = [j for j in jobs if j["name"] == "build" and j["conclusion"] == "success"
              and j["run_attempt"] <= deploy["run_attempt"]]
    if not builds:
        raise ValueError("No successful build found for the deployed attempt.")
    build = max(builds, key=lambda job: job["run_attempt"])
    start, end = timestamp(build["started_at"]), timestamp(build["completed_at"])
    artifacts = get(f"{run_path}/artifacts?name=pages-size")["artifacts"]
    matches = [a for a in artifacts if a["name"] == "pages-size"
               and a["workflow_run"]["id"] == run_id and a["workflow_run"]["head_sha"] == sha
               and start <= timestamp(a["created_at"]) <= end]
    if not matches:
        raise ValueError("Missing pages-size report for the deployed build. "
                         "Check its measurement and upload steps.")
    if len(matches) > 1:
        raise ValueError("Multiple pages-size reports match the deployed build.")
    return matches[0]


def read_report(archive):
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        if bundle.namelist() != ["pages-size.json"] or bundle.infolist()[0].file_size > MAX_REPORT:
            raise ValueError("Expected one small pages-size.json file.")
        data = json.loads(bundle.read("pages-size.json"))

    def positive(n):
        # The producer uses JavaScript safe integers.
        return type(n) is int and 0 < n <= 2**53 - 1

    if not all(positive(data[k]) for k in ("bytes", "files", "warningBytes")):
        raise ValueError("Invalid pages-size totals or warning threshold.")
    groups = data["largest"]
    if not isinstance(groups, list) or len(groups) != 5:
        raise ValueError("Expected the five largest groups in pages-size.json.")
    for group in groups:
        if not (positive(group["files"]) and positive(group["bytes"])
                and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9 -]{0,63}", group["name"])):
            raise ValueError("Invalid group in pages-size.json.")
    if (len({g["name"] for g in groups}) != 5
            or any(sum(g[k] for g in groups) > data[k] for k in ("bytes", "files"))
            or any(a["bytes"] < b["bytes"] for a, b in zip(groups, groups[1:]))):
        raise ValueError("Inconsistent group names, order or totals in pages-size.json.")
    return data


def check(repo, get, limit, now):
    base = f"https://github.com/{repo}/actions"
    lines = ["## Weekly Pages size", "", f"- [Pages workflow]({base}/workflows/deploy-pages.yml)"]
    try:
        sha, run, job = published_job(repo, get)
        lines.append(f"- [Deployment {sha[:8]}]({base}/runs/{run}/job/{job})")
        artifact = matching_artifact(get, sha, run, job)
        created = timestamp(artifact["created_at"])
        lines.append(f"- [Report]({base}/runs/{run}/artifacts/{artifact['id']}) "
                     f"from {created:%Y-%m-%d %H:%M UTC}")
        if artifact["expired"] or timestamp(artifact["expires_at"]) <= now:
            raise ValueError("The pages-size report expired. Check recent Pages builds.")
        if not 0 < artifact["size_in_bytes"] <= MAX_REPORT:
            raise ValueError("Invalid pages-size archive size.")
        report = read_report(get(f"actions/artifacts/{artifact['id']}/zip"))
        size = report["bytes"]
        lines.extend(["", f"**{size / 1e6:.2f} MB** ({size:,} bytes in {report['files']:,} files)",
                      "", "| Largest groups | MB | Files |", "| --- | ---: | ---: |"])
        for group in report["largest"]:
            lines.append(f"| {group['name']} | {group['bytes'] / 1e6:.2f} | {group['files']:,} |")
        if not timedelta(0) <= now - created <= MAX_AGE:
            raise ValueError("The report is stale or future-dated. A report from the last 7 days is required.")
        if not re.fullmatch(r"[1-9][0-9]{0,8}", limit):
            raise ValueError("Set the limit to a positive whole number of MB.")
        if size > int(limit) * 1_000_000:
            raise ValueError(f"Published files exceed {limit} MB. Review the largest groups above.")
        return True, "\n".join(lines + ["", f"Within the {limit} MB limit."])
    except subprocess.CalledProcessError:
        message = "Could not read the Pages deployment or report from GitHub. Check the API error above."
    except (KeyError, TypeError, AttributeError, json.JSONDecodeError, zipfile.BadZipFile,
            RuntimeError, zlib.error, EOFError):
        message = "Malformed deployment metadata or pages-size report. Check the source run."
    except ValueError as exc:
        message = str(exc)
    return False, "\n".join(lines + ["", f"**Check failed** — {message}"])


def main():
    repo = os.environ["GITHUB_REPOSITORY"]

    def get(path):
        result = subprocess.check_output(["gh", "api", f"repos/{repo}/{path}"])
        return result if path.endswith("/zip") else json.loads(result)

    ok, summary = check(repo, get, os.getenv("PAGES_SIZE_LIMIT_MB", "900"), datetime.now(timezone.utc))
    print(summary)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
            print(summary, file=out)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
