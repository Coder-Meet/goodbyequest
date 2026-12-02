# Recorded API responses

Responses from production's public routes, recorded on 2026-11-19: 45 GET
requests sent one at a time with a 300 ms pause. In the public repository
every review text (`course_comment`, `prof_comment`) is replaced by an
invented sentence. `_request-log.json` lists, for each
file, the method, path, status, size and timing of the request that produced
it. They hold catalogue data only: courses, sections, public ratings and
professor names, no user data and no keys. (`health.json` shows the key pool's
counters, not keys.)

They are the shared examples of the API contract (audit B-47):
`tests/contract/test_recorded_responses.py` validates each against the
response model of the route that serves its path; the frontend's tests are
meant to read the same files.

When a response model changes on purpose, the recordings that no longer fit
are recorded again and replaced together with their log entry: read-only GETs
against production (the owner's call), or against the local stack once it
runs the new code. Apart from the review texts, a recording is never edited by hand.
