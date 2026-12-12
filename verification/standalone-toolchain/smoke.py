"""Install Remote Control in a disposable host profile and check its status over stdio."""
import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from time import monotonic

PLUGIN = "tiktools.remote-control"


def check(condition, detail):
    if not condition:
        raise RuntimeError(detail)


def read_lines(stdout, rows):
    try:
        for line in stdout:
            rows.put(line)
    finally:
        rows.put(None)


def rpc(proc, rows, request_id, method, params):
    request = {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
    proc.stdin.write(json.dumps(request) + "\n")
    proc.stdin.flush()
    deadline = monotonic() + 35
    while (remaining := deadline - monotonic()) > 0:
        try:
            row = rows.get(timeout=remaining)
        except Empty:
            break
        check(row is not None, f"Host closed its output during {method}")
        response = json.loads(row)
        if response.get("id") != request_id:
            continue
        check("error" not in response, f"{method} failed: {response.get('error')}")
        return response["result"]
    raise RuntimeError(f"Timed out waiting for {method}")


def profile_environment(root):
    # Start with only the OS information native Windows processes can require.
    # Do not inherit host overrides, credentials or application configuration.
    env = {}
    if os.name == "nt":
        for key in ("SYSTEMROOT", "WINDIR", "SYSTEMDRIVE"):
            if value := os.environ.get(key):
                env[key] = value
    for key, name in {
        "TIKTOOLS_HOME": "tiktools",
        "TIKTOOLS_BUILTIN_PLUGINS_DIR": "builtin-plugins",
        "TIKTOOLS_DEV_PLUGINS_DIR": "dev-plugins",
        "HOME": "home",
        "USERPROFILE": "home",
        "APPDATA": "roaming",
        "LOCALAPPDATA": "local",
        "XDG_CONFIG_HOME": "config",
        "XDG_DATA_HOME": "data",
        "XDG_CACHE_HOME": "cache",
        "XDG_STATE_HOME": "state",
        "XDG_RUNTIME_DIR": "runtime",
        "TMPDIR": "tmp",
        "TMP": "tmp",
        "TEMP": "tmp",
    }.items():
        path = root / name
        path.mkdir(mode=0o700, exist_ok=True)
        env[key] = str(path)
    return env


def smoke(cli, package):
    with tempfile.TemporaryDirectory(prefix="tiktools-pilot-") as work:
        root = Path(work).resolve()
        env = profile_environment(root)
        install = subprocess.check_output(
            [cli, "--standalone", "--json", "plugin", "install", package],
            cwd=root, env=env, text=True, encoding="utf-8", timeout=60,
        )
        installed = json.loads(install)
        check(installed["id"] == PLUGIN and not installed["replaced"], installed)
        check(Path(installed["directory"]).resolve().is_relative_to(root / "tiktools"),
              "Plugin installed outside the disposable profile")

        rows = Queue()
        with tempfile.TemporaryFile(dir=root) as logs, subprocess.Popen(
            [cli, "host", "--stdio"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=logs, cwd=root, env=env, text=True, encoding="utf-8", bufsize=1,
        ) as proc:
            reader = Thread(target=read_lines, args=(proc.stdout, rows), daemon=True)
            reader.start()
            try:
                plugin = {"pluginId": PLUGIN}
                check(rpc(proc, rows, 1, "plugins.start", plugin)["ok"], "Plugin did not start")
                state = rpc(proc, rows, 2, "plugins.get", plugin)["plugin"]
                check(all(state[key] for key in ("enabled", "running", "available")),
                      "Plugin is not running")
                action = {"config": {}, "live": True, "actionType": PLUGIN + ".status"}
                result = rpc(proc, rows, 3, "plugins.action.execute", action)
                check(result["ok"], result)
                status = json.loads(result["summary"])
                cloud = status["cloud"]["state"]
                relay = status["link"]["state"]
                check(cloud == "signed-out" and relay == "stopped", "Unexpected Cloud or relay state")
                proc.stdin.close()
                check(proc.wait(timeout=15) == 0, "Host did not exit cleanly")
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=10)
                reader.join(timeout=3)
        return {"platform": sys.platform, "plugin": PLUGIN, "version": installed["version"],
                "installed": True, "running": True, "cloud": cloud, "relay": relay,
                "durationMs": result["durationMs"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cli", type=Path)
    parser.add_argument("package", type=Path)
    parser.add_argument("evidence", type=Path)
    args = parser.parse_args()
    result = smoke(args.cli.resolve(), args.package.resolve())
    payload = json.dumps(result, indent=2) + "\n"
    args.evidence.write_text(payload, encoding="utf-8")
    print(payload)


if __name__ == "__main__":
    main()
