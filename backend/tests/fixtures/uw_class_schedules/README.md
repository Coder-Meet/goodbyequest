# UW OpenData ClassSchedules fixtures

Raw response bodies from `GET https://openapi.data.uwaterloo.ca/v3/ClassSchedules/{term}/{subject}/{catalog}`
(one from the numeric form `/v3/ClassSchedules/{term}/{courseId}`), captured on 2026-11-19.
Nothing was edited: each file is the JSON list UW returned, re-indented. They hold no keys and no personal data
(`instructorData` was `null` on every class UW returned that day, for terms 1261, 1269 and 1271).

`classMeetingStartTime` carries the date of the request (`2026-11-19T...`); only the time part means anything.

| File | Why it is here |
|---|---|
| `1271_CS_135.json` | Lecture, two tutorials, and a test slot (`TST 201`) with two one-off sittings on different days. |
| `1271_ECE_124.json` | Lecture + tutorial + lab. Every pattern is split around reading week; `LEC 001` meets Mon, Wed and Fri as three separate meetings; labs are five one-off sessions. Thursday is `R`. |
| `1271_ECE_250.json` | `TWR` lecture plus six one-off extra sessions; labs on five dates. |
| `1271_ECE_457C.json` | Several meeting patterns in one class: `TR` all term plus four one-off Friday sessions. |
| `1271_MATH_135.json` | In-person lectures, tutorials, a test slot, and an online lecture (`LEC 081`) with no days or time. |
| `1271_CS_330.json` | Online course: lectures with no time, tutorials with a time, all `ONLN ONLINE`. |
| `1271_CS_341.json` | Four lectures, four tutorials, one test slot on a single date. |
| `1271_PSYCH_499A.json` | No meeting time: one class with empty days and no time, one with `scheduleData: null`. |
| `1271_PD_14.json` | Online-only component `OLN`, sections 081 to 085. |
| `1271_LS_351.json` | Blended class: an evening meeting plus a second "no time" meeting; `BLNDJ J`; course offer number 2. |
| `1271_000626_CS687_CM730.json` | Cross-listed course id 000626: class 5562 is offer 1 (CS 687), class 5802 is offer 2 (CM 730). |
| `1271_BUS_461AW.json` | Sunday class (`U`) at Laurier (`WLU L`). |
| `1271_ARCH_655.json` | Weekly Thursday class plus a four-day block that includes Saturday (`MRFS`); `UW CAMBRIDGE`. |
| `1271_OPTOM_478.json` | Day code `WK6`, which names no day; the week pattern `YYYYYYN` does (Monday to Saturday). |
| `1261_CS_135.json` | Winter 2026, to compare the parser's output with the good rows production holds for the same classes. |
