#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""All-files bundle backup for Infinity.inc -> zssx-2026/backup release assets.
Packs every in-scope file into numbered zip bundles (~900MB each) with a manifest,
uploads only a handful of assets (sidesteps GitHub secondary rate limits),
and verifies each uploaded asset by reading back its size. Re-runnable.
"""
import os, sys, json, time, hashlib, zipfile, urllib.request, urllib.error, http.client
ROOT = "D:/dev/DeepSeekHarnessWorkspace/Infinity.inc"
STATE = os.path.join(ROOT, ".bundle-state.json")
REPO = "zssx-2026/backup"
TAG = "workspace-bundles"
TARGET = 900 * 1024 * 1024
API = "api.github.com"
UPLOADS = "uploads.github.com"
TOKEN = os.environ.get("IG_GH_TOKEN", "")
EXCLUDE = [".git","history","temp","node_modules","build","dist","installers","Chormium","undefined",
  "work/archive","work/chromium-trim","work/webview2","work/_retired-products","work/_retired-sea-out",
  "work/_retired-iim","work/_pack-electron","work/_qa-pre7","work/_qa-pre8","work/_append-segment",
  "work/_wv2test","work/session-history","work/jslayout","Infinity Cloud/sourcecode",
  "Infinity Cloud/build","Infinity Cloud/setup-stage"]
import re, urllib.parse
PROF = re.compile(r"probe-.*-profile|portable-profile|qa-session-profile")
def log(m):
    sys.stdout.write(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) + " " + m + "\n")
    sys.stdout.flush()
def excluded(r):
    if r in (".bundle-state.json", "_bundle_backup.py", ".backup-state.json", "_backup_v2.mjs") or ".retired-" in r: return True
    for s in r.split("/"):
        if s in (".git", "node_modules"): return True
    if PROF.search(r): return True
    for e in EXCLUDE:
        if r == e or r.startswith(e + "/"): return True
    return False
def walk():
    out = []
    for dp, dns, fns in os.walk(ROOT):
        rel_dir = os.path.relpath(dp, ROOT).replace("\\", "/")
        if rel_dir == ".": rel_dir = ""
        parts = rel_dir.split("/") if rel_dir else []
        dns[:] = [d for d in dns if not excluded("/".join(parts + [d]))]
        for fn in fns:
            rel = "/".join(parts + [fn])
            if excluded(rel): continue
            ab = os.path.join(dp, fn)
            try:
                sz = os.path.getsize(ab)
                if sz > 0: out.append((rel, ab, sz))
            except OSError:
                pass
    out.sort()
    return out
def headers(json_body=False):
    h = {"User-Agent":"infinity-bundle-backup","Accept":"application/vnd.github+json",
         "Authorization":"Bearer " + TOKEN, "X-GitHub-Api-Version":"2022-11-28"}
    if json_body: h["Content-Type"] = "application/json"
    return h
def api(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request("https://" + API + path, data=data, headers=headers(body is not None), method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        m = ""
        try: m = json.loads(e.read()).get("message", "")
        except Exception: pass
        err = Exception("GH %d %s %s %s" % (e.code, method, path, m)); err.status = e.code; raise err
def ensure_release():
    try:
        return api("GET", "/repos/" + REPO + "/releases/tags/" + TAG)
    except Exception as e:
        if getattr(e, "status", None) != 404: raise
        body = {"tag_name":TAG,"name":"Infinity workspace bundles "+TAG,
                "body":"Compressed full-workspace backup. Bundles are zip archives; _manifest.json maps bundle -> files.",
                "prerelease":False}
        try:
            return api("POST", "/repos/" + REPO + "/releases", body)
        except Exception as e2:
            if getattr(e2, "status", None) == 422: return api("GET", "/repos/" + REPO + "/releases/tags/" + TAG)
            raise
def assets_of(rel_id):
    m = {}
    pg = 1
    while True:
        a = api("GET", "/repos/" + REPO + "/releases/%d/assets?per_page=100&page=%d" % (rel_id, pg))
        if not isinstance(a, list) or not a: break
        for x in a: m[x["name"]] = {"id":x["id"],"size":x["size"]}
        if len(a) < 100: break
        pg += 1
    return m
def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        while True:
            b = f.read(1024 * 1024)
            if not b: break
            h.update(b)
    return h.hexdigest()
def upload_asset(rel_id, name, path):
    size = os.path.getsize(path)
    endpoint = "/repos/" + REPO + "/releases/%d/assets?name=%s" % (rel_id, urllib.parse.quote(name))
    for attempt in range(6):
        try:
            conn = http.client.HTTPSConnection(UPLOADS, timeout=180)
            conn.putrequest("POST", endpoint)
            conn.putheader("User-Agent", "infinity-bundle-backup")
            conn.putheader("Authorization", "Bearer " + TOKEN)
            conn.putheader("Accept", "application/vnd.github+json")
            conn.putheader("Content-Type", "application/octet-stream")
            conn.putheader("Content-Length", str(size))
            conn.endheaders()
            with open(path, "rb") as f:
                while True:
                    b = f.read(1024 * 1024)
                    if not b: break
                    conn.send(b)
            resp = conn.getresponse(); raw = resp.read(); conn.close()
            if 200 <= resp.status < 300:
                return json.loads(raw)
            msg = ""
            try: msg = json.loads(raw).get("message", "")
            except Exception: pass
            raise Exception("UP %d %s" % (resp.status, msg))
        except Exception as e:
            msg = str(e)
            if "secondary rate" in msg.lower() or " 403 " in msg or " 429 " in msg:
                ra = 180; log("RATE-LIMIT backoff %ds (%s)" % (ra, msg[:80]))
                time.sleep(ra); continue
            if attempt == 5: raise
            time.sleep(5 * (attempt + 1))
def load_state():
    try: return json.load(open(STATE, encoding="utf-8"))
    except Exception: return {"bundles":{}, "manifest":False}
def save_state(s):
    t = STATE + ".tmp"
    json.dump(s, open(t, "w", encoding="utf-8"))
    os.replace(t, STATE)
def main():
    if not TOKEN: log("FATAL: no IG_GH_TOKEN"); sys.exit(2)
    state = load_state(); state.setdefault("bundles", {})
    files = walk()
    total = sum(x[2] for x in files)
    log("SCOPE files=%d total=%.1fMB" % (len(files), total / 1048576.0))
    groups = []; cur = []; cur_sz = 0
    for f in files:
        if cur and cur_sz + f[2] > TARGET:
            groups.append(cur); cur = []; cur_sz = 0
        cur.append(f); cur_sz += f[2]
    if cur: groups.append(cur)
    log("BUNDLES count=%d target=%.0fMB" % (len(groups), TARGET / 1048576.0))
    rel = ensure_release(); rid = rel["id"]
    assets = assets_of(rid); log("RELEASE tag=%s id=%d assets=%d" % (TAG, rid, len(assets)))
    manifest = {"repo":REPO,"tag":TAG,"generatedAt":time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "restore":"unzip each bundle; entries are workspace-relative paths",
                "note":"supersedes per-file workspace-backup assets; bundles are authoritative full copy",
                "bundles":[]}
    for i, grp in enumerate(groups, 1):
        name = "bundle-%03d.zip" % i
        tmp = os.path.join(ROOT, "_bundle_tmp.zip")
        if name in state["bundles"] and name in assets:
            info = state["bundles"][name]
            log("SKIP %s (already uploaded)" % name)
            manifest["bundles"].append({"name":name,"files":len(grp),**info})
            continue
        t0 = time.time()
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED, allowZip64=True) as z:
            for relp, ab, sz in grp:
                z.write(ab, relp)
        zsz = os.path.getsize(tmp); sha = sha256_file(tmp)
        log("PACKED %s files=%d in=%.1fMB out=%.1fMB sha=%s (%.1fs)" % (name, len(grp),
            sum(x[2] for x in grp)/1048576.0, zsz/1048576.0, sha[:12], time.time()-t0))
        if name in assets:
            log("EXISTS %s on release (id=%d) but not in state; adopting" % (name, assets[name]["id"]))
            os.remove(tmp)
            info = {"id":assets[name]["id"],"size":assets[name]["size"],"sha256":"","zipBytes":zsz,"files":len(grp)}
            state["bundles"][name] = info; save_state(state)
            manifest["bundles"].append({"name":name,"files":len(grp),**info})
            continue
        a = upload_asset(rid, name, tmp)
        os.remove(tmp)
        info = {"id":a["id"],"size":a.get("size",zsz),"sha256":sha,"zipBytes":zsz,"files":len(grp)}
        state["bundles"][name] = info; save_state(state)
        log("UPLOADED %s id=%d size=%d" % (name, a["id"], a.get("size", zsz)))
        manifest["bundles"].append({"name":name,"files":len(grp),**info})
    mname = "_manifest.json"
    if "_manifest.json" in assets:
        try: api("DELETE", "/repos/" + REPO + "/releases/assets/%d" % assets[mname]["id"]); log("DELETED old manifest")
        except Exception as e: log("WARN delete old manifest: " + str(e)[:100])
    mp = os.path.join(ROOT, "_bundle_manifest.tmp")
    mb = json.dumps(manifest).encode(); open(mp, "wb").write(mb)
    a = upload_asset(rid, mname, mp); os.remove(mp)
    state["manifest"] = True; state["manifestAt"] = manifest["generatedAt"]; save_state(state)
    log("MANIFEST uploaded id=%d bundles=%d" % (a["id"], len(manifest["bundles"])))
    # readback verification of sizes
    assets = assets_of(rid); bad = 0
    for b in manifest["bundles"]:
        got = assets.get(b["name"])
        if not got or got["size"] != b["size"]:
            log("MISMATCH %s want=%s got=%s" % (b["name"], b["size"], got and got["size"])); bad += 1
    log("VERIFY bundles=%d bad=%d" % (len(manifest["bundles"]), bad))
    log("DONE bundles=%d bad=%d" % (len(groups), bad))
    sys.exit(1 if bad else 0)
if __name__ == "__main__": main()