# Data sources

Where each kind of data CourseMatch serves comes from, how it gets into the database, how often, and what reads it. The rule behind all of it: nothing raw goes into a model's prompt. Data is ingested, normalised and stored; the chat agent reaches it through tools that return small slices, and treats what they return as data.

## At a glance

| Source | What it gives | How it gets in | When | Lands in |
|---|---|---|---|---|
| UW OpenData `Subjects`, `Courses`, `Terms` | the catalogue, and the terms each course is listed in | job `catalog-sync` (`catalog-history` for ten years, by hand) | daily | `subjects`, `courses`, `course_availability`, in one transaction |
| UW OpenData `ClassSchedules` | sections: components, meetings, rooms, instructors, seats | job `sync-sections`, job `warm-cache`, and on demand from the API | daily, every 3 hours by day, and when a page asks for sections older than 120 s | `sections` |
| UW OpenData `ClassSchedules`, past terms | offering history | job `schedule-history`, by hand | once, then as wanted | `sections` (never pruned) |
| UW OpenData `ImportantDates` | term dates and deadlines | job `important-dates` | daily | `important_dates` |
| UW OpenData `ExamSchedules` | final exams | live, from the agent's exam tool | per question | not stored (an earlier load sits in `exam_schedules`, below) |
| UWFlow (GraphQL) | course ratings, professors, the newest reviews with a comment | job `uwflow` | monthly | `course_ratings`, `professors`, `course_professors`, `reviews` |
| Vertex AI embeddings | vectors for semantic search | job `embeddings`, only for text that changed | daily | `courses.description_embedding` with `courses.embedding_hash`; `reviews.comment_embedding` |
| Derived from the catalogue | full-text vectors; the prerequisite graph | jobs `search-vectors` and `course-graph` | daily | `courses.search_vector`, `course_graph` |
| Academic calendar (Kuali) | course credits | `coursematch/pipeline/scrapers/calendar.py`, by hand (decision D-69) | once a year | `courses.credits` |
| Academic calendar (Kuali) | regulations; programs and their requirements | `coursematch/pipeline/scrapers/regulations.py`; `coursematch/pipeline/normalize_programs.py` from stored program records | by hand | `regulations`, `regulation_sections`; `programs`, `requirement_groups`, `requirement_courses`, `study_work_sequences` |
| Course outlines (outline.uwaterloo.ca) | syllabi: assessments, topics, policies | `coursematch/pipeline/scrapers/parse_outlines.py` from downloaded pages; `coursematch/pipeline/tree_indexer.py` builds their trees | by hand | `course_outlines`, `course_outline_meetings`, `course_outline_text_sections`, `doc_trees`, `doc_tree_nodes` |
| Odyssey (projected offerings) | which future terms a course is expected in | `coursematch/pipeline/scrapers/future_offerings.py` | by hand | `course_future_offerings` |
| Quest class search | instructors and rooms when OpenData lacks them; a term's sections when OpenData has none | loaded once by hand; that tooling is not part of this repository | by hand | `quest_sections_raw`; then `sections.instructor` and `sections.room`, new `course_professors` links, and `sections` rows |
| Google Distance Matrix | walking times between buildings | `coursematch/pipeline/update_walking_matrix.py` (needs `GOOGLE_MAPS_API_KEY`) | by hand | `walking_times.json`, in git and in the image |

Scheduled jobs run on the worker VM from `worker/crontab` (times in docs/OPERATIONS.md, "Job runs"); each is recorded in `job_runs`, and `GET /health/data` reports it stale after twice its interval or when its content checks fail (`docs/RUNBOOK.md` section 4). The hand-run tools are recorded nowhere: whoever runs one checks its result.

## UW OpenData API v3

