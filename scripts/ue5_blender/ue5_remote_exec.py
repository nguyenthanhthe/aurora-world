"""
Remote Python execution helper using EpicGames/BlenderTools (send2ue/dependencies/remote_execution.py)
to execute Python scripts directly inside the running Unreal Engine 5.8 Editor.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

BLENDER_TOOLS_DEPS = Path(r"E:\UnrealProjects\AuroraWorldUE5 5.8\Tools\BlenderTools\send2ue\dependencies")
if str(BLENDER_TOOLS_DEPS) not in sys.path:
    sys.path.insert(0, str(BLENDER_TOOLS_DEPS))

import remote_execution  # noqa: E402

remote_execution.DEFAULT_RECEIVE_BUFFER_SIZE = 262144


def run_in_ue5(code_or_path: str, is_file: bool = False, timeout_s: float = 8.0) -> dict:
    cfg = remote_execution.RemoteExecutionConfig()
    cfg.multicast_ttl = 0
    cfg.multicast_group_endpoint = ("239.0.0.1", 6766)
    cfg.multicast_bind_address = "127.0.0.1"
    cfg.command_endpoint = ("127.0.0.1", 6776)

    client = remote_execution.RemoteExecution(cfg)
    client.start()
    try:
        deadline = time.time() + timeout_s
        while not client.remote_nodes and time.time() < deadline:
            time.sleep(0.15)
        if not client.remote_nodes:
            raise RuntimeError("No UE5 Python remote execution nodes discovered on 239.0.0.1:6766")

        node_id = client.remote_nodes[0]["node_id"]
        client.open_command_connection(node_id)

        if is_file:
            payload = Path(code_or_path).read_text(encoding="utf-8")
        else:
            payload = code_or_path

        result = client.run_command(
            payload,
            unattended=True,
            exec_mode=remote_execution.MODE_EXEC_FILE,
            raise_on_failure=False,
        )
        return result
    finally:
        client.stop()


def main() -> int:
    parser = argparse.ArgumentParser(description="Execute Python in running UE 5.8 via EpicGames/BlenderTools")
    parser.add_argument("target", help="Inline Python code or path to .py file with --file")
    parser.add_argument("--file", action="store_true", help="Treat target as path to a .py file")
    args = parser.parse_args()

    res = run_in_ue5(args.target, is_file=args.file)
    for item in res.get("output", []):
        print(f"[{item.get('type', 'Info')}] {item.get('output', '').rstrip()}")
    if not res.get("success", False):
        print(f"[ERROR] Remote execution failed: {res.get('result')}", file=sys.stderr)
        return 1
    if res.get("result") and res.get("result") != "None":
        print(f"[RESULT] {res.get('result')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
