#!/usr/bin/env python3
"""Stage only the approved Google Android runtime in a disposable runner."""
import importlib.util
import os
import re
import shutil
import stat
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

BASE = "https://dl.google.com/android/repository/"
ITEMS = (
    ("emulator-linux_x64-16970787.zip", 350068887,
     "a4405349d8a9c52136ab7861e5331dc40e85574bd91cb8889a298a2ff4c52e26", "emulator", "emulator"),
    ("sys-img/android/x86_64-36_r02.zip", 844217077,
     "e1b9d9fb665001ef27b16e57d8762a2d54aec6bff617e17506edb8676667b9da", "x86_64", "system-images/android-36/default/x86_64"),
    ("platform-tools_r37.0.4-linux.zip", 9562182,
     "dc3b78d8707b2163a510bc6a4715315e7735df71282d5112544fceeb96ad9ec8", "platform-tools", "platform-tools"),
)

PHASES=frozenset(("runner_preflight","emulator_fetch","emulator_extract","image_fetch","image_extract","adb_fetch","adb_extract","runtime_executable","image_identity"))
phase="runner_preflight"

def set_phase(value):
    global phase
    if value not in PHASES:
        raise ValueError("unapproved_stage")
    phase=value

def verified_image(image):
    props=(image/"source.properties").read_text()
    if not (re.search(r"^AndroidVersion\.ApiLevel=36\s*$",props,re.M)
            and re.search(r"^SystemImage\.Abi=x86_64\s*$",props,re.M)
            and re.search(r"^SystemImage\.TagId=default\s*$",props,re.M)
            and re.search(r"^Pkg\.Revision=2\s*$",props,re.M)):
        raise ValueError("runtime_image_identity")
    required=("system.img","vendor.img","kernel-ranchu","ramdisk.img","data/empty_data_disk")
    if any(not (image/f).is_file() or (image/f).is_symlink() or (image/f).stat().st_size==0 for f in required):
        raise ValueError("runtime_image_layout")
    # Rev 2 is intentionally shipped without userdata.img. The pinned
    # emulator consumes this stock marker to create a fresh empty data disk.
    data=image/"data/empty_data_disk"
    if data.stat().st_size>1024 or b"keep the data partition empty" not in data.read_bytes():
        raise ValueError("runtime_empty_data_layout")

def checked_extract(archive, dest, prefix):
    dest.mkdir(mode=0o700, parents=True)
    with zipfile.ZipFile(archive) as z:
        records = z.infolist()
        if len(records) > 9000 or sum(i.file_size for i in records) > 7 * 2**30:
            raise ValueError("archive_bounds")
        seen = set()
        for i in records:
            p = PurePosixPath(i.filename)
            if p.is_absolute() or not p.parts or p.parts[0] != prefix or "\\" in i.filename or ".." in p.parts:
                raise ValueError("archive_path")
            mode = i.external_attr >> 16
            if i.is_dir():
                if stat.S_IFMT(mode) not in (0, stat.S_IFDIR):
                    raise ValueError("archive_dir_mode")
                continue
            rel = p.parts[1:]
            if not rel or rel in seen or stat.S_IFMT(mode) not in (0, stat.S_IFREG):
                raise ValueError("archive_type_or_duplicate")
            seen.add(rel)
            out = dest.joinpath(*rel)
            out.parent.mkdir(parents=True, exist_ok=True)
            with out.open("xb") as f, z.open(i) as r:
                shutil.copyfileobj(r, f)
            out.chmod(0o700 if mode & 0o111 else 0o600)

def stage(dest):
    if dest.exists() or dest.is_symlink() or not dest.is_absolute() or shutil.disk_usage(dest.parent).free < 9 * 2**30:
        raise ValueError("runtime_path_or_disk")
    if len(os.sched_getaffinity(0)) < 2:
        raise ValueError("runner_cpu")
    spec = importlib.util.spec_from_file_location("public_fixed_sdk_input", Path(__file__).with_name("stage_sdk.py"))
    fixed = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixed)
    dest.mkdir(mode=0o700)
    for label,(name,size,sha,prefix,relative) in zip(("emulator","image","adb"),ITEMS):
        with tempfile.TemporaryDirectory(dir=dest) as d:
            archive = Path(d, "vendor.zip")
            set_phase(label+"_fetch")
            fixed.fetch(BASE + name,archive,size,sha)
            set_phase(label+"_extract")
            checked_extract(archive, dest / relative, prefix)
    set_phase("runtime_executable")
    if not os.access(dest / "emulator/emulator",os.X_OK) or not os.access(dest / "platform-tools/adb",os.X_OK):
        raise ValueError("runtime_executable")
    image = dest / "system-images/android-36/default/x86_64"
    set_phase("image_identity")
    verified_image(image)
    print("android_ui_stage: three official pinned archives and API36 x86_64 image verified")

if __name__ == "__main__":
    os.umask(0o077)
    try:
        if len(sys.argv) != 2:
            raise ValueError("single_stage_path")
        stage(Path(sys.argv[1]))
    except (ValueError, OSError, TypeError, ImportError, zipfile.BadZipFile):
        print("android_ui_stage: verified vendor runtime unavailable; phase="+phase)
        raise SystemExit(1)

