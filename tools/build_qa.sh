#!/usr/bin/env bash
set -euo pipefail
exec 3>&1
exec >/dev/null 2>&1
umask 077
phase=bootstrap
work=
finish() {
  ret=$?
  trap - EXIT
  if [ "$ret" -ne 0 ]; then
    kind=unclassified
    if [ -n "$work" ] && [ -f "$work/tool.log" ]; then
      if grep -qiE 'could not resolve|cannot find module' "$work/tool.log"; then kind=module_resolution
      elif grep -qiE 'error linking|resource.*not found|manifest.*error' "$work/tool.log"; then kind=android_resource
      elif grep -qiE 'permission denied|cannot execute|exec format' "$work/tool.log"; then kind=tool_execution
      elif grep -qiE 'syntax error|unexpected .*token' "$work/tool.log"; then kind=source_syntax
      elif grep -qiE 'unknown option|unrecognized option|invalid flag' "$work/tool.log"; then kind=tool_option
      fi
    fi
    printf 'QA stopped: phase=%s class=%s exit=%s\n' "$phase" "$kind" "$ret" >&3
  fi
  if [ -n "$work" ]; then rm -rf -- "$work"; fi
  exit "$ret"
}
trap finish EXIT
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
phase=sdk_gate
sdk=$(realpath -- "$1")
deps=$(realpath -- "$2")
bin="$sdk/build-tools/35.0.0"
jar="$sdk/platforms/android-35/android.jar"
test -f "$jar"
grep -qx 'Pkg.Revision=35.0.0' "$bin/source.properties"
for t in aapt aapt2 d8 zipalign apksigner; do test -x "$bin/$t"; done
phase=source_gate
python3 -IB tools/verify_public.py
work=$(mktemp -d)
phase=workspace
mkdir -p "$work"/{assets,classes,dex,src}
cp app/assets/{index.html,qa.css} "$work/assets/"
cp app/src/{index.tsx,WorkflowCard.tsx,fixture.ts} "$work/src/"
ln -s -- "$deps" "$work/node_modules"
phase=app_bundle
"$deps/@esbuild/linux-x64/bin/esbuild" "$work/src/index.tsx" --bundle --target=chrome100 --jsx=automatic --minify --outfile="$work/assets/qa.js" > "$work/tool.log" 2>&1
phase=resource_link
"$bin/aapt2" link -I "$jar" --manifest app/AndroidManifest.xml -A "$work/assets" -o "$work/base.apk" > "$work/tool.log" 2>&1
phase=java_compile
javac --release 8 -encoding UTF-8 -classpath "$jar" -d "$work/classes" app/java/QaActivity.java > "$work/tool.log" 2>&1
phase=dex_compile
"$bin/d8" --min-api 26 --lib "$jar" --output "$work/dex" "$work/classes"/org/example/upravlenieqa/*.class > "$work/tool.log" 2>&1
phase=fixture_bundle
"$deps/@esbuild/linux-x64/bin/esbuild" app/src/fixture.ts --bundle --platform=node --format=cjs --outfile="$work/fixture.cjs" > "$work/tool.log" 2>&1
phase=fixture_test
node tools/test_fixture.cjs "$work/fixture.cjs"
printf '%s\n' 'synthetic QA fixture: input, duplicate, stale, ready and rollback passed' >&3
phase=apk_package
zip -qj "$work/base.apk" "$work/dex/classes.dex"
"$bin/zipalign" -f -p 4 "$work/base.apk" "$work/aligned.apk"
phase=fixture_key
openssl rand -base64 30 > "$work/secret"
keytool -genkeypair -alias ephemeral-qa -keyalg RSA -keysize 2048 -dname CN=Ephemeral-QA \
  -storetype PKCS12 -keystore "$work/qa.p12" -storepass:file "$work/secret" -keypass:file "$work/secret" \
  -validity 2 > "$work/tool.log" 2>&1
test_signer=$(keytool -exportcert -alias ephemeral-qa -keystore "$work/qa.p12" -storepass:file "$work/secret" | sha256sum | cut -d' ' -f1)
phase=apk_sign
"$bin/apksigner" sign --v4-signing-enabled false --ks "$work/qa.p12" --ks-pass file:"$work/secret" \
  --out "$work/qa.apk" "$work/aligned.apk" > "$work/tool.log" 2>&1
phase=apk_verify
"$bin/apksigner" verify --verbose --print-certs "$work/qa.apk" > "$work/verified"
grep -qx 'Number of signers: 1' "$work/verified"
grep -qx "Signer #1 certificate SHA-256 digest: $test_signer" "$work/verified"
phase=apk_identity
"$bin/aapt" dump badging "$work/qa.apk" > "$work/badging"
grep -q "^package: name='org.example.upravlenieqa' " "$work/badging"
"$bin/aapt" dump permissions "$work/qa.apk" > "$work/permissions"
if grep -q '^uses-permission' "$work/permissions"; then exit 6; fi
if [ "$#" -eq 3 ]; then
  phase=ephemeral_ui_handoff
  test "${QA_ANDROID_UI:-}" = true
  test -n "${RUNNER_TEMP:-}" && test -d "$RUNNER_TEMP" && test ! -L "$RUNNER_TEMP"
  test "$3" = "$RUNNER_TEMP/public-qa-offline-fixture.apk"
  python3 -IB - "$work/qa.apk" "$3" <<'PYINNER'
import os, shutil, sys
fd=os.open(sys.argv[2], os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW, 0o600)
with os.fdopen(fd,"wb") as out, open(sys.argv[1],"rb") as src:
    shutil.copyfileobj(src,out)
PYINNER
else
  test "$#" -eq 2
fi
printf '%s\n' 'offline QA APK: compiled, ephemeral signer verified, zero declared permissions' \
  'no release or artifact upload; any native UI proof is a separate opt-in check' >&3