- **Access.** `https://openapi.data.uwaterloo.ca/v3/`, an API key per request in `x-api-key`. The client (`coursematch/api/uw_api_pool.py`) holds a pool of keys from `api_keys.txt` (docs/OPERATIONS.md, "Adding or replacing UW API keys"), a process-wide rate budget, a circuit breaker, a short cache and a cache of 404s. Every call returns a `UwResult` with a status (`ok`, `not_found`, `rate_limited`, `auth`, `error`), so a UW outage is never mistaken for "no sections", and takes a `Deadline` so a slow UW cannot hold a page.
- **Course ids.** `ClassSchedules` is keyed by UW's numeric course id (`004392` for CS 341), not by subject and number. `resolve_course(subject, catalog, term)` finds it from the term's `Courses` list, with the offer number that tells two cross-listed courses apart; each class is filed under the listing of its own `courseOfferNumber`.
- **The canonical section row.** `coursematch/domain/sections.py` parses a class into one row: `component` and `section_number` (shown as `section_code`, `LEC 001`), canonical day letters (`coursematch/domain/days.py`), the first meeting's times plus every meeting in `meetings`, room, instructor, seats and `seats_updated_at`.
- **Writers.** The UW writers of this tree write through `upsert_sections`: `sync-sections`, `warm-cache`, `schedule-history` and the API's on-demand refresh. All but `schedule-history` mark a class UW no longer lists with `removed_at` (`mark_removed`) instead of deleting it; `schedule-history` marks nothing. The other writers do not use the shared upsert. The wave-0 sync (`sync_live_schedule` in `coursematch/pipeline/scrapers/opendataapi.py`, run by the command `sync-sections-all-terms` of `worker/cron_jobs.py`) and the hotfix shim at the end of `coursematch/api/courses.py` write with wave 0's statement (`coursematch/domain/section_parser.py`), and the sync still deletes the rows UW stopped listing. Nothing in this tree runs either: they stay for `tests/hotfix` until they are retired, but production's worker runs the sync nightly until step 12 releases the new one. `tests/test_section_writers.py` lists every writer.
- **Reads of removed classes.** The course pages (`coursematch/api/courses.py`), the watchlist listing, the section checks in `coursematch/api/schedules.py` (`_section_in_term` for adding a section to a schedule, apply-changes and adding a watch; `_lookup_section_meta` for the assistant's proposal cards), the agent's section searches (`sql_course_lookup`, `sql_schedule_search`, `find_breadth_course_offered`) and its offering history (`course_offering_pattern`), `/health/data`'s checks and the jobs' own counts leave rows with `removed_at` out, and the check for a missing tutorial or lab counts only the classes UW still lists. Offering history still takes a term with only removed rows as one that has schedule data: the term was synced. A schedule's own rows read their section's dates whether or not UW still lists it.
- **Freshness.** The nightly `sync-sections` rewrites each active term in one transaction, and writes nothing when the fetch looks wrong (most courses failing, an empty list). `warm-cache` refreshes seats course by course every three hours from 7:50 to 22:50 Waterloo time (the database sleeps between uses, and an hourly run kept it awake for little). Between them, a course page whose sections of an active term are older than `STALENESS_THRESHOLD_SECONDS` (120) refreshes that course first, one refresh per listing at a time. An inactive term's sections are served as stored: the API routes, the scheduled jobs (`sync-sections` and `warm-cache` run for active terms only and refuse an inactive `--term`) and the agent's tools (below) never fetch them. The one exception is `schedule-history`, run by hand: it fetches past terms from UW, inactive ones included (by default every term UW has a schedule for from ten years back up to its current term, at most 30; or the terms given with `--term`, which may be any), and upserts them without marking any section removed.
- **Terms.** Which terms are offered, and which is the default, is the `supported_terms` table (docs/OPERATIONS.md, "Term rollover"). UW's own term list is used only by jobs: `catalog-sync` and `catalog-history` read the course list of each term it has in their years, and `schedule-history` finds the past terms with a schedule.
- **Recordings.** Tests play back real responses: `tests/fixtures/uw_class_schedules/` (ClassSchedules: one and two meetings, cross-listed, null instructor, a 404) and `tests/uw_client/fixtures/` (Courses lists).

## UWFlow

UWFlow (`uwflow.com`) is a student-run site without a published API; its front end queries a GraphQL endpoint, which `coursematch/pipeline/scrapers/uwflow.py` uses. The monthly job (`coursematch/pipeline/full_uwflow_sync.py`) looks each catalogue course up on its own and writes it in its own transaction: the rating counts, the professors who taught it, and its newest 20 reviews that have a comment (decision D-33). It fails the run, so the job exits non-zero, when the catalogue is empty, when UWFlow answers with GraphQL errors (the query no longer fits), or when too many lookups fail or too few courses are found. A review whose text changed loses its vector until the next embeddings run.

## Embeddings, search vectors and the prerequisite graph

- **Embeddings** (`coursematch/pipeline/embedder.py`): `text-embedding-005`, 768 dimensions, from each course's title and description. The hash of that text and the model is stored in `courses.embedding_hash`, so a course is embedded again only when its text changes; a course that lost its description loses its vector. `--plan` counts what a run would embed without calling the model.
- **Search vectors**: PostgreSQL full-text vectors on `courses`, refreshed for rows whose text drifted.
- **The prerequisite graph** (`coursematch/database/graph.py`): UW's requirement sentence (`courses.prereqs_text`, or UWFlow's fields when the catalogue has none) parsed into groups: "CS 240 or 240E; one of CS 245, 245E, SE 212" is two groups, each met by any one of its courses. `course_graph` stores one row per course in a group, keyed by source, target, relationship and group, and is rebuilt nightly.

