#!/usr/bin/env python3
"""Builds ../backend/idl/hyperpump.json from the program source without needing the Anchor CLI.
Usage (from onchain/):  python3 scripts/gen-idl.py"""
import json, re, subprocess, sys, pathlib
out = subprocess.run(
    ["cargo", "test", "-p", "hyperpump", "--features", "idl-build", "--", "--nocapture", "--test-threads=1", "__anchor_private_print_idl"],
    capture_output=True, text=True).stdout
def section(name):
    m = re.findall(r"--- IDL begin %s ---\n(.*?)--- IDL end %s ---" % (name, name), out, re.S)
    return [json.loads(x) for x in m]
address = json.loads(section("address")[0])
idl = section("program")[0]
idl["address"] = address
idl.setdefault("events", []); idl.setdefault("types", []); idl.setdefault("accounts", [])
for e in section("event"):
    ev = e["event"]; idl["events"].append({"name": ev["name"], "discriminator": ev["discriminator"]})
    for t in e.get("types", []):
        if t not in idl["types"]: idl["types"].append(t)
for a in section("account"):
    pass
errs = section("errors")
if errs: idl["errors"] = errs[0]
def strip(o):
    if isinstance(o, dict): return {k: strip(v) for k, v in o.items()}
    if isinstance(o, list): return [strip(v) for v in o]
    if isinstance(o, str): return re.sub(r"^(hyperpump::|crate::)", "", o)
    return o
idl = strip(idl)
dest = pathlib.Path(__file__).resolve().parents[2] / "backend" / "idl" / "hyperpump.json"
dest.write_text(json.dumps(idl, indent=1))
print("wrote", dest, "instructions:", [i["name"] for i in idl["instructions"]])
