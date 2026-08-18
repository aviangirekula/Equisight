#!/usr/bin/env python3
"""NSAM Lens Studio MCP client.

Usage:
  python3 scripts/ls.py <ToolName> '<json-args>'
  python3 scripts/ls.py --tools
  python3 scripts/ls.py --rag "question"
Config comes from nsam/.lsenv (LS_URL, LS_TOKEN) so no secret lives in tracked code.
"""
import json, os, sys, urllib.request, urllib.error

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = {}
try:
    with open(os.path.join(HERE, ".lsenv")) as f:
        for line in f:
            if "=" in line and not line.startswith("#"):
                k, v = line.strip().split("=", 1)
                CFG[k] = v
except FileNotFoundError:
    pass
URL = os.environ.get("LS_URL") or CFG.get("LS_URL", "http://127.0.0.1:50040/mcp")
TOKEN = os.environ.get("LS_TOKEN") or CFG.get("LS_TOKEN", "")


def rpc(method, params, timeout=300):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method,
                       "params": params}).encode()
    req = urllib.request.Request(URL, data=body, method="POST", headers={
        "Authorization": "Bearer " + TOKEN,
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    })
    try:
        raw = urllib.request.urlopen(req, timeout=timeout).read().decode()
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        return {"_http_error": e.code, "_raw": raw}
    except Exception as e:
        return {"_transport_error": str(e)}
    if raw.lstrip().startswith(("event:", "data:")):
        raw = "".join(l[5:] for l in raw.splitlines() if l.startswith("data:"))
    if not raw.strip():
        return {"_empty_response": True}
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {"_unparsable": raw[:4000]}


def call(name, args, timeout=300):
    d = rpc("tools/call", {"name": name, "arguments": args}, timeout)
    for k in ("_http_error", "_transport_error", "_unparsable", "_empty_response"):
        if k in d:
            return "CLIENT/BRIDGE ERROR " + k + ": " + json.dumps(d)[:2000]
    if "error" in d:
        return "MCP ERROR: " + json.dumps(d["error"])[:2000]
    content = d.get("result", {}).get("content")
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content)
    return json.dumps(d.get("result", {}), indent=2)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(1)
    if sys.argv[1] == "--tools":
        d = rpc("tools/list", {})
        for t in d.get("result", {}).get("tools", []):
            print(t["name"])
    elif sys.argv[1] == "--rag":
        print(call("QueryLensStudioKnowledgeBase", {"q": sys.argv[2]}))
    else:
        a = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
        print(call(sys.argv[1], a))
