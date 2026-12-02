"""H6: the key file keeps its lines, the build refuses a short key pool or a broken import,
and dependencies install from a lock when one exists."""

import os
import re
import stat
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "deploy.yml"
DOCKERFILE = REPO_ROOT / "Dockerfile"
COUNT_KEYS = REPO_ROOT / "scripts" / "count_keys.py"
FREEZE = REPO_ROOT / "scripts" / "freeze_from_image.sh"


def steps() -> list[dict]:
    return yaml.safe_load(WORKFLOW.read_text())["jobs"]["deploy"]["steps"]


def step(name_part: str) -> dict:
    """The one step whose name is `name_part`, or failing that the one whose name contains it."""
    matches = [s for s in steps() if name_part.lower() == s.get("name", "").lower()]
    matches = matches or [s for s in steps() if name_part.lower() in s.get("name", "").lower()]
    assert len(matches) == 1, f"expected one step matching {name_part!r}, found {[s.get('name') for s in matches]}"
    return matches[0]


def index_of(name_part: str) -> int:
    return steps().index(step(name_part))


def fake_keys_secret(n: int = 116) -> tuple[str, list[str]]:
    """A secret in the real file's shape: a header, then email,{json with the key} per line."""
    keys = [f"{i:04d}" + "K" * 28 for i in range(n)]
    lines = ["email,response"] + [
        f'student{i}@example.edu,{{"message":"Registration successful, your API key is {key}",'
        f'"level":"Information","seeAlso":null}}'
        for i, key in enumerate(keys)
    ]
    return "\n".join(lines), keys


def count_keys(project_root: Path, minimum: int = 50) -> subprocess.CompletedProcess:
    env = dict(os.environ, PROJECT_ROOT=str(project_root), UW_API_KEY="a-key-from-the-environment")
    return subprocess.run([sys.executable, str(COUNT_KEYS), "--min", str(minimum)],
                          cwd=project_root, env=env, capture_output=True, text=True, timeout=120)


def run_bash(script: str, cwd: Path, **env) -> subprocess.CompletedProcess:
    return subprocess.run(["bash", "-eo", "pipefail", "-c", script], cwd=cwd,
                          env=dict(os.environ, **env), capture_output=True, text=True, timeout=60)


# ── The key file ───────────────────────────────────────────────────

def test_the_inject_step_writes_one_key_per_line_and_the_loader_reads_them_all(tmp_path):
    secret, keys = fake_keys_secret()
    inject = step("Inject secrets")
    assert inject["env"] == {"API_KEYS_TXT": "${{ secrets.API_KEYS_TXT }}"}

    result = run_bash(inject["run"], tmp_path, API_KEYS_TXT=secret)  # the step's script, exactly as written

    assert result.returncode == 0, result.stderr
    written = (tmp_path / "api_keys.txt").read_text()
    assert written.rstrip("\n") == secret, "the file is the secret, byte for byte"
    assert len(written.splitlines()) == 117
    counted = count_keys(tmp_path)
    assert counted.returncode == 0, counted.stderr
    assert "loaded from api_keys.txt: 116 " in counted.stdout
    assert not any(key in result.stdout + result.stderr for key in keys), "the step printed a key"


def test_the_old_step_really_did_lose_every_key(tmp_path):
    """What production has run since March: GitHub pastes the secret into the script text."""
    secret, _ = fake_keys_secret()
    old_step = 'echo "${{ secrets.API_KEYS_TXT }}" > api_keys.txt'.replace("${{ secrets.API_KEYS_TXT }}", secret)
    assert run_bash(old_step, tmp_path).returncode == 0
    counted = count_keys(tmp_path)
    assert counted.returncode == 1
    assert "loaded from api_keys.txt: 0 " in counted.stdout


def test_no_run_script_has_the_key_secret_pasted_into_it():
    for s in steps():
        assert "secrets.API_KEYS_TXT" not in s.get("run", ""), s.get("name")


# ── The key-count check ────────────────────────────────────────────

