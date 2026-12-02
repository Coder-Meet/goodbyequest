# Third-party data and assets

The code in this repository is MIT licensed (see [LICENSE](LICENSE)). Some data files are not the project's own and keep their own terms:

| What | Where | Source and terms |
|---|---|---|
| Walking times between campus buildings | `backend/walking_times.json` | Derived from [OpenStreetMap](https://www.openstreetmap.org/copyright) data, © OpenStreetMap contributors, available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Routes computed with the public OSRM foot-routing service at routing.openstreetmap.de. Built by `backend/scripts/build_walking_matrix.py`. |
| Course, section and term data in test fixtures and the demo | `backend/tests/fixtures/`, `frontend/src/demo/fixtures/` | Recorded from the [University of Waterloo Open Data API](https://openapi.data.uwaterloo.ca/) (through GoodbyeQuest's own API), subject to the University's terms for that data. |
| Course and professor ratings in test fixtures and the demo | same folders | Aggregate ratings as shown on [UWFlow](https://uwflow.com). Every review text in these files has been replaced with an invented sentence. |
| Fonts | `frontend/public/fonts/` | Each font ships with its SIL Open Font License file beside it. |

GoodbyeQuest is an independent student project. It is not affiliated with or endorsed by the University of Waterloo, UWFlow or Quest.