## What reads it

- **The API routes** read `courses`, `sections`, `course_ratings`, `professors` and `supported_terms` for the catalogue and course pages; schedules and the watchlist read `sections` for times, conflicts and seats; `walking_times.json` gives commute warnings (`coursematch/database/campus_graph.py`).
- **The chat agent's tools** (`coursematch/rag/tools.py`) read every table above: semantic and SQL course search, reviews and professors, sections and the live UW lookups, offering history, the prerequisite graph, programs and their co-op sequences, regulations, outlines, important dates, projected offerings, Quest rows and walking times. A tool about one term uses the turn's term when the model leaves `term` out, and refuses a term the turn does not list (AGENTS.md, "Chat"): in chat, the student's term and the other active terms; in Schedule AI, the schedule's term and the other active terms. The live UW tools ask UW about an active term only; a finished schedule's term is answered from stored data. Each tool says which term it answered for, and wraps free text from the sources in `<retrieved>` blocks so the model treats it as data.
- **The watchlist poller** reads seats live from UW (uncached), never from the database, for each armed watch.

## Not working as committed

These modules are in the tree but cannot run: they import a top-level `pipeline` package that no longer exists. Their data was loaded once by earlier code and is read as it stands.

- `coursematch/pipeline/scrapers/programs.py` (the calendar's programs; `normalize_programs.py` still rebuilds the requirement tables from the stored program records);
- `parse_outlines.py` (parses outline pages already downloaded);
- `coursematch/pipeline/scrapers/availability_checker.py`, `notification_sender.py`, `schedule_worker.py`, `discovery.py` and `base.py` (an earlier seat-alert design, replaced by the watchlist poller; its `availability_*` tables are not written).

RateMyProfessors ratings on `professors` are the exception: `coursematch/pipeline/full_ratemyprof_sync.py` imports and runs (it uses `RateMyProfScraper` from `coursematch/pipeline/scrapers/ratemyprof.py` through the app's own packages); only `ratemyprof.py`'s own `__main__` block imports the missing `pipeline` package. No job, crontab line or registry entry runs the sync, so the stored ratings stay as an earlier run left them.

`exam_schedules` holds an earlier load of final exams that no current job refreshes. The agent still reads it through `sql_exam_schedule_search` and answers with those stored dates; its live exam tool (`live_exam_api_lookup`) asks UW instead, for an active term.

## Not built

Planned once and never ingested: the faculties' suggested course sequences and new-course announcements, the final examination schedule site, the `classes.uwaterloo.ca` HTML schedule, the yearly uCalendar subject pages, and OpenData's campus locations (the `campus_locations` table exists, but nothing writes or reads it; building names come from `BUILDING_NAMES` in `coursematch/database/campus_graph.py`, and distances from the walking matrix). A new source follows the pattern above: a job function that fetches, parses, checks and writes in one transaction, registered in `coursematch/ops/registry.py` and run by `worker/cron_jobs.py`, with recorded responses for its tests.

## Attribution

Walking times (`walking_times.json`, built by `scripts/build_walking_matrix.py`) use map data © OpenStreetMap contributors, available under the Open Database License (https://www.openstreetmap.org/copyright), routed with the FOSSGIS foot-routing service at routing.openstreetmap.de.