def test_count_keys_fails_below_the_minimum_and_prints_only_a_count(tmp_path):
    secret, keys = fake_keys_secret(49)
    (tmp_path / "api_keys.txt").write_text(secret + "\n")
    result = count_keys(tmp_path, minimum=50)
    assert result.returncode == 1
    assert "loaded from api_keys.txt: 49 (minimum 50)" in result.stdout
    assert "ERROR" in result.stderr
    output = result.stdout + result.stderr
    assert not any(key in output for key in keys), "a key was printed"
    assert "a-key-from-the-environment" not in output


def test_count_keys_passes_at_the_minimum_and_ignores_the_environment_key(tmp_path):
    secret, _ = fake_keys_secret(50)
    (tmp_path / "api_keys.txt").write_text(secret)
    result = count_keys(tmp_path, minimum=50)
    assert result.returncode == 0, result.stderr
    assert "loaded from api_keys.txt: 50 " in result.stdout, "UW_API_KEY from the environment is not counted"


def test_count_keys_fails_when_the_file_is_missing(tmp_path):
    result = count_keys(tmp_path)
    assert result.returncode == 1 and "loaded from api_keys.txt: 0 " in result.stdout


# ── The workflow ───────────────────────────────────────────────────

def test_checks_run_on_the_built_image_before_anything_is_pushed_or_deployed():
    order = [index_of("Inject secrets"), index_of("Build"), index_of("key count"),
             index_of("app imports"), index_of("Push"), index_of("Deploy to Cloud Run")]
    assert order == sorted(order) and len(set(order)) == len(order)

    build = step("Build")["run"]
    assert "docker build" in build and "docker push" not in build
    assert "docker push" in step("Push")["run"]

    image = "${{ env.REPO }}:${{ github.sha }}"
    key_check = step("key count")["run"]
    assert image in key_check and "scripts/count_keys.py --min 50" in key_check and "--network none" in key_check

    import_check = step("app imports")["run"]
    assert image in import_check and "--network none" in import_check
    imported = re.search(r'python -c "import ([^"]+)"', import_check).group(1)
    assert {name.strip() for name in imported.split(",")} >= {"main", "coursematch.rag.agent", "worker.cron_jobs"}
    assert "secrets." not in key_check + import_check, "the checks need no real secret"


def test_the_test_suite_runs_in_the_built_image_before_anything_is_pushed_or_deployed():
    image = "${{ env.REPO }}:${{ github.sha }}"
    tests = step("Run the tests in the image")
    run = tests["run"]
    assert image in run and "python -m pytest tests/hotfix" in run
    assert "--network none" in run, "the tests never need the network"
    assert "pip install" not in run, "pytest comes from the lock, not from the network at deploy time"
    assert run.index("rm -f api_keys.txt") < run.index("python -m pytest"), "no real key file while tests run"
    assert "secrets." not in run and "|| true" not in run and "continue-on-error" not in tests
    assert index_of("Build") < index_of("Run the tests in the image") < index_of("Push") < index_of("Deploy to Cloud Run")
    lock = (REPO_ROOT / "requirements.lock").read_text()
    assert re.search(r"^pytest==", lock, re.M) and re.search(r"^PyYAML==", lock, re.M)


def test_a_hanging_job_is_stopped_well_before_githubs_six_hour_default():
    job = yaml.safe_load(WORKFLOW.read_text())["jobs"]["deploy"]
    assert isinstance(job.get("timeout-minutes"), int) and 10 <= job["timeout-minutes"] <= 60


def test_the_image_contains_the_tests_it_is_asked_to_run():
    ignored = [line.strip() for line in (REPO_ROOT / ".dockerignore").read_text().splitlines()]
    assert not [line for line in ignored if re.fullmatch(r"(\*\*/)?/?tests?(/.*)?/?\*{0,2}", line) or line == "requirements.lock"]


