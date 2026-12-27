# Weekly Pages size

[Weekly Pages size](../workflows/weekly-pages-size.yml) runs on Mondays at 06:17 UTC. It fails above 900 decimal MB. The existing [deployment workflow](../workflows/deploy-pages.yml) warns at 850 MB and continues to publish independently.

The check looks for the newest successful deployment among the last 20 records for the `github-pages` environment. It follows the deployment job to the main Pages workflow and reads just the `pages-size` artifact from the matching build. A cancelled IndexNow job does not undo a successful deployment. If a deployment was retried without rebuilding, its original build still supplies the report.

A report must be at most seven days old, even though GitHub keeps it for 14 days. A missing, ambiguous, expired or malformed report fails the check. Open the linked deployment run and inspect **Measure published Pages files** and **Save Pages size report**. For a size failure, start with the five largest groups in the summary.

## Verification

Run the offline fixtures from the repository root.

```sh
python3 -B -m unittest discover -s .github/scripts -p 'test_pages_size.py'
```

For a read-only check, use an authenticated GitHub CLI with access to deployments and Actions. The second command should exit with status 1 for this site.

```sh
export GITHUB_REPOSITORY=marius-bughiu/start-debugging
python3 -B .github/scripts/pages_size.py
PAGES_SIZE_LIMIT_MB=1 python3 -B .github/scripts/pages_size.py
```

In Actions, choose **Weekly Pages size → Run workflow** and set `limit_mb` to `1` to test a failure without publishing. This input applies to that run only. GitHub handles [scheduled workflow notifications](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) according to account settings. The check has no email credentials.
