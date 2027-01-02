#!/usr/bin/env python3
"""Generate untracked Java/manifest files; source itself has no backend URL."""
from pathlib import Path
import argparse
import json
import re
import base64
import subprocess
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

ANDROID="http://schemas.android.com/apk/res/android"
A="{"+ANDROID+"}"
RELEASE_ID="pro.veor.upravlenie"
RELEASE_SCHEME="veormanage"
FIXTURE_ID=RELEASE_ID+".fixture"
FIXTURE_SCHEME=RELEASE_SCHEME+"fixture"
ET.register_namespace("android",ANDROID)

def read_observer_profile(data):
    if data is None:
        return None
    if type(data) is not dict or set(data)!={"origin","serverCaDer","clientCaDer"}:
        raise ValueError("invalid observer profile")
    origin=data["origin"]
    if type(origin) is not str or len(origin)>512 or not origin.isascii():
        raise ValueError("invalid observer origin")
    u=urlsplit(origin)
    canonical="https://"+(u.hostname or "")+(":"+str(u.port) if u.port is not None else "")
    if (u.scheme!="https" or not u.hostname or not re.fullmatch(r"[a-z0-9.-]+",u.hostname)
            or u.username is not None or u.password is not None or u.path or u.query or u.fragment
            or u.port is not None and not 1<=u.port<=65535 or origin!=canonical):
        raise ValueError("invalid observer origin")
    def ca(value):
        if type(value) is not str or len(value)>22000:
            raise ValueError("invalid observer CA")
        der=base64.b64decode(value,validate=True)
        if not 0<len(der)<=16384 or base64.b64encode(der).decode("ascii")!=value:
            raise ValueError("invalid observer CA")
        # Canonical certificate only. Never copy a path, PEM/key or appended bytes from config.
        def x509(*args):
            q=subprocess.run(["openssl","x509","-inform","DER",*args],input=der,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=5)
            if q.returncode:raise ValueError("invalid observer CA")
            return q.stdout
        if x509("-outform","DER")!=der:
            raise ValueError("invalid observer CA")
        extensions=x509("-noout","-ext","basicConstraints,keyUsage")
        if b"CA:TRUE" not in extensions or (b"Key Usage" in extensions and b"Certificate Sign" not in extensions):
            raise ValueError("observer trust must be a CA")
        x509("-noout","-checkend","0")
        return der
    server=ca(data["serverCaDer"]);client=ca(data["clientCaDer"])
    if server==client:raise ValueError("separate observer CAs required")
    return origin,server,client

def observer_resources(work,profile):
    directory=work/"res"/"raw"
    names=("observer_origin.txt","observer_trust.crt","observer_client_ca.crt","observer_enrollment.txt")
    forbidden={name.split(".",1)[0] for name in names}
    for raw_dir in (work/"res").glob("raw*"):
        if raw_dir.is_symlink() or not raw_dir.is_dir() or any(x.name.split(".",1)[0] in forbidden for x in raw_dir.iterdir()):
            raise ValueError("observer resources must come only from private release profile")
    if profile is not None:
        origin,server,client=profile
        directory.mkdir(parents=True,exist_ok=True)
        for name,value in zip(names,(origin.encode("ascii")+b"\n",server,client,b"OBS-ENROLL-1\n")):
            with (directory/name).open("xb") as out:out.write(value)

def read_profile(cfg,include_observer=False):
    raw=Path(cfg).read_bytes()
    if not raw or len(raw)>48000:
        raise ValueError("config must be small")
    def unique(pairs):
        out={}
        for key,value in pairs:
            if key in out:
                raise ValueError("duplicate config key")
            out[key]=value
        return out
    data=json.loads(raw,object_pairs_hook=unique)
    base_fields={"endpoint","preferredSshPort","reservedSshPorts"}
    if type(data) is not dict or set(data) not in (base_fields,base_fields|{"observerEnrollment"}):
        raise ValueError("invalid private profile fields")
    if "observerEnrollment" not in data and len(raw)>2048:
        raise ValueError("config must be small")
    if "observerEnrollment" in data and data["observerEnrollment"] is None:
        raise ValueError("invalid observer profile")
    observer=read_observer_profile(data.get("observerEnrollment"))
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
    return (url,port,tuple(reserved),observer) if include_observer else (url,port,tuple(reserved))

def prepare(mode,source,work,config=None):
    if mode not in ("fixture","release") or (config is None)!=(mode=="fixture"):
        raise ValueError("mode/config mismatch")
    endpoint_url,port,reserved,observer=read_profile(config,include_observer=True) if mode=="release" else ("",0,(),None)
    observer_resources(work,observer)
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
    except (OSError,ValueError,TypeError,subprocess.TimeoutExpired):
        parser.exit(2,"Android build configuration is missing or invalid.\n")

if __name__=="__main__":
    main()

