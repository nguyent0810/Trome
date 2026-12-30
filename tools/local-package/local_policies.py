"""Turn off app updates in the policies of a locally packaged Trome.

Trome's update feed is the user's own CI build on GitHub Releases. A local
build is always as new as, or newer than, that feed, so an update could only
replace it with an older CI build (this happened on 2026-12-30). Security
fixes still arrive: every local package takes the newest Runtime build.

Only tools/local-package/package-windows.sh runs this, on the packaged
dist/bin/distribution/policies.json. CI packaging keeps updates on.

    python -I local_policies.py <path/to/distribution/policies.json>
"""

import json
import sys
from pathlib import Path


def with_updates_disabled(document):
    """Return a copy of a policies.json document with DisableAppUpdate on.

    Every other policy (uBlock Origin, RequestedLocales, ...) is kept.
    """
    if not isinstance(document, dict):
        raise ValueError("policies.json must hold a JSON object")
    policies = document.get("policies", {})
    if not isinstance(policies, dict):
        raise ValueError('"policies" must be a JSON object')
    return {**document, "policies": {**policies, "DisableAppUpdate": True}}


def disable_updates(path):
    """Rewrite the policies file at `path`, creating it when it is missing."""
    path = Path(path)
    document = (
        json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(with_updates_disabled(document), indent=2, ensure_ascii=False)
        + "\n",
        encoding="utf-8",
    )


def main(argv):
    if len(argv) != 2:
        print(__doc__.strip().splitlines()[-1].strip(), file=sys.stderr)
        return 2
    disable_updates(argv[1])
    print(f"App updates disabled in {argv[1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
