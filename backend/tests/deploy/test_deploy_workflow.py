""".github/workflows/deploy.yml: one deploy at a time, only after the CI gate passed, every image
checked before it is pushed, and traffic moved only to a revision that answered ready on the
pushed commit (B-19, B-20, B-43, B-48).

The new steps' scripts run here as written, in bash with -e and pipefail, against a modelled
Cloud Run service (tests/deploy/cloud_run_model.py) and a stand-in Docker. The deploy step's
own flags are pinned by tests/hotfix/test_h6_deploy_pipeline.py; here it runs as composed with
the steps around it.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from tests.deploy.cloud_run_model import CloudRun
from tests.deploy.scripted_api import (
    THREAD_ID,
    ScriptedApi,
    chat_routes,
    healthy_routes,
)
from tests.deploy.support import (
    COMMIT,
    LOCK,
    REPO_ROOT,
    WORKFLOW,
    run_bash,
    run_step,
    step,
    step_names,
    steps,
    workflow,
    workflow_env,
    write_tool,
)

SERVING = "coursematch-api-00100-old"
KEEP = "Keep traffic on the revisions that serve it now"
DEPLOY = "Deploy to Cloud Run"
TAG = "Tag the new revision, which has no traffic yet"
CHECK_NEW = "Check the new revision before it gets traffic"
MOVE = "Move all traffic to the new revision"
CHECK_SERVICE = "Check the service URL serves this commit"
LOCKED_PACKAGES = "Check the image holds exactly the packages in requirements.lock"
IMAGE_COMMIT = "Check the image reports the commit it was built from"


def rendered(name: str) -> str:
    """A step's script with GitHub's expressions filled in as a run on COMMIT would (secrets faked)."""
    values = {f"env.{key}": value for key, value in workflow_env().items()} | {"github.sha": COMMIT}
    script = re.sub(r"\$\{\{\s*secrets\.(\w+)\s*\}\}", lambda m: f"fake-{m.group(1).lower()}", step(name)["run"])
    script = re.sub(r"\$\{\{\s*([\w.]+)\s*\}\}", lambda m: values[m.group(1)], script)
    assert "${{" not in script
    return script


def outputs(path: Path) -> dict[str, str]:
    return dict(line.split("=", 1) for line in path.read_text().splitlines())


def python3_shim(tools: Path) -> None:
    """`python3` on PATH is this interpreter, as the runner's python3 runs scripts/smoke.py."""
    tools.mkdir(parents=True, exist_ok=True)
    shim = tools / "python3"
    shim.write_text(f'#!/bin/sh\nexec "{sys.executable}" "$@"\n')
    shim.chmod(0o755)


@pytest.fixture
def cloud_run(tmp_path: Path) -> CloudRun:
    """The service as it is today: one revision, traffic on "latest"."""
    return CloudRun(tmp_path, revisions=[SERVING], traffic=[{"latestRevision": True, "percent": 100}])


# ── When it runs ───────────────────────────────────────────────────
def test_it_deploys_pushes_to_main_one_at_a_time_and_never_cancels_a_deploy():
    spec = workflow()
    assert spec[True] == {"push": {"branches": ["main"]}}  # YAML 1.1 reads the key `on` as true
    assert spec["concurrency"] == {"group": "deploy-production", "cancel-in-progress": False}
    assert spec["permissions"] == {"contents": "read"}
    assert spec["jobs"]["deploy"]["defaults"] == {"run": {"shell": "bash"}}


def test_nothing_is_built_or_deployed_unless_the_ci_gate_passed_on_the_pushed_commit():
    """B-19: ci.yml (import check, ruff, migrations, the whole suite) is a job the deploy job needs."""
    jobs = workflow()["jobs"]
    assert set(jobs) == {"test", "deploy"}
    assert jobs["test"] == {"uses": "./.github/workflows/ci.yml"}, "the gate itself, called with no secret"
    assert jobs["deploy"]["needs"] == "test"
    # A condition such as always() would run the deploy after a failed gate.
    assert "if" not in jobs["deploy"] and "continue-on-error" not in jobs["deploy"]
    ci = yaml.safe_load((REPO_ROOT / jobs["test"]["uses"]).read_text(encoding="utf-8"))
    assert "workflow_call" in ci[True] and set(ci["jobs"]) == {"test"}  # YAML 1.1 reads the key `on` as true


