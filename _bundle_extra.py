#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Backup paths excluded from workspace-bundles as extra-*.zip bundles."""
import os, sys, json, time, hashlib, zipfile, importlib.util
ROOT = "D:/dev/DeepSeekHarnessWorkspace/Infinity.inc"
SPEC = importlib.util.spec_from_file_location("bb", os.path.join(ROOT, "_bundle_backup.py"))
bb = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(bb)
log = bb.log
EXTRA = [".git","history","build","dist","installers","Chormium",
 "work/archive","work/chromium-trim","work/webview2","work/_retired-products",
 "work/_retired-sea-out","work/_retired-iim","work/_pack-electron","work/_qa-pre7",
 "work/_append-segment","work/_wv2test","work/session-history","work/jslayout",
 "Infinity Cloud/sourcecode"]
STATE = os.path.join(ROOT, ".extra-bundle-state.json")
TARGET = 900 * 1024 * 1024

def walk():
    out = []
    for top in EXTRA:
        base = os.path.join(ROOT, top)
        if not os.path.isdir(base): continue
        for dp, dns, fns in os.walk(base):
            rel_dir = os.path.relpath(dp, ROOT).replace("\\", "/")
            for fn in fns:
                ab = os.path.join(dp, fn)
                try:
                    sz = os.path.getsize(ab)
                    if sz > 0: out.append((rel_dir + "/" + fn, ab, sz))
                except OSError: pass
    out.sort()
    return out

def load_state():
    try: return json.load(open(STATE, encoding="utf-8"))
    except Exception: return {"bundles":{}, "manifest":False}

def save_state(s):
    t = STATE + ".tmp"
    json.dump(s, open(t, "w", encoding="utf-8"))
    os.replace(t, STATE)

def main():
    if not bb.TOKEN: log("FATAL: no IG_GH_TOKEN"); sys.exit(2)
    state = load_state(); state.setdefault("bundles", {})
    files = walk(); total = sum(x[2] for x in files)
    log("SCOPE files=%d total=%.1fMB" % (len(files), total/1048576.0))
    groups = []; cur = []; cur_sz = 0
    for f in files:
        if cur and cur_sz + f[2] > TARGET:
            groups.append(cur); cur = []; cur_sz = 0
        cur.append(f); cur_sz += f[2]
    if cur: groups.append(cur)
    log("BUNDLES count=%d" % len(groups))
    rel = bb.ensure_release(); rid = rel["id"]
    assets = bb.assets_of(rid); log("RELEASE tag=%s id=%d assets=%d" % (bb.TAG, rid, len(assets)))
    manifest = {"repo":bb.REPO,"tag":bb.TAG,"generatedAt":time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "note":"covers paths excluded from bundle-*.zip; restore by unzip (entries are workspace-relative)",
        "covers":EXTRA,"bundles":[]}
    for i, grp in enumerate(groups, 1):
        name = "extra-%03d.zip" % i
        tmp = os.path.join(ROOT, "_extra_tmp.zip")
        if name in state["bundles"] and name in assets:
            log("SKIP %s (already uploaded)" % name)
            manifest["bundles"].append({"name":name,"files":len(grp),**state["bundles"][name]})
            continue
        t0 = time.time()
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
            for relp, ab, sz in grp: z.write(ab, relp)
        zsz = os.path.getsize(tmp); sha = bb.sha256_file(tmp)
        log("PACKED %s files=%d in=%.1fMB out=%.1fMB sha=%s (%.1fs)" % (name, len(grp),
            sum(x[2] for x in grp)/1048576.0, zsz/1048576.0, sha[:12], time.time()-t0))
        if name in assets:
            info = {"id":assets[name]["id"],"size":assets[name]["size"],"sha256":"","zipBytes":zsz,"files":len(grp)}
            os.remove(tmp); state["bundles"][name]=info; save_state(state)
            log("ADOPTED %s" % name)
            manifest["bundles"].append({"name":name,"files":len(grp),**info}); continue
        a = bb.upload_asset(rid, name, tmp); os.remove(tmp)
        info = {"id":a["id"],"size":a.get("size",zsz),"sha256":sha,"zipBytes":zsz,"files":len(grp)}
        state["bundles"][name]=info; save_state(state)
        log("UPLOADED %s id=%d size=%d" % (name, a["id"], a.get("size", zsz)))
        manifest["bundles"].append({"name":name,"files":len(grp),**info})
    mname = "_extra-manifest.json"
    if mname in assets:
        try: bb.api("DELETE", "/repos/" + bb.REPO + "/releases/assets/%d" % assets[mname]["id"]); log("DELETED old extra manifest")
        except Exception as e: log("WARN delete old manifest: " + str(e)[:100])
    mp = os.path.join(ROOT, "_extra_manifest.tmp")
    open(mp, "wb").write(json.dumps(manifest).encode())
    a = bb.upload_asset(rid, mname, mp); os.remove(mp)
    state["manifest"]=True; state["manifestAt"]=manifest["generatedAt"]; save_state(state)
    log("MANIFEST uploaded id=%d bundles=%d" % (a["id"], len(manifest["bundles"])))
    assets = bb.assets_of(rid); bad = 0
    for b in manifest["bundles"]:
        got = assets.get(b["name"])
        if not got or got["size"] != b["size"]:
            log("MISMATCH %s want=%s got=%s" % (b["name"], b["size"], got and got["size"])); bad += 1
    log("VERIFY bundles=%d bad=%d" % (len(manifest["bundles"]), bad))
    log("DONE bundles=%d bad=%d" % (len(groups), bad))
    sys.exit(1 if bad else 0)

if __name__ == "__main__": main()
