# Standalone plugin authoring pilot

[RemakeLive/TikTools-app#237](https://github.com/RemakeLive/TikTools-app/issues/237) asks whether a catalog checkout can compile and package a real plugin without fetching the desktop application. This is a proof of that boundary, not a new release pipeline. It uses Remote Control, a real Rust process plugin with a Vue UI and utility CSS.

The pilot covers authoring and pack/stage only. Installing packages, interpreting trust, and running a plugin still belong to TikTools-app. The only exercised action is status on the app host's stdio interface. No Cloud login, relay, release keys, or public listener are needed.

## Reproduce

Once the workflow is on the default branch, run **Standalone toolchain pilot** manually from Actions. Opening or updating a pull request does not start it. The Linux x86-64 and native Windows x64 jobs are capped at 10 minutes each and upload two JSON evidence files per target, not binaries. The host checkout happens only after the package is created.

For a local rerun, the workflow pins a [standalone toolchain snapshot](https://github.com/RemakeLive/tiktools-plugin-sdk/tree/681c3da3503bd5e654d4a6e2fd2ab3383308ee14), [catalog revision](https://github.com/nglmercer/plugins-example-tiktools/tree/bad5d81bb9eb756cec2a19b5a74ab2dbadb22cd3), and [host revision](https://github.com/RemakeLive/TikTools-app/tree/21ec46233aaf82631f0620490907173e7e293542). Check out those three commits separately. Use an x64 Linux or native x64 Windows host with Rust 1.100.1, Node.js and a native Python 3.9+ interpreter. The pilot builds for the host, not a cross-compilation target. On Windows, open Git Bash from the MSVC x64 Developer Command Prompt and choose a short build path. The script selects the absolute MSVC linker instead of Git Bash’s `link.exe`. Use a new output directory on each invocation.

Place the checkouts side by side. `pilot-verification` is the checkout containing this guide and the verification scripts; it is separate from the pinned toolchain checkout.

```text
pilot-workspace/
  pilot-verification/  # this checkout; run the Bash script here
  pilot-toolchain/     # pinned toolchain snapshot
  pilot-catalog/       # pinned catalog revision
  pilot-host/          # pinned host revision
```

Run the commands below from `pilot-workspace/pilot-verification`.

```bash
set -eu
python_cmd=
python_platform=
for candidate in python3 python; do
  command -v "$candidate" >/dev/null 2>&1 || continue
  if python_platform=$("$candidate" -c 'import platform, sys
if (sys.version_info < (3, 9)
    or sys.platform not in ("linux", "win32")
    or platform.machine().lower() not in ("x86_64", "amd64")):
    sys.exit(1)
print(sys.platform)' 2>/dev/null); then
    python_cmd=$candidate
    break
  fi
done
if [ -z "$python_cmd" ]; then
  echo 'A native Python 3.9+ interpreter on x64 Linux or x64 Windows is required.' >&2
  exit 1
fi
case "$python_platform" in
  linux)
    target=linux-x64-gnu
    rust_host=x86_64-unknown-linux-gnu
    suffix=
    ;;
  win32)
    vc_tools=$(cygpath -u "${VCToolsInstallDir:?Start Git Bash from the MSVC x64 Developer Command Prompt}")
    linker="$vc_tools/bin/Hostx64/x64/link.exe"
    test -f "$linker" || { echo "MSVC linker not found at $linker" >&2; exit 1; }
    export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER="$(cygpath -w "$linker")"
    target=win32-x64-msvc
    rust_host=x86_64-pc-windows-msvc
    suffix=.exe
    ;;
  *) echo 'Supported pilot platforms: Linux and native Windows.' >&2; exit 1 ;;
esac
rust_info=$(rustc +1.100.1 -vV)
case "$rust_info" in
  *"host: $rust_host"*) ;;
  *) echo "Rust 1.100.1 must use the $rust_host host toolchain." >&2; exit 1 ;;
esac
workspace=$(mktemp -d "${TMPDIR:-/tmp}/tt-pilot.XXXXXX")
output="$workspace/output" # package.py creates this child directory
"$python_cmd" verification/standalone-toolchain/package.py --toolchain ../pilot-toolchain --catalog ../pilot-catalog --output "$output"
(cd ../pilot-host && node scripts/cargo-with-linker.mjs +1.100.1 build --locked -p tiktools-cli)
"$python_cmd" verification/standalone-toolchain/smoke.py "../pilot-host/target/debug/tiktools$suffix" "$output/tiktools.remote-control-1.0.0-$target.plugin" "$output/runtime-evidence.json"
```

Run this as one Bash script. Do not run the smoke command if packaging or staging fails; a partially produced archive is not valid pilot evidence.

See the workflow for host system dependencies. The package step copies the catalog to temporary storage, replaces only the two Rust SDK pins, uses the replacement lockfile from the proof snapshot, and verifies the locked dependency graph contains no TikTools-app source. It does not modify either source checkout. All profiling is limited to these representative authoring commands.

## What the evidence proves

- The standalone devkit and plugin backend build with pinned Rust dependencies; Vize and utility CSS still compile the expected Vue/CSS output.
- The archive keeps the same manifest except for the platform-specific entry and target. The devkit and an independent ZIP read verify checksums; packaging the same executable and assets twice produces identical bytes. This does not prove that two separate Rust builds or machines produce byte-identical executables.
- TikTools installs the unsigned test archive in a disposable profile, starts the plugin, and gets a status response via stdio while Cloud is signed out and the relay is stopped. No production trust rule is changed.
- `freshTarget` and `warmTarget` time the same locked builds before and after populating a disposable target directory; the fresh run can still use downloaded Cargo sources. Package verification/staging is timed separately. These figures do not measure an app CI improvement.

The initial pilot returned status in 51 ms on Linux and [23 ms on a native Windows runner](https://github.com/RemakeLive/tiktools-plugin-sdk/actions/runs/48965109895/job/150604924528). A one-shot standalone action did not provide the reverse host calls this plugin needs; the hosted stdio check does.

## Dependency boundary and rollback

The pilot isolates the devkit, artifact compiler, package format, utility CSS, widget templates and their supporting contract, registry and TLS crates from the app's source checkout. The Rust contract/runtime-facing types use the standalone SDK revision. The copied pilot is archived at a pinned proof commit, not vendored into this PR or declared a permanent second source of truth.

Before adopting it, compare cold and warm times with the in-repo route on the same runner and catalog revision. Check the app's own build graph separately: the app may still need compiler/package crates for installation and runtime, so the pilot alone does not show fewer app compilations. Keep coverage and production trust/signing on the existing workflow. Until a follow-up changes that workflow, rollback is just not running this pilot; no release configuration, registry data, or host installation format has changed.