def test_the_gates_run_in_order():
    names = step_names()
    order = [
        "Inject secrets into build context", "Build", "Check the UW API key count in the image (at least 50)",
        "Check the app imports in the image", LOCKED_PACKAGES, IMAGE_COMMIT, "Run the tests in the image",
        "Push", KEEP, DEPLOY, TAG, CHECK_NEW, MOVE, CHECK_SERVICE,
    ]
    assert [name for name in names if name in order] == order
    assert names[-1] == CHECK_SERVICE


# ── The image ──────────────────────────────────────────────────────
def test_the_build_bakes_the_commit_into_the_image():
    assert "--build-arg GIT_SHA=${{ github.sha }}" in step("Build")["run"]


def freeze_and_docker(tmp_path: Path, *, freeze: str, git_sha: str) -> Path:
    tools = tmp_path / "bin"
    write_tool(tools, "docker", (
        "import json, os, sys\n"
        "args = sys.argv[1:]\n"
        "assert args[:2] == ['run', '--rm'] and '--network' in args and 'none' in args, args\n"
        "if args[-3:] == ['pip', 'freeze', '--disable-pip-version-check']:\n"
        f"    sys.stdout.write({freeze!r})\n"
        "elif args[-2] == '-c' and 'current_git_sha' in args[-1]:\n"
        f"    print({git_sha!r})\n"
        "else:\n"
        "    sys.exit('unexpected docker call: %r' % args)\n"
    ))
    return tools


def locked_packages() -> str:
    return "".join(line + "\n" for line in LOCK.read_text().splitlines() if line and not line.startswith("#"))


def test_an_image_with_exactly_the_locked_packages_passes(tmp_path):
    tools = freeze_and_docker(tmp_path, freeze=locked_packages(), git_sha=COMMIT)
    result = run_step(LOCKED_PACKAGES, cwd=REPO_ROOT, tools=tools, env={"RUNNER_TEMP": str(tmp_path)})
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("change, shown", [
    (lambda freeze: freeze.replace("langgraph==1.1.4", "langgraph==1.2.0"), "+langgraph==1.2.0"),
    (lambda freeze: freeze + "surprise==1.0\n", "+surprise==1.0"),
    (lambda freeze: freeze.replace("PyPDF2==3.0.1\n", ""), "-PyPDF2==3.0.1"),
])
def test_an_image_whose_packages_differ_from_the_lock_is_never_pushed(tmp_path, change, shown):
    """B-20: what the Dockerfile's fallback to the unpinned requirements.txt would build."""
    tools = freeze_and_docker(tmp_path, freeze=change(locked_packages()), git_sha=COMMIT)
    result = run_step(LOCKED_PACKAGES, cwd=REPO_ROOT, tools=tools, env={"RUNNER_TEMP": str(tmp_path)})
    assert result.returncode == 1
    assert shown in result.stdout and "differ from requirements.lock" in result.stdout


@pytest.mark.parametrize("reported, passes", [(COMMIT, True), ("None", False), ("fedcba9876543210" * 2 + "fedcba98", False)])
def test_the_image_must_report_the_commit_it_was_built_from(tmp_path, reported, passes):
    tools = freeze_and_docker(tmp_path, freeze="", git_sha=reported)
    result = run_step(IMAGE_COMMIT, cwd=REPO_ROOT, tools=tools)
    assert (result.returncode == 0) is passes, result.stdout + result.stderr


