#!/usr/bin/env python3
"""Count the UW OpenData API keys in api_keys.txt; fail below a minimum.

Reads the file with the app's own loader (coursematch.api.uw_api_pool.load_keys), from the
folder the app reads it from (the project root, or PROJECT_ROOT), and counts the file's keys
only: the UW_API_KEY environment key is left out, because one key is exactly the failure this
check exists for. It prints counts, and the reasons lines were skipped, never a key.

The deploy workflow runs it inside the freshly built image, and the worker deploy on the VM:

    python scripts/count_keys.py --min 50

Exit code 0 when at least `--min` keys were loaded, 1 otherwise.
"""

import argparse
import sys
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--min", dest="minimum", type=int, default=50,
                        help="fail when fewer keys than this are loaded (default 50)")
    args = parser.parse_args()

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from coursematch.api import uw_api_pool

    keys_file = Path(uw_api_pool.settings.project_root) / "api_keys.txt"
    load = uw_api_pool.load_keys("", keys_file)
    count = len(load.keys)
    print(f"UW API keys loaded from api_keys.txt: {count} (minimum {args.minimum})")
    if load.file_status != "read":
        print(f"The key file {keys_file} is {load.file_status}.")
    if load.skipped_lines:
        reasons = ", ".join(f"{lines} {reason}" for reason, lines in sorted(load.skipped.items()))
        print(f"Lines with no usable key: {reasons}")
    if count < args.minimum:
        print(
            f"ERROR: only {count} UW API keys were loaded, expected at least {args.minimum}. "
            "Check how api_keys.txt was written and that it is inside the image.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
