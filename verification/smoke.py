"""Install the candidate archive and check Linux-equivalent stdio behavior."""
import json
import os
from pathlib import Path
from queue import Queue
import subprocess
import sys
import tempfile
from threading import Thread

cli, package, evidence = map(lambda p: Path(p).resolve(), sys.argv[1:])
plugin = "tiktools.remote-control"


def check(condition, detail):
    if not condition:
        raise RuntimeError(detail)


with tempfile.TemporaryDirectory(prefix="tiktools-win-") as root:
    env = dict(os.environ)
    for key, name in {
        "TIKTOOLS_HOME": "tiktools",
        "APPDATA": "roaming",
        "LOCALAPPDATA": "local",
        "XDG_CONFIG_HOME": "config",
        "XDG_DATA_HOME": "data",
        "XDG_CACHE_HOME": "cache",
    }.items():
        env[key] = str(Path(root, name))
        Path(env[key]).mkdir()
    output = subprocess.check_output(
        [cli, "--standalone", "--json", "plugin", "install", package],
        env=env, text=True, encoding="utf-8", timeout=45,
    )
    installed = json.loads(output)
    check(installed["id"] == plugin and not installed["replaced"], installed)
    check(Path(installed["directory"]).resolve().is_relative_to(Path(root).resolve()),
          "Plugin did not install in the isolated profile")
    with tempfile.TemporaryFile() as logs:
        proc = subprocess.Popen(
            [cli, "host", "--stdio"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=logs, env=env, text=True, encoding="utf-8", bufsize=1,
        )
        rows = Queue()
        reader = Thread(target=lambda: [rows.put(line) for line in proc.stdout], daemon=True)
        reader.start()
        def rpc(i, method, params):
            proc.stdin.write(json.dumps({"jsonrpc": "2.0", "id": i, "method": method, "params": params}) + "\n")
            proc.stdin.flush()
            response = json.loads(rows.get(timeout=20))
            check(response["id"] == i and "error" not in response, response)
            return response["result"]
        try:
            check(rpc(1, "plugins.start", {"pluginId": plugin})["ok"], "Plugin did not start")
            state = rpc(2, "plugins.get", {"pluginId": plugin})["plugin"]
            check(state["enabled"] and state["running"] and state["available"], "Plugin is not running")
            result = rpc(3, "plugins.action.execute", {
                "config": {}, "live": True, "actionType": plugin + ".status",
            })
            check(result["ok"], result)
            status = json.loads(result["summary"])
            check(status["cloud"]["state"] == "signed-out", "Unexpected Cloud state")
            check(status["link"]["state"] == "stopped", "Unexpected relay state")
            proc.stdin.close()
            check(proc.wait(timeout=12) == 0, "Host did not cleanly exit")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=10)
    values = {"platform": sys.platform, "plugin": plugin, "version": installed["version"],
              "installed": True, "running": True, "status": status, "durationMs": result["durationMs"]}
    evidence.write_text(json.dumps(values, indent=2) + "\n", encoding="utf-8")
    print(evidence.read_text(encoding="utf-8"))
