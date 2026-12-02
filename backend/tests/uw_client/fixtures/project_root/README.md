# Project root for the UW client tests

`tests/uw_client/conftest.py` points `PROJECT_ROOT` here, so the client looks for
`api_keys.txt` in this folder and finds none: no real key file can be loaded by a test. Never put
an `api_keys.txt` here; the conftest refuses to run if one exists.
