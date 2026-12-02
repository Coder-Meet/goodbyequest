# Fixtures for the UW client tests

No file here holds a real key, a real address or anything fetched with a key.

| File | What it is |
|---|---|
| `api_keys_real_format.txt` | The registration-response format the loader also accepts (a header, then `email,{json}` per line) with five fake 32-character keys and `example.edu` addresses. |
| `api_keys_mangled.txt` | The same file after the deploy step used until 2026-11-19 (`echo "${{ secrets.API_KEYS_TXT }}" > api_keys.txt`): produced by running that exact `echo` in bash, which strips every double quote. Production loaded 0 keys from this shape. |
| `project_root/` | What `PROJECT_ROOT` points at during these tests: a folder with no `api_keys.txt`, so no real key file can be loaded. |
| `courses_1271_CS.json`, `courses_1271_CM.json`, `courses_1261_CS.json` | **Constructed**, not recorded: `/v3/Courses/{term}/{subject}` lists with the fields the client reads (`courseId`, `courseOfferNumber`, `catalogNumber`) plus `termCode`, `subjectCode` and `title`, using the field names the sync reads in `opendataapi.py`. The ids match the recorded ClassSchedules fixtures in `tests/fixtures/uw_class_schedules/`: CS 687 and CM 730 share course id `000626` as offers 1 and 2 (`1271_000626_CS687_CM730.json`). The 1261 list leaves out CS 687 so a test can show that one term's list never answers for another. |

The ClassSchedules bodies come from `tests/fixtures/uw_class_schedules/` (recorded on 2026-11-19, owned by the test-harness package) and are read, never copied.
