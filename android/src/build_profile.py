#!/usr/bin/env python3
"""Generate untracked Java/manifest files; source itself has no backend URL."""
from pathlib import Path
import argparse
import json
import re
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

ANDROID="http://schemas.android.com/apk/res/android"
A="{"+ANDROID+"}"
RELEASE_ID="pro.veor.upravlenie"
RELEASE_SCHEME="veormanage"
FIXTURE_ID=RELEASE_ID+".fixture"
FIXTURE_SCHEME=RELEASE_SCHEME+"fixture"
ET.register_namespace("android",ANDROID)

def read_profile(cfg):
    raw=Path(cfg).read_bytes()
    if not raw or len(raw)>2048:
        raise ValueError("config must be small")
    def unique(pairs):
        out={}
        for key,value in pairs:
            if key in out:
                raise ValueError("duplicate config key")
            out[key]=value
        return out
    data=json.loads(raw,object_pairs_hook=unique)
    if type(data) is not dict or set(data)!={"endpoint","preferredSshPort","reservedSshPorts"}:
        raise ValueError("invalid private profile fields")
    url=data["endpoint"]
    if type(url) is not str or len(url)>1024 or not url.isascii() or not re.fullmatch(r"https://[^\s\\]+",url):
        raise ValueError("HTTPS endpoint required")
    parsed=urlsplit(url)
    if (parsed.scheme!="https" or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.query or parsed.fragment or "?" in url or "#" in url
            or not parsed.path.startswith("/") or re.search(r"[%/\\]",parsed.netloc)
            or (parsed.port is not None and not 1<=parsed.port<=65535)):
        raise ValueError("invalid endpoint")
    port=data["preferredSshPort"]
    reserved=data["reservedSshPorts"]
    if (type(reserved) is not list or not 1<=len(reserved)<=16
            or any(type(p) is not int or not 1024<=p<=65535 for p in reserved)
            or len(set(reserved))!=len(reserved)):
        raise ValueError("invalid reserved SSH ports")
    if type(port) is not int or not 1024<=port<=65535 or port in reserved:
        raise ValueError("invalid preferred SSH port")
    return url,port,tuple(reserved)

def prepare(mode,source,work,config=None):
    if mode not in ("fixture","release") or (config is None)!=(mode=="fixture"):
        raise ValueError("mode/config mismatch")
    endpoint_url,port,reserved=read_profile(config) if mode=="release" else ("",0,())
    manifest=source.read_bytes()
    tree=ET.fromstring(manifest)
    if tree.get("package")!=RELEASE_ID:
        raise ValueError("release package changed")
    app=tree.find("application")
    provider=app.find("provider")
    links=app.findall("activity/intent-filter/data")
    if provider.get(A+"authorities")!=RELEASE_ID+".update" or len(links)!=1 or links[0].get(A+"scheme")!=RELEASE_SCHEME:
        raise ValueError("release compatibility changed")
    pkg,scheme=RELEASE_ID,RELEASE_SCHEME
    if mode=="fixture":
        pkg,scheme=FIXTURE_ID,FIXTURE_SCHEME
        tree.set("package",pkg)
        app.set(A+"label","Управление (офлайн)")
        for entry in app:
            name=entry.get(A+"name","")
            if name.startswith("."):
                entry.set(A+"name",RELEASE_ID+name)
        provider.set(A+"authorities",pkg+".update")
        links[0].set(A+"scheme",scheme)
        for entry in list(tree):
            if entry.tag.rsplit("}",1)[-1].startswith("uses-permission"):
                tree.remove(entry)
        for component in app.findall("receiver")+app.findall("service"):
            app.remove(component)
        manifest=ET.tostring(tree,encoding="utf-8")
    (work/"AndroidManifest.xml").write_bytes(manifest)
    work.joinpath("src").mkdir(exist_ok=True)
    reserved_java=",".join(str(p) for p in reserved)
    values=f"""package {RELEASE_ID};

final class BuildValues {{
    static final String APP_ID={json.dumps(pkg)};
    static final String LINK_SCHEME={json.dumps(scheme)};
    static final boolean ONLINE={str(bool(endpoint_url)).lower()};
    static final String ENDPOINT={json.dumps(endpoint_url)};
    static final int SSH_PORT={port};
    private static final int[] RESERVED_SSH_PORTS={{{reserved_java}}};
    static boolean isReservedSshPort(int port) {{
        for(int reserved:RESERVED_SSH_PORTS) if(port==reserved) return true;
        return false;
    }}
    private BuildValues() {{}}
}}
"""
    work.joinpath("src","BuildValues.java").write_text(values,encoding="utf-8")

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("mode",choices=("fixture","release"))
    parser.add_argument("manifest",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--config",type=Path)
    a=parser.parse_args()
    try:
        prepare(a.mode,a.manifest,a.output,a.config)
    except (OSError,ValueError,TypeError):
        parser.exit(2,"Android build configuration is missing or invalid.\n")

if __name__=="__main__":
    main()

