"""Compare package entries, ignoring compression and tar header timestamps."""

import hashlib
import sys
import tarfile
from pathlib import Path


def entries(package: Path) -> dict[str, tuple[int, str]]:
    with tarfile.open(package, "r:gz") as archive:
        result = {}
        for entry in archive:
            if not entry.isfile() or entry.name in result:
                raise ValueError(f"Unexpected archive entry in {package.name}: {entry.name}")
            stream = archive.extractfile(entry)
            if stream is None:
                raise ValueError(f"Could not read {entry.name}")
            result[entry.name] = (entry.mode, hashlib.sha256(stream.read()).hexdigest())
        if not result:
            raise ValueError(f"Empty package: {package.name}")
        return result


distribution, generated = map(Path, sys.argv[1:])
expected = {path.name: path for path in distribution.glob("*.tgz")}
actual = {path.name: path for path in generated.glob("*.tgz")}
if not expected or expected.keys() != actual.keys():
    raise SystemExit("Generated SDK tarball names do not match the pinned distributions.")
for name in sorted(expected):
    if entries(expected[name]) != entries(actual[name]):
        raise SystemExit(f"Generated package contents differ: {name}")
    print(f"Identical entries: {name}")
