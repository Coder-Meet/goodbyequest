# GoodbyeQuest

A course planner for University of Waterloo students, live at [goodbyequest.com](https://www.goodbyequest.com):

- **Course explorer** with live seat counts, ratings, prerequisites and past offerings.
- **Schedule builder** that flags clashes and shows the walk between back-to-back classes.
- **Seat alerts** by e-mail when a full section opens up.
- **AI course advisor** that answers from the catalogue, ratings, course outlines and the academic calendar, and can edit a schedule for you.

This repository holds the whole app:

| Folder | What it is | Stack |
|---|---|---|
| [`frontend/`](frontend) | The web app | React 18, TypeScript, Vite, Tailwind with shadcn/ui, TanStack Query, Clerk sign-in |
| [`backend/`](backend) | The API, the background worker and the data jobs | Python 3.11, FastAPI, PostgreSQL with pgvector, SQLAlchemy and Alembic, LangGraph with Gemini on Vertex AI |

## Try it in five minutes

The frontend has a demo mode: a fake signed-in student and a mock backend, with no keys or accounts needed.

```bash
cd frontend
npm ci
npm run dev:demo        # http://localhost:8080
```

`?scenario=empty`, `?scenario=errors` and others switch the mock data ([frontend/README.md](frontend/README.md)).

The backend's test suite runs offline too:

```bash
cd backend
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements.lock -r requirements-dev.txt
python -m pytest -q -p no:cacheprovider
```

Running the API against a local database, and what it needs for live data (a [UW OpenData](https://openapi.data.uwaterloo.ca/) API key, Vertex AI for chat, Clerk for sign-in), is in [backend/README.md](backend/README.md).

## How it fits together

```
browser ──> frontend (Vercel) ──/api──> backend API (Cloud Run) ──> PostgreSQL + pgvector (Neon)
                                              │                          ▲
                                              ├──> UW OpenData API       │
                                              └──> Vertex AI (Gemini)    │
                                                                         │
                         worker VM: seat-alert poller + scheduled data jobs
```

- Section data shown on a page is never more than about two minutes old: an older copy is refreshed from UW OpenData before the page gets it.
- The worker checks watched sections and e-mails students through Resend when a seat opens, and runs the scheduled data jobs (catalogue and section syncs, monthly ratings, embeddings).
- Where each kind of data comes from is in [backend/coursematch/DATA_SOURCES.md](backend/coursematch/DATA_SOURCES.md).

## About this repository

It is published from the code that runs goodbyequest.com. Each folder keeps the CI and deploy workflows of the production setup in its own `.github/` folder for reference; GitHub does not run those here. The workflow at the root ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs both test suites and a secret scan on every pull request.

Issues and pull requests are welcome. Start with [backend/CONTRIBUTING.md](backend/CONTRIBUTING.md) and the `AGENTS.md` file in each folder, which lists the rules the code follows. Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE). Third-party data in the repository (OpenStreetMap-derived walking times, recorded UW course data, ratings) keeps its own terms, listed in [NOTICE.md](NOTICE.md).

GoodbyeQuest is an independent student project, not affiliated with or endorsed by the University of Waterloo.
