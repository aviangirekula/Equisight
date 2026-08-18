#!/usr/bin/env python3
"""Call a Lens Studio MCP tool and print its text content.

Usage:
  python scripts/ls_call.py <ToolName> '<json-args>'
  python scripts/ls_call.py --rag "your natural-language question"
"""
import json
import sys
import urllib.request

import os

# Lens Studio's MCP bearer token + port are per-install and per-launch.
# Copy them from the MCP config Lens Studio shows you:
#   export CHECKPOINT_LS_TOKEN=...   export CHECKPOINT_LS_URL=http://127.0.0.1:<port>/mcp
URL = os.environ.get("CHECKPOINT_LS_URL", "http://127.0.0.1:50040/mcp")
TOKEN = os.environ.get("CHECKPOINT_LS_TOKEN", "")


def call(name: str, args: dict) -> str:
    body = json.dumps({
        "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": name, "arguments": args},
    }).encode()
    req = urllib.request.Request(URL, data=body, method="POST", headers={
        "Authorization": f"Bearer {TOKEN}",
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    })
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            raw = resp.read().decode()
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
    # tolerate SSE framing
    if raw.lstrip().startswith("event:") or raw.lstrip().startswith("data:"):
        raw = "".join(l[5:] for l in raw.splitlines() if l.startswith("data:"))
    d = json.loads(raw)
    if "error" in d:
        return "MCP ERROR: " + json.dumps(d["error"])
    content = d.get("result", {}).get("content")
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content)
    return json.dumps(d.get("result", {}), indent=2)


if __name__ == "__main__":
    if sys.argv[1] == "--rag":
        print(call("QueryLensStudioKnowledgeBase", {"question": sys.argv[2]}))
    else:
        args = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
        print(call(sys.argv[1], args))