def test_the_import_check_command_passes_on_this_checkout(tmp_path):
    """The same imports the workflow runs in the image, here with the test environment."""
    command = re.search(r'python -c "(import [^"]+)"', step("app imports")["run"]).group(1)
    env = dict(os.environ, DEPLOYMENT_ROLE="api", DATABASE_URL="postgresql://ci:ci@127.0.0.1:5432/ci",
               PYTHONPATH=str(REPO_ROOT))
    result = subprocess.run([sys.executable, "-c", command], cwd=tmp_path, env=env,  # no .env in tmp_path
                            capture_output=True, text=True, timeout=300)
    assert result.returncode == 0, result.stderr[-2000:]


def test_the_import_check_fails_on_a_broken_module(tmp_path):
    (tmp_path / "main.py").write_text("import time_typo_module\n")
    result = subprocess.run([sys.executable, "-c", "import main"], cwd=tmp_path,
                            env=dict(os.environ, PYTHONPATH=str(tmp_path)), capture_output=True, text=True)
    assert result.returncode != 0


def test_term_code_and_cloud_run_flags_are_unchanged():
    deploy = step("Deploy to Cloud Run")["run"]
    assert "TERM_CODE=1271" in deploy and "TERM_CODE=1265" not in deploy
    flags = set(re.findall(r"--[a-z][a-z-]*(?:=[^\s\\\"]*)?", deploy))
    assert flags == {
        "--project=${{", "--image=${{", "--region=${{", "--platform=managed", "--allow-unauthenticated",
        "--set-env-vars=", "--memory=2Gi", "--cpu=1", "--min-instances=1", "--max-instances=5",
        "--timeout=60", "--cpu-boost", "--quiet",
    }
    env_names = set(re.findall(r"^\s*([A-Z_]+)=", deploy, re.M))
    assert env_names == {"DEPLOYMENT_ROLE", "DATABASE_URL", "UW_API_KEY", "VERTEX_PROJECT_ID",
                         "CLERK_ISSUER", "RESEND_API_KEY", "FRONTEND_URL", "TERM_CODE"}
    assert "ENABLE_TEST_NOTIFY" not in WORKFLOW.read_text(), "the test endpoint is never enabled by the deploy"


# ── The Dockerfile ─────────────────────────────────────────────────

def dockerfile_install_command() -> str:
    text = DOCKERFILE.read_text().replace("\\\n", " ")
    runs = [line[4:].strip() for line in text.splitlines() if line.startswith("RUN ") and "requirements" in line]
    assert len(runs) == 1
    return runs[0]


def fake_tool(directory: Path, name: str, body: str) -> None:
    path = directory / name
    path.write_text("#!/usr/bin/env bash\n" + body)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


@pytest.mark.parametrize("lock_exists, expected", [(True, "requirements.lock"), (False, "requirements.txt")])
def test_dockerfile_installs_from_the_lock_when_it_exists(tmp_path, lock_exists, expected):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fake_tool(bin_dir, "pip", 'echo "$@" >> "$PIP_LOG"\n')
    (tmp_path / "requirements.txt").write_text("fastapi>=0.110.0\n")
    if lock_exists:
        (tmp_path / "requirements.lock").write_text("fastapi==0.115.0\n")
    log = tmp_path / "pip.log"

    result = subprocess.run(["sh", "-c", dockerfile_install_command()], cwd=tmp_path, capture_output=True, text=True,
                            env=dict(os.environ, PATH=f"{bin_dir}:{os.environ['PATH']}", PIP_LOG=str(log)))

    assert result.returncode == 0, result.stderr
    assert log.read_text().split() == ["install", "--no-cache-dir", "-r", expected]


def test_dockerfile_copies_the_lock_only_if_present_and_before_the_install():
    lines = DOCKERFILE.read_text().splitlines()
    copy = next(i for i, line in enumerate(lines) if line.startswith("COPY requirements.txt"))
    assert "requirements.loc[k]" in lines[copy], "an optional COPY: the build must work before the lock exists"
    install = next(i for i, line in enumerate(lines) if line.startswith("RUN if [ -f requirements.lock ]"))
    assert copy < install < lines.index("COPY . .")
    ignored = (REPO_ROOT / ".dockerignore").read_text().splitlines()
    assert "requirements.lock" not in ignored and "api_keys.txt" not in ignored and "scripts/" not in ignored


