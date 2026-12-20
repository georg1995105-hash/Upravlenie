#!/usr/bin/env python3
"""Reject anything outside the reviewed public QA shape; log labels only."""
import ipaddress, json, os, re, stat, sys
from pathlib import Path
from xml.etree import ElementTree

ROOT=Path(__file__).resolve().parent.parent
FILES=frozenset([".github/workflows/android-qa.yml","README.md","app/AndroidManifest.xml","app/assets/index.html","app/assets/qa.css","app/java/QaActivity.java","app/src/WorkflowCard.tsx","app/src/fixture.ts","app/src/index.tsx","tools/build_full_fixture.sh","tools/build_qa.sh","tools/npm-lock.json","tools/run_android_ui.py","tools/stage_android_runtime.py","tools/stage_npm.py","tools/stage_sdk.py","tools/test_fixture.cjs","tools/verify_public.py"])
KNOWN_HOSTS={"registry.npmjs.org", "schemas.android.com", "dl.google.com"}
RULES={
    "private_key":r"-----BEGIN(?: [A-Z0-9]+)* PRIVATE KEY-----",
    "service_token":r"\b(?:github_pat_[A-Za-z0-9_]{45,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{15,}|\d{8,12}:[A-Za-z0-9_\-]{33,40})\b",
    "email":r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b",
    "production_access":r"\b(?:addJavascriptInterface|Authorization|Bearer|UserKnownHostsFile|StrictHostKeyChecking|ControlMaster)\b",
    "private_path":r"/(?:root|var/lib|opt|etc/ssh)/[A-Za-z0-9_/.-]+",
}
IGNORED={".git"}

class Reject(ValueError):
    pass

def check():
    actual=set()
    for path in ROOT.rglob("*"):
        rel=path.relative_to(ROOT)
        if rel.parts[0] in IGNORED: continue
        if path.is_symlink(): raise Reject("linked_file")
        if path.is_file(): actual.add(rel.as_posix())
    if actual!=FILES: raise Reject("unapproved_file_manifest")
    for p in sorted(FILES):
        full=ROOT/p
        st=full.stat()
        if not stat.S_ISREG(st.st_mode) or st.st_size>200000: raise Reject("file_guard")
        if p=="tools/verify_public.py": continue
        s=full.read_text("utf-8")
        for rule, pattern in RULES.items():
            if re.search(pattern,s,re.I): raise Reject(rule+" in "+p)
        for host in re.findall(r"""https?://([A-Za-z0-9.-]+)(?=[/:?"'\s]|$)""",s):
            if host=="github.com" and p=="tools/build_full_fixture.sh" and s.count("https://github.com/georg1995105-hash/Upravlenie.git")==1:
                if set(re.findall(r"https?://github\.com[^\s'\"]+",s))=={"https://github.com/georg1995105-hash/Upravlenie.git"}:
                    continue
            if host not in KNOWN_HOSTS: raise Reject("unexpected_network_origin in "+p)
        for address in re.findall(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])",s):
            ip=ipaddress.ip_address(address)
            if ip not in ipaddress.ip_network("192.0.2.0/24") and ip not in ipaddress.ip_network("198.51.100.0/24"):
                raise Reject("non_fixture_ipv4 in "+p)
    mf=ElementTree.fromstring((ROOT/"app/AndroidManifest.xml").read_text())
    if mf.get("package")!="org.example.upravlenieqa" or any(n.tag.startswith("uses-permission") for n in mf):
        raise Reject("app_id_or_permissions")
    java=(ROOT/"app/java/QaActivity.java").read_text()
    if "setBlockNetworkLoads(true)" not in java or "setAllowUniversalAccessFromFileURLs(false)" not in java:
        raise Reject("network_disabled_check")
    shell=(ROOT/"tools/build_qa.sh").read_text()
    if "ephemeral-qa" not in shell or "uses-permission" not in shell:
        raise Reject("signer_and_permission_guard")
    wf=(ROOT/".github/workflows/android-qa.yml").read_text()
    trigger="on:\n  push:\n    branches:\n      - qa\n    paths:\n"+"".join(
        "      - '"+p+"'\n" for p in sorted(FILES-{"README.md"}))
    requirements=("refs/heads/qa", "ubuntu-24.04", "persist-credentials: false", "timeout-minutes: 12", "[qa-android-ui]",
                  "github.run_attempt == '1'", "github.repository_owner == 'georg1995105-hash'",
                  "github.repository == 'georg1995105-hash/Upravlenie'",
                  "github.event.repository.private == false", "github.event.deleted == false",
                  "permissions:\n  contents: read\n")
    if trigger+"permissions:" not in wf or any(v not in wf for v in requirements) or (
        re.search(r"\b(?:workflow_dispatch|repository_dispatch|pull_request|schedule|upload-artifact|secrets)\s*:",wf)):
        raise Reject("workflow_boundary")
    runner=(ROOT/"tools/run_android_ui.py").read_text()
    if any(v not in runner for v in ("PrivateNetwork=yes","IPAddressDeny=any","-accel","socket.if_nameindex()", "screenshots_local_only")):
        raise Reject("android_ui_boundary")
    if wf.count("if: env.QA_ANDROID_UI == 'true' || env.QA_FULL_CLIENT_UI == 'true'")!=2 or "[qa-full-client]" not in wf:
        raise Reject("android_ui_opt_in")
    full=(ROOT/"tools/build_full_fixture.sh").read_text()
    if any(v not in full for v in ("refs/heads/android","548c9cc23ebf9c6baeb5e89df0fe1f87fdc6ae84",
                                  "${QA_FULL_CLIENT_UI:-}","--fixture","pro.veor.upravlenie.fixture")) or "--release" in full:
        raise Reject("full_client_fixture_boundary")
    npm=json.loads((ROOT/"tools/npm-lock.json").read_text())
    if len(npm)!=6 or any(not re.fullmatch(r"sha512-[A-Za-z0-9+/]{86}==",v["integrity"]) for v in npm.values()):
        raise Reject("public_registry_pin_shape")
    print("public QA source and settings boundaries: pass")

if __name__=="__main__":
    try: check()
    except (ValueError,OSError) as exc:
        # Rule identifier and public candidate path only; never print file contents.
        print("candidate refused:", type(exc).__name__, str(exc) if isinstance(exc,Reject) else "input_error")
        raise SystemExit(1)