# ── Traffic ────────────────────────────────────────────────────────
def test_the_new_revision_gets_no_traffic_until_it_passed_the_checks(tmp_path, cloud_run):
    """The steps from "Keep traffic" to "Move all traffic", run in order against the model."""
    tools = cloud_run.tools
    python3_shim(tools)
    github_output = tmp_path / "github_output"
    github_output.write_text("")

    assert run_step(KEEP, cwd=REPO_ROOT, tools=tools, env=cloud_run.env).returncode == 0
    deploy = run_bash(rendered(DEPLOY), cwd=REPO_ROOT, tools=tools, env=cloud_run.env)
    assert deploy.returncode == 0, deploy.stderr
    new = cloud_run.latest
    assert new != SERVING and cloud_run.percent_of(new) == 0 and cloud_run.percent_of(SERVING) == 100

    tag = run_step(TAG, cwd=REPO_ROOT, tools=tools, env={**cloud_run.env, "GITHUB_OUTPUT": str(github_output)})
    assert tag.returncode == 0, tag.stdout + tag.stderr
    candidate = outputs(github_output)
    assert candidate == {"revision": new, "url": "https://candidate---coursematch-api-abc123-uc.a.run.app"}
    assert cloud_run.percent_of(new) == 0, "tagging gives the revision a URL, not traffic"

    with ScriptedApi(healthy_routes(COMMIT) | chat_routes()) as api:
        check = run_step(CHECK_NEW, cwd=REPO_ROOT, tools=tools,
                         env={"CANDIDATE_URL": api.url, "CANARY_BEARER_TOKEN": "canary-test-token"})
    assert check.returncode == 0, check.stdout + check.stderr
    assert "ok   chat: the model" in check.stdout and api.count(f"DELETE /api/chat/threads/{THREAD_ID}") == 1
    assert cloud_run.percent_of(new) == 0

    move = run_step(MOVE, cwd=REPO_ROOT, tools=tools, env={**cloud_run.env, "REVISION": candidate["revision"]})
    assert move.returncode == 0, move.stderr
    assert cloud_run.percent_of(new) == 100 and cloud_run.percent_of(SERVING) == 0


def test_a_revision_that_fails_the_checks_leaves_traffic_where_it_was(tmp_path):
    tools = tmp_path / "bin"
    python3_shim(tools)
    routes = healthy_routes("fedcba9876543210fedcba9876543210fedcba98")  # an older revision answering
    with ScriptedApi(routes) as api:
        check = run_step(CHECK_NEW, cwd=REPO_ROOT, tools=tools,
                         env={"CANDIDATE_URL": api.url, "READY_WAIT_SECONDS": "0.2"})
    assert check.returncode == 1
    assert "FAIL readyz" in check.stdout
    gate_to_move = steps()[steps().index(step(CHECK_NEW)):steps().index(step(MOVE)) + 1]
    assert [s["name"] for s in gate_to_move if "if" in s or "continue-on-error" in s] == [], \
        "a failed check stops the job before traffic moves"


def test_the_check_takes_the_tagged_url_and_the_pushed_commit():
    check = step(CHECK_NEW)
    assert check["env"] == {"CANDIDATE_URL": "${{ steps.candidate.outputs.url }}",
                            "CANARY_BEARER_TOKEN": "${{ secrets.CANARY_BEARER_TOKEN }}"}
    assert check["run"] == ('python3 scripts/smoke.py "$CANDIDATE_URL" --expect-sha "$GITHUB_SHA"'
                            ' --wait "$READY_WAIT_SECONDS" --chat'), "the one chat round trip of a deploy (D-30)"
    assert step(MOVE)["env"] == {"REVISION": "${{ steps.candidate.outputs.revision }}"}
    assert step(TAG)["id"] == "candidate"
    assert int(workflow_env()["READY_WAIT_SECONDS"]) >= 240, "at least the startup probe's 240 s"


def test_keeping_traffic_names_the_revisions_that_serve_it_with_their_shares(tmp_path):
    cloud_run = CloudRun(tmp_path, revisions=["rev-a", "rev-b"], traffic=[
        {"revisionName": "rev-a", "percent": 60},
        {"latestRevision": True, "percent": 40},
        {"revisionName": "rev-a", "tag": "old"},
    ])
    result = run_step(KEEP, cwd=REPO_ROOT, tools=cloud_run.tools, env=cloud_run.env)
    assert result.returncode == 0, result.stderr
    assert cloud_run.calls[-1][:4] == ["run", "services", "update-traffic", "coursematch-api"]
    assert "--to-revisions=rev-a=60,rev-b=40" in cloud_run.calls[-1]
    assert not any(target.get("latestRevision") for target in cloud_run.traffic)


def test_a_service_that_serves_nothing_stops_the_deploy(tmp_path):
    cloud_run = CloudRun(tmp_path, revisions=["rev-a"], traffic=[{"revisionName": "rev-a", "tag": "only"}])
    result = run_step(KEEP, cwd=REPO_ROOT, tools=cloud_run.tools, env=cloud_run.env)
    assert result.returncode == 1 and "No revision of coursematch-api serves traffic" in result.stdout
    assert len(cloud_run.calls) == 1, "nothing was changed"