def test_the_repo_ships_no_lock_made_from_a_local_virtualenv():
    """requirements.lock must come from the deployed image (scripts/freeze_from_image.sh), never from here."""
    lock = REPO_ROOT / "requirements.lock"
    if lock.exists():
        assert "Generated by scripts/freeze_from_image.sh" in lock.read_text()


# ── freeze_from_image.sh (Docker replaced by a stub; no container is run) ──

FREEZE_OUTPUT = "\n".join(
    ["fastapi==0.115.0", "SQLAlchemy==2.0.40", "langgraph==1.0.2", "langchain-core==1.0.1"]
    + [f"package-{i}==1.{i}.0" for i in range(30)]
)


def run_freeze(tmp_path: Path, docker_body: str, *args: str) -> subprocess.CompletedProcess:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    fake_tool(bin_dir, "docker", docker_body)
    env = dict(os.environ, PATH=f"{bin_dir}:{os.environ['PATH']}", DOCKER_LOG=str(tmp_path / "docker.log"),
               FREEZE_OUTPUT=FREEZE_OUTPUT)
    return subprocess.run(["bash", str(FREEZE), *args], cwd=tmp_path, env=env, capture_output=True, text=True, timeout=60)


GOOD_DOCKER = '''echo "$@" >> "$DOCKER_LOG"
case "$*" in
  *"pip freeze"*) echo "$FREEZE_OUTPUT" ;;
  *) echo "3.11.9" ;;
esac
'''


def test_freeze_script_is_valid_bash_and_executable():
    assert subprocess.run(["bash", "-n", str(FREEZE)], capture_output=True).returncode == 0
    assert os.access(FREEZE, os.X_OK)
    assert "set -euo pipefail" in FREEZE.read_text()


def test_freeze_writes_the_lock_from_pip_freeze_inside_the_given_image(tmp_path):
    out = tmp_path / "requirements.lock"
    image = "us-central1-docker.pkg.dev/example/api:abc123"
    result = run_freeze(tmp_path, GOOD_DOCKER, image, str(out))

    assert result.returncode == 0, result.stderr
    lock = out.read_text()
    assert f"#   image:  {image}" in lock and "#   python: 3.11.9" in lock
    pins = [line for line in lock.splitlines() if line and not line.startswith("#")]
    assert pins == FREEZE_OUTPUT.splitlines()
    calls = (tmp_path / "docker.log").read_text().splitlines()
    assert len(calls) == 2 and all(image in call and "--network none" in call and "--rm" in call for call in calls)
    assert "-m pip freeze" in calls[1]
    assert "34 pinned packages" in result.stdout


def test_freeze_refuses_to_write_when_docker_fails(tmp_path):
    out = tmp_path / "requirements.lock"
    out.write_text("# previous lock\nfastapi==0.1.0\n")
    result = run_freeze(tmp_path, 'echo "pull access denied" >&2\nexit 125\n', "example/api:abc", str(out))
    assert result.returncode != 0
    assert out.read_text() == "# previous lock\nfastapi==0.1.0\n", "a failed run must not damage the existing lock"


def test_freeze_refuses_an_image_that_is_not_the_api(tmp_path):
    out = tmp_path / "requirements.lock"
    body = 'case "$*" in *"pip freeze"*) for i in $(seq 1 30); do echo "other-$i==1.0"; done ;; *) echo "3.11.9" ;; esac\n'
    result = run_freeze(tmp_path, body, "example/other:abc", str(out))
    assert result.returncode == 1 and "fastapi" in result.stderr and not out.exists()

    few = 'case "$*" in *"pip freeze"*) echo "fastapi==1.0" ;; *) echo "3.11.9" ;; esac\n'
    result = run_freeze(tmp_path, few, "example/api:abc", str(out))
    assert result.returncode == 1 and "only 1 pinned" in result.stderr and not out.exists()


def test_freeze_needs_an_image_argument(tmp_path):
    result = run_freeze(tmp_path, GOOD_DOCKER)
    assert result.returncode == 2 and "usage:" in result.stderr
    assert not (tmp_path / "docker.log").exists(), "Docker was not called"
