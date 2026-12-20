#!/usr/bin/env python3
"""Stage only the six allowlisted public npm tarballs, no install scripts."""
import base64, hashlib, io, json, os, re, shutil, ssl, sys, tarfile, urllib.request
from pathlib import Path, PurePosixPath

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("unexpected npm redirect")

def stage(dest):
    lock=json.loads(Path(__file__).with_name("npm-lock.json").read_text())
    if set(lock)!={"@esbuild/linux-x64","esbuild","lucide-react","react","react-dom","scheduler"}:
        raise ValueError("unexpected npm allowlist")
    os.umask(0o077)
    dest.mkdir(mode=0o700)
    opl=urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                   urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    for pkg, pin in sorted(lock.items()):
        uri=pin["resolved"]
        if not re.fullmatch(r"https://registry\.npmjs\.org/(?:@[a-z0-9-]+/)?[a-z0-9-]+/-/[a-z0-9.-]+\.tgz",uri):
            raise ValueError("unexpected npm origin")
        with opl.open(uri,timeout=22) as response:
            if response.status!=200 or response.geturl()!=uri: raise ValueError("unexpected npm response")
            compressed=response.read(25*2**20+1)
        if len(compressed)>25*2**20 or "sha512-"+base64.b64encode(hashlib.sha512(compressed).digest()).decode() != pin["integrity"]:
            raise ValueError("npm pin rejected")
        pkgdir=dest.joinpath(*pkg.split("/"))
        pkgdir.mkdir(parents=True,mode=0o700)
        with tarfile.open(fileobj=io.BytesIO(compressed),mode="r:gz") as t:
            members=t.getmembers()
            if len(members)>12000 or sum(m.size for m in members)>150*2**20: raise ValueError("npm bounds exceeded")
            for m in members:
                p=PurePosixPath(m.name)
                if p.is_absolute() or not p.parts or p.parts[0]!="package" or ".." in p.parts or "\\" in m.name:
                    raise ValueError("npm member path rejected")
                if m.isdir(): continue
                if len(p.parts)<2 or not m.isreg(): raise ValueError("npm member type rejected")
                d=pkgdir.joinpath(*p.parts[1:])
                d.parent.mkdir(parents=True,exist_ok=True)
                with d.open("xb") as out, t.extractfile(m) as inp: shutil.copyfileobj(inp,out)
                d.chmod(0o700 if m.mode&0o111 else 0o600)
        installed=json.loads((pkgdir/"package.json").read_text())
        if installed["version"]!=pin["version"] or installed["name"]!=pkg: raise ValueError("npm identity rejected")
    print("pinned public npm inputs: pass")

if __name__=="__main__":
    try: stage(Path(sys.argv[1]))
    except (OSError,ValueError,TypeError,KeyError,IndexError):
        print("pinned public npm inputs: unavailable")
        raise SystemExit(1)
