"""Build and verify the pinned Remote Control pilot without a TikTools-app checkout."""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path
from time import perf_counter
from zipfile import ZipFile

APP_SOURCE = "https://github.com/nglmercer/TikTools-app"
APP_SDK_REVISION = "a680327c8d1a86cae0568b58dad7fae82de3ffd9"
SDK_SOURCE = "https://github.com/RemakeLive/tiktools-plugin-sdk.git"
SDK_REVISION = "88363b3eaad85ac45036e93b1074e9748df134b7"
PLUGIN = "tiktools.remote-control"
VERSION = "1.0.0"
PLATFORMS = {
    "linux": ("x86_64-unknown-linux-gnu", "linux-x64-gnu", ""),
    "win32": ("x86_64-pc-windows-msvc", "win32-x64-msvc", ".exe"),
}


def check(condition, detail):
    if not condition:
        raise RuntimeError(detail)


def run(args, cwd=None, capture=False):
    print(">", " ".join(map(str, args)), flush=True)
    return subprocess.run(
        args, cwd=cwd, check=True, capture_output=capture, text=True, encoding="utf-8",
    ).stdout


def verify_package(archive, manifest, target, suffix, digest):
    expected = dict(json.loads(manifest.read_bytes()))
    expected["entry"] += suffix
    expected["targets"] = [target]
    with ZipFile(archive) as package:
        check(package.testzip() is None, "ZIP CRC verification failed")
        check(len(package.namelist()) == len(set(package.namelist())), "Duplicate archive entries")
        prefix = f"{PLUGIN}/"
        packaged_manifest = prefix + "plugin.json"
        checksum_manifest = prefix + "checksums.json"
        check(json.loads(package.read(packaged_manifest)) == expected, "Packaged manifest drift")
        files = set(package.namelist()) - {checksum_manifest}
        checksums = json.loads(package.read(checksum_manifest))
        check({prefix + name for name in checksums} == files, "Checksum file set mismatch")
        required = {"plugin.json", "ui/src/App.vue", "recipes.css", expected["entry"]}
        check(required <= checksums.keys(), "Package is missing runtime or UI files")
        for name, sha in checksums.items():
            check(hashlib.sha256(package.read(prefix + name)).hexdigest() == sha, f"Bad checksum: {name}")
    check(hashlib.sha256(archive.read_bytes()).hexdigest() == digest, "Wrong reported archive digest")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--toolchain", required=True, type=Path)
    parser.add_argument("--catalog", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--rust", default="1.100.1")
    args = parser.parse_args()
    triple, target, suffix = PLATFORMS[sys.platform]
    toolchain, catalog, output = [p.resolve() for p in (args.toolchain, args.catalog, args.output)]
    output.mkdir(parents=True, exist_ok=False)
    # Build and rewrite only a disposable copy. Do not touch source checkouts.
    patched = output / "catalog"
    shutil.copytree(catalog, patched, ignore=shutil.ignore_patterns(".git", "target", "node_modules"))
    manifest = patched / "Cargo.toml"
    text = manifest.read_text(encoding="utf-8")
    old = f'{APP_SOURCE}", rev = "{APP_SDK_REVISION}'
    new = f'{SDK_SOURCE}", rev = "{SDK_REVISION}'
    check(text.count(old) == 2, "Expected two app SDK pins in the pinned catalog")
    manifest.write_text(text.replace(old, new), encoding="utf-8")
    shutil.copyfile(toolchain / "verification/catalog.Cargo.lock", patched / "Cargo.lock")
    cargo = ["cargo", f"+{args.rust}"]
    metadata = json.loads(run(
        cargo + ["metadata", "--locked", "--format-version", "1", "--filter-platform", triple],
        cwd=patched, capture=True,
    ))
    sources = {p["source"] for p in metadata["packages"] if p["source"]}
    check(all("/tiktools-app" not in source.lower() for source in sources),
          "Catalog resolution still points at TikTools-app")
    for sdk in ("tiktools-plugin-api", "tiktools-plugin-sdk"):
        matched = [p for p in metadata["packages"] if p["name"] == sdk]
        check(len(matched) == 1 and (
            matched[0]["source"] == f"git+{SDK_SOURCE}?rev={SDK_REVISION}#{SDK_REVISION}"
        ), f"{sdk} did not resolve at the expected standalone revision")

    work = output / "build"
    tool_out, plugin_out = work / "toolchain", work / "plugin"
    commands = [
        ("devkit", toolchain, tool_out, ["-p", "tiktools-plugin-devkit", "--bin", "tiktools-plugin"]),
        ("plugin", patched, plugin_out, ["-p", "tiktools-remote-control-plugin"]),
    ]
    durations = {}
    for phase in ("freshTarget", "warmTarget"):
        timings = {}
        for name, cwd, dest, build_args in commands:
            started = perf_counter()
            run(cargo + ["build", "--locked", "--target-dir", dest] + build_args, cwd=cwd)
            timings[name] = round(perf_counter() - started, 3)
        durations[phase] = timings

    tool = tool_out / "debug" / f"tiktools-plugin{suffix}"
    executable = plugin_out / "debug" / f"tiktools-remote-control-plugin{suffix}"
    plugin_dir = patched / "plugins/remote-control"
    archive = output / f"{PLUGIN}-{VERSION}-{target}.plugin"
    duplicate = output / "repeat.plugin"
    start_pack = perf_counter()
    for path in (archive, duplicate):
        run([tool, "pack", "--manifest", plugin_dir / "plugin.json", "--entry", executable,
             "--target", target, "--output", path])
    check(archive.read_bytes() == duplicate.read_bytes(), "Repeating pack changed archive bytes")
    duplicate.unlink()
    checked = json.loads(run([tool, "verify", archive], capture=True))
    check(checked["checksums"] == "valid" and checked["signature"]["status"] == "unsigned", checked)
    check(checked["id"] == PLUGIN and checked["version"] == VERSION, checked)
    verify_package(archive, plugin_dir / "plugin.json", target, suffix, checked["sha256"])
    stage = output / "stage"
    run([tool, "dev", "stage", plugin_dir, "--entry", executable, "--into", stage])
    cache = stage / PLUGIN / ".devcache"
    for item in ("sfc/ui/src/App.vue.js", "sfc.css", "style.css"):
        artifact = cache / item
        # The SFC has utility CSS but no style block; an empty sfc.css is expected.
        check(artifact.is_file(), f"Missing {item}")
        if item != "sfc.css":
            check(artifact.stat().st_size > 0, f"Empty {item}")
    evidence = {
        "target": target,
        "sdkRevision": SDK_REVISION,
        "archive": archive.name,
        "sha256": checked["sha256"],
        "archiveBytes": archive.stat().st_size,
        "manifestParity": True,
        "checksumsVerified": True,
        "sameInputsSameBytes": True,
        "timingsSeconds": durations,
        "packVerifyStageSeconds": round(perf_counter() - start_pack, 3),
    }
    payload = json.dumps(evidence, indent=2) + "\n"
    (output / "package-evidence.json").write_text(payload, encoding="utf-8")
    print(payload)


if __name__ == "__main__":
    main()
