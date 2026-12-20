#!/usr/bin/env python3
"""Stage two pinned Android SDK archives from the official HTTPS origin."""
import hashlib, os, re, shutil, ssl, stat, sys, tempfile, time, urllib.request, zipfile
from pathlib import Path, PurePosixPath

BASE='https://dl.google.com/android/repository/'
PINS={
 "platform-35_r02.zip":(64273788,"0988cacad01b38a18a47bac14a0695f246bc76c1b06c0eeb8eb0dc825ab0c8e0",
                       "platforms/android-35",frozenset(("android-35","android-15"))),
 "build-tools_r35_linux.zip":(61958799,"bd3a4966912eb8b30ed0d00b0cda6b6543b949d5ffe00bea54c04c81e1561d88",
                            "build-tools/35.0.0",frozenset(("android-15","35.0.0","android-35"))),
}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("unapproved SDK redirect")

def fetch(uri, dst, size, pinned):
    open_http=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),
                      urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    start=time.monotonic()
    size_read=0
    digest=hashlib.sha256()
    with open_http.open(uri,timeout=22) as r, dst.open("xb") as w:
        if r.status!=200 or r.geturl()!=uri: raise ValueError("unexpected SDK response")
        while part:=r.read(1048576):
            size_read+=len(part)
            if size_read>size or time.monotonic()-start>110: raise ValueError("SDK transfer bound")
            digest.update(part)
            w.write(part)
    if size_read!=size or digest.hexdigest()!=pinned: raise ValueError("SDK checksum mismatch")

def unzip(archive, dest, roots):
    dest.mkdir(parents=True,mode=0o700)
    with zipfile.ZipFile(archive) as z:
        records=z.infolist()
        if len(records)>12000 or sum(i.file_size for i in records)>450*2**20: raise ValueError("SDK archive size")
        seen=set()
        actual=set()
        for i in records:
            p=PurePosixPath(i.filename)
            if p.is_absolute() or "\\" in i.filename or ".." in p.parts or not p.parts or p.parts[0] not in roots:
                raise ValueError("SDK archive path")
            actual.add(p.parts[0])
            mode=i.external_attr>>16
            if i.is_dir():
                if stat.S_IFMT(mode) not in (0,stat.S_IFDIR): raise ValueError("SDK directory mode")
                continue
            if stat.S_IFMT(mode) not in (0,stat.S_IFREG) or len(p.parts)<2: raise ValueError("SDK member mode")
            rel=p.parts[1:]
            if rel in seen: raise ValueError("SDK duplicate path")
            seen.add(rel)
            out=dest.joinpath(*rel)
            out.parent.mkdir(parents=True,exist_ok=True)
            with out.open("xb") as w,z.open(i) as r: shutil.copyfileobj(r,w)
            out.chmod(0o700 if mode&0o111 else 0o600)
        if len(actual)!=1: raise ValueError("SDK root mismatch")

def stage(dest):
    os.umask(0o077)
    dest.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory() as td:
        for name,(size,digest,relative,roots) in PINS.items():
            down=Path(td,name)
            fetch(BASE+name,down,size,digest)
            unzip(down,dest/relative,roots)
    platform=dest/"platforms/android-35"
    tools=dest/"build-tools/35.0.0"
    if not (platform/"android.jar").is_file() or not re.search(r"^AndroidVersion\.ApiLevel=35\s*$",
          (platform/"source.properties").read_text(),re.M):
        raise ValueError("SDK platform identity")
    if not re.search(r"^Pkg\.Revision=35\.0\.0\s*$",(tools/"source.properties").read_text(),re.M):
        raise ValueError("SDK build tools identity")
    if not all(os.access(tools/n,os.X_OK) for n in ("aapt","aapt2","d8","zipalign","apksigner")):
        raise ValueError("SDK tool mode")
    print("official pinned Android SDK35 and Build Tools35: pass")

if __name__=="__main__":
    try: stage(Path(sys.argv[1]))
    except (ValueError,OSError,TypeError,IndexError,zipfile.BadZipFile):
        print("official pinned Android SDK unavailable")
        raise SystemExit(1)
