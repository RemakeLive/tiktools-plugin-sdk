"""Pin package contents independently of compression and tar timestamps."""

import argparse
import hashlib
import json
import tarfile
from pathlib import Path

pins = Path(__file__).with_name("web-artifacts.json")


def digest(package: Path) -> str:
    entries = {}
    with tarfile.open(package, "r:gz") as archive:
        for entry in archive:
            if not entry.isfile() or entry.name in entries:
                raise ValueError(f"Unexpected archive entry in {package.name}: {entry.name}")
            stream = archive.extractfile(entry)
            if stream is None:
                raise ValueError(f"Could not read {entry.name}")
            entries[entry.name] = [entry.mode, hashlib.sha256(stream.read()).hexdigest()]
    if not entries:
        raise ValueError(f"Empty package: {package.name}")
    return hashlib.sha256(json.dumps(entries, sort_keys=True).encode()).hexdigest()


parser = argparse.ArgumentParser()
parser.add_argument("directory", type=Path)
parser.add_argument("--write", action="store_true")
args = parser.parse_args()
actual = {path.name: digest(path) for path in args.directory.glob("*.tgz")}
if len(actual) != 2:
    raise SystemExit("Expected exactly the web SDK and UI tarballs.")
if args.write:
    pins.write_text(json.dumps(actual, indent=2, sort_keys=True) + "\n", encoding="utf8")
elif actual != json.loads(pins.read_text(encoding="utf8")):
    raise SystemExit("Generated SDK package contents differ from the reviewed pins.")
else:
    print("Verified SDK and UI package contents.")
