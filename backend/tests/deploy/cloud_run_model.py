"""A stand-in `gcloud` for the deploy workflow's steps: a Cloud Run service kept in a JSON file.

It models the rules the workflow relies on, as Cloud Run documents them:

- traffic is a list of targets, each either `latestRevision: true` (it follows every new
  revision) or a `revisionName` (it stays with that revision);
- `gcloud run deploy` creates a revision and changes no target: a target on "latest" now
  serves the new revision, a named target keeps serving its own;
- `update-traffic --to-revisions=A=60,B=40` replaces the percentages with named targets,
  keeping tag-only targets; `--update-tags=T=R` gives revision R the tag T (and its URL),
  taking T off any other revision.

`describe --format=json` prints the service with `status.traffic` resolved, as gcloud does:
every target names its revision, and tagged targets carry their URL. Every call is appended
to the log as one JSON array of its arguments.
"""

import json
from pathlib import Path
from typing import Any

from tests.deploy.support import write_tool

SERVICE_URL = "https://coursematch-api-abc123-uc.a.run.app"

GCLOUD = r'''
import json, os, sys
from pathlib import Path

state_file = Path(os.environ["CLOUD_RUN_STATE"])
args = sys.argv[1:]
with open(os.environ["CLOUD_RUN_LOG"], "a") as log:
    log.write(json.dumps(args) + "\n")
state = json.loads(state_file.read_text())
flags = dict(a.split("=", 1) for a in args if a.startswith("--") and "=" in a)

def resolved():
    traffic = []
    for target in state["traffic"]:
        entry = dict(target)
        if entry.pop("latestRevision", False):
            entry["latestRevision"] = True
            entry["revisionName"] = state["revisions"][-1]
        if "tag" in entry:
            entry["url"] = "https://%s---coursematch-api-abc123-uc.a.run.app" % entry["tag"]
        traffic.append(entry)
    return {"status": {"url": state["url"], "latestCreatedRevisionName": state["revisions"][-1], "traffic": traffic}}

if args[:3] == ["run", "services", "describe"]:
    if flags.get("--format") == "json":
        print(json.dumps(resolved()))
    elif flags.get("--format") == "value(status.url)":
        print(state["url"])
    else:
        sys.exit("unexpected describe format: %r" % flags.get("--format"))
elif args[:3] == ["run", "services", "update-traffic"]:
    if "--to-revisions" in flags:
        tags_only = [t for t in state["traffic"] if "tag" in t and not t.get("percent")]
        named = [{"revisionName": r, "percent": int(p)}
                 for r, p in (pair.split("=") for pair in flags["--to-revisions"].split(","))]
        state["traffic"] = named + tags_only
    if "--update-tags" in flags:
        tag, revision = flags["--update-tags"].split("=")
        state["traffic"] = [t for t in state["traffic"] if t.get("tag") != tag]
        state["traffic"].append({"revisionName": revision, "tag": tag})
elif args[:2] == ["run", "deploy"]:
    state["revisions"].append("coursematch-api-%05d-new" % (len(state["revisions"]) + 1))
else:
    sys.exit("unexpected gcloud call: %r" % args)
state_file.write_text(json.dumps(state))
'''


class CloudRun:
    """The service's state and the calls made to it, for one test."""

    def __init__(self, directory: Path, *, revisions: list[str], traffic: list[dict[str, Any]]) -> None:
        self.tools = directory / "bin"
        self.state_file = directory / "cloud_run.json"
        self.log_file = directory / "gcloud.log"
        self.state_file.write_text(json.dumps({"url": SERVICE_URL, "revisions": revisions, "traffic": traffic}))
        self.log_file.write_text("")
        write_tool(self.tools, "gcloud", GCLOUD)

    @property
    def env(self) -> dict[str, str]:
        return {"CLOUD_RUN_STATE": str(self.state_file), "CLOUD_RUN_LOG": str(self.log_file)}

    @property
    def calls(self) -> list[list[str]]:
        return [json.loads(line) for line in self.log_file.read_text().splitlines()]

    @property
    def traffic(self) -> list[dict[str, Any]]:
        return json.loads(self.state_file.read_text())["traffic"]

    @property
    def latest(self) -> str:
        return json.loads(self.state_file.read_text())["revisions"][-1]

    def percent_of(self, revision: str) -> int:
        """The share of traffic `revision` serves, with "latest" resolved."""
        latest = self.latest
        return sum(
            target.get("percent", 0) for target in self.traffic
            if target.get("revisionName") == revision or (target.get("latestRevision") and revision == latest)
        )