def test_a_new_revision_that_already_has_traffic_stops_the_deploy_untagged(tmp_path, cloud_run):
    """If traffic was not kept (on "latest", the deploy hands it all to the new revision), the job stops."""
    deploy = run_bash(rendered(DEPLOY), cwd=REPO_ROOT, tools=cloud_run.tools, env=cloud_run.env)
    assert deploy.returncode == 0
    github_output = tmp_path / "github_output"
    github_output.write_text("")

    result = run_step(TAG, cwd=REPO_ROOT, tools=cloud_run.tools,
                      env={**cloud_run.env, "GITHUB_OUTPUT": str(github_output)})

    assert result.returncode == 1
    assert f"The new revision {cloud_run.latest} already serves 100% of traffic" in result.stdout
    assert not any("--update-tags" in " ".join(call) for call in cloud_run.calls)
    assert github_output.read_text() == ""


def check_service_url(tmp_path: Path, cloud_run: CloudRun, serving_commit: str
                      ) -> tuple[subprocess.CompletedProcess[str], Path, str]:
    """CHECK_SERVICE against a service URL that answers ready on `serving_commit`."""
    tools = cloud_run.tools
    python3_shim(tools)
    summary = tmp_path / "summary.md"
    summary.write_text("")
    with ScriptedApi(healthy_routes(serving_commit)) as api:
        state = json.loads(cloud_run.state_file.read_text())
        state["url"] = api.url
        cloud_run.state_file.write_text(json.dumps(state))
        result = run_step(CHECK_SERVICE, cwd=REPO_ROOT, tools=tools,
                          env={**cloud_run.env, "GITHUB_STEP_SUMMARY": str(summary), "SERVICE_WAIT_SECONDS": "0.2"})
    return result, summary, api.url


def test_after_moving_traffic_the_service_url_must_serve_the_commit(tmp_path, cloud_run):
    result, summary, url = check_service_url(tmp_path, cloud_run, COMMIT)
    assert result.returncode == 0, result.stdout + result.stderr
    assert summary.read_text() == f"### Deployed {COMMIT} to {url}\n"


def test_a_service_url_that_serves_another_commit_fails_the_run(tmp_path, cloud_run):
    """B-48: after the move, an older commit answering (another deploy's, or a rollback) is a failure."""
    result, summary, _ = check_service_url(tmp_path, cloud_run, "fedcba9876543210fedcba9876543210fedcba98")
    assert result.returncode == 1, result.stdout + result.stderr
    assert "FAIL readyz: not ready after 0.2 s: ready, but on commit 'fedcba98" in result.stdout
    assert summary.read_text() == "", "no 'Deployed' line for a commit that does not serve"
    assert int(workflow_env()["SERVICE_WAIT_SECONDS"]) >= 60


# ── What the workflow never does ───────────────────────────────────
def test_it_never_migrates_and_never_points_a_probe_at_readiness():
    """Migrations go out by hand first (alembic/README.md); /readyz and /health/data are for the
    gate and the uptime check, never a Cloud Run probe (trap 12)."""
    scripts = "\n".join(s.get("run", "") for s in steps())
    assert not re.search(r"alembic|migrat", scripts)
    assert not re.search(r"--(startup|liveness)-probe", scripts)


def test_the_traffic_steps_hold_no_secret_but_the_canary_token_and_the_worker_ping_url_stays_off_cloud_run():
    for name in (KEEP, TAG, MOVE, CHECK_SERVICE, LOCKED_PACKAGES, IMAGE_COMMIT):
        assert "secrets." not in json.dumps(step(name)), name
    check = step(CHECK_NEW)
    assert "secrets." not in check["run"], "the token reaches smoke.py through its environment, never its arguments"
    assert {name: value for name, value in check["env"].items() if "secrets." in value} == {
        "CANARY_BEARER_TOKEN": "${{ secrets.CANARY_BEARER_TOKEN }}"}
    assert "OPS_PING_URL" not in WORKFLOW.read_text(), "the dead-man's switch belongs to the worker only"


def test_the_api_is_deployed_only_from_here():
    """B-43: ./deploy.sh no longer has an API path that sets other Cloud Run settings."""
    deploy_sh = (REPO_ROOT / "deploy.sh").read_text()
    assert "gcloud run deploy" not in deploy_sh and "gcloud builds submit" not in deploy_sh
