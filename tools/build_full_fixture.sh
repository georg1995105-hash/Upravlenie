#!/usr/bin/env bash
# Build only the independently reviewed public offline variant. No release sign keys.
set -euo pipefail
umask 077
exec 3>&1
exec >/dev/null 2>&1
phase=arguments
work=
finish() {
  ret=$?
  trap - EXIT
  if [ "$ret" -ne 0 ]; then printf 'full_client_fixture: %s fail (exit %s)\n' "$phase" "$ret" >&3; fi
  if [ -n "$work" ]; then rm -rf -- "$work"; fi
  exit "$ret"
}
trap finish EXIT
test "$#" -eq 3
test "${QA_FULL_CLIENT_UI:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test -n "${RUNNER_TEMP:-}" && test -d "$RUNNER_TEMP" && test ! -L "$RUNNER_TEMP"
sdk="$RUNNER_TEMP/public-qa-sdk"
modules="$RUNNER_TEMP/public-qa-node/node_modules"
out="$RUNNER_TEMP/public-qa-offline-fixture.apk"
test "$1" = "$sdk" && test "$2" = "$modules" && test "$3" = "$out"
test -d "$sdk" && test -d "$modules" && test ! -e "$out"
work=$(mktemp -d "$RUNNER_TEMP/public-full-client-XXXXXX")
mkdir -m 700 -- "$work/home" "$work/out" "$work/source"
app_src="$work/source"
pin=548c9cc23ebf9c6baeb5e89df0fe1f87fdc6ae84
phase=public_source_pin
git_public() {
  env -i HOME="$work/home" PATH=/usr/bin:/bin LC_ALL=C.UTF-8 GIT_CONFIG_NOSYSTEM=1 \
    GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 /usr/bin/git \
    -C "$app_src" -c credential.helper= -c core.hooksPath=/dev/null -c protocol.file.allow=never "$@"
}
git_public init --quiet
git_public fetch --depth=1 --no-tags 'https://github.com/georg1995105-hash/Upravlenie.git' 'refs/heads/android' </dev/null
test "$(git_public rev-parse --verify FETCH_HEAD)" = "$pin"
git_public -c advice.detachedHead=false checkout --detach "$pin"
test "$(git_public rev-parse --verify HEAD)" = "$pin"
test ! -e "$app_src/.gitmodules"
printf '%s\n' 'full_client_fixture: exact public android source pass' >&3
phase=dependency_gate
python3 -IB - "$app_src/management/package-lock.json" "$modules" <<'PY'
import json,sys
from pathlib import Path
src,root=map(Path,sys.argv[1:])
product=json.loads(src.read_text())["packages"]
pinned=json.loads(Path("tools/npm-lock.json").read_text())
assert len(pinned)==6
for k,p in pinned.items():
    expected=product["node_modules/"+k]
    assert all(expected[f]==p[f] for f in ("version","resolved","integrity"))
    local=json.loads((root/k/"package.json").read_text())
    assert local["name"]==k and local["version"]==p["version"]
PY
test -x "$modules/esbuild/bin/esbuild"
mkdir -m 700 -- "$modules/.bin"
ln -s -- ../esbuild/bin/esbuild "$modules/.bin/esbuild"
phase=fixture_build
env -i HOME="$work/home" PATH="$PATH" JAVA_HOME="${JAVA_HOME:-}" LC_ALL=C.UTF-8 \
  ANDROID_SDK_ROOT="$sdk" UPRAVLENIE_NODE_MODULES="$modules" UPRAVLENIE_OUTPUT_DIR="$work/out" \
  /usr/bin/bash "$app_src/android/build.sh" --fixture
apk="$work/out/Upravlenie-fixture.apk"
test -s "$apk" && test ! -L "$apk"
phase=static_apk_gate
python3 -IB - "$sdk/build-tools/35.0.0" "$apk" "$out" <<'PY'
import os,re,shutil,subprocess,sys,zipfile
from pathlib import Path
sdk,apk,out=map(Path,sys.argv[1:])
def call(p,*a):
 return subprocess.run([str(sdk/p),*map(str,a)],check=True,timeout=12,
     stdout=subprocess.PIPE,stderr=subprocess.DEVNULL).stdout.decode(errors="strict")
name="pro.veor.upravlenie.fixture"
activity="pro.veor.upravlenie.MainActivity"
bad=call("aapt","dump","badging",apk)
per=call("aapt","dump","permissions",apk)
xml=call("aapt","dump","xmltree",apk,"AndroidManifest.xml")
sig=call("apksigner","verify","--verbose","--print-certs",apk)
assert f"package: name='{name}' versionCode='15' versionName='1.1.11'" in bad
assert f"launchable-activity: name='{activity}'" in bad and "sdkVersion:'26'" in bad and "targetSdkVersion:'35'" in bad
assert not re.search(r"^uses-permission",per,re.M)
assert not re.search(r"^\s*E: (?:uses-permission[^\s]*|receiver|service)\b",xml,re.M)
assert not re.search(r"android\.intent\.action\.(?:BOOT_COMPLETED|LOCKED_BOOT_COMPLETED)",xml)
assert "Number of signers: 1" in sig and "CN=Upravlenie offline fixture" in sig
groups=re.split(r"^\s*E:\s",xml,flags=re.M)
providers=[g for g in groups if g.startswith("provider ")]
assert len(providers)==1 and re.search(r"android:exported.+?=\s*\(type [^)]*\)0x0\b",providers[0])
with zipfile.ZipFile(apk) as z:
 assert z.testzip() is None and not any(k.lower().endswith((".key",".p12",".jks")) for k in z.namelist())
fd=os.open(out,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
with os.fdopen(fd,"wb") as w,apk.open("rb") as r: shutil.copyfileobj(r,w)
PY
printf '%s\n' 'full_client_fixture: APK 1.1.11/15, launcher, ephemeral signer and zero permission/receiver/service pass' >&3
