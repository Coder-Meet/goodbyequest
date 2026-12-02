# Chat agent evaluation

A measure of how well the chat agent answers, for comparing one prompt, model
or tool change with another. It is not a test: it asks the real agent, so every
run costs Vertex AI calls and reads a real database, and nothing runs it
automatically (pytest does not collect `evals/`, and CI never calls it). The
deterministic tests in `tests/` are what gate a deploy.

## What is here

| File | What it is |
|---|---|
| `cases.json` | The pinned case set: 106 prompts with the tools the agent should reach for and the words a right answer contains. `{term}` and `{term_label}` are filled from `supported_terms` at run time, so no case goes stale with the calendar. |
| `run.py` | The runner. It grades each answer without a model (expected tool called, expected words present, agent finished), records errors as errors rather than as zero scores, stops at a spend cap, and writes one dated result file per run. |
| `results/` | One JSON file per run, named by its UTC start time and case set version (`-2`, `-3`, ... for runs that start in the same second). A file is never overwritten. Commit the ones worth keeping. |

The cases were ported from the scripts that used to sit in `tests/`
(`ai_test_cases*.json`, `test_rag_comprehensive.py`). Those scripts could not
fail, overwrote their own results and hard-coded term codes (audit B-56); they
are gone.

## Running it (the owner's call, each time)

The live run is built on two interfaces of the rework that are not merged yet:
`run_agent` (WP-10) and `get_default_term` (WP-03). Until both are in, `--live`
stops with an ImportError.

Agent tools write to the database, so the runner refuses a database that is
neither read-only nor reached only through `localhost`, `127.0.0.1` or `::1`.
Every host libpq may use counts: the URL's, and any `host` or `hostaddr` in
its query. A URL with no host, a socket directory or a `service` is refused
too, since libpq would then pick the server itself. A URL that is local by
these rules is not even asked; any other is asked once, read-only, whether it
is read-only. All of this happens before the agent loads. Use a local copy of
the catalogue (the local stack the backend notes describe) or a read-only
role.

```bash
python -m evals.run                      # checks the case set, asks nothing, exits 2
python -m evals.run --live --only course-details-prerequisites-1 --max-spend-usd 0.10   # one case
python -m evals.run --live               # every case, threshold 0.8, at most $2.00
```

Several cases were written for one term in the old scripts and now run in
the default term: the Quest categories (`quest-*`) and two program cases
(`next-course-recommendation-tool-verified-*`, `breadth-category-course-finding-*`)
were on Spring 2026 (1265); `offerings-future-terms-*` named Fall 2026
(1269), Spring 2026 and Winter 2027; `future-offering-lookup-*` Spring 2026
and Winter 2027; `exam-schedules-locations-*` Winter 2026 (1261);
`complex-multi-step-reasoning-*` Spring and Fall 2025; and the outline cases
(`course-outline-structured-lookup-*`, `outline-schedule-cross-reference-*`)
Winter 2026. On the first run, check whether a failure in these categories
comes from missing data in the default term (no sections, outlines or exams
loaded) before reading it as the agent's fault; if so, record it with the
baseline rather than changing the case set.

Exit codes: 0 pass rate at or above the threshold; 1 below it; 2 refused; 3
incomplete (a case raised, or the spend cap stopped the run), which makes the
result not comparable with another.

## Changing the case set

Change `cases.json` and its `version` in the same commit. Results from
different versions, or with a different `sha256` in their `case_set`, are not
comparable. `tests/test_evals.py` checks that the set loads, that every
expected tool exists, and that every prompt can be filled in.
