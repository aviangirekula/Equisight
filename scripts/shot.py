#!/usr/bin/env python3
"""Capture a Lens Studio panel to a PNG/JPEG file.
Usage: python3 scripts/shot.py <outfile> [pluginId] [maxDimension]
"""
import base64, json, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ls

out = sys.argv[1]
plugin = sys.argv[2] if len(sys.argv) > 2 else "Snap.Plugin.Gui.PreviewPanel"
maxdim = int(sys.argv[3]) if len(sys.argv) > 3 else 900

d = ls.rpc("tools/call", {"name": "CapturePanelScreenshotTool",
                          "arguments": {"pluginId": plugin, "maxDimension": maxdim}})
res = d.get("result", {})
blocks = res.get("content", [])
wrote = False
for b in blocks:
    if b.get("type") == "image" and b.get("data"):
        open(out, "wb").write(base64.b64decode(b["data"]))
        print("wrote", out, os.path.getsize(out), "bytes, mime", b.get("mimeType"))
        wrote = True
    elif b.get("type") == "text":
        print("meta:", b["text"][:300])
if not wrote:
    print("NO IMAGE BLOCK. block types:", [b.get("type") for b in blocks])
