#!/usr/bin/env bash
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
sdk=$(realpath -- "$1")
deps=$(realpath -- "$2")
bin="$sdk/build-tools/35.0.0"
jar="$sdk/platforms/android-35/android.jar"
test -f "$jar"
grep -qx 'Pkg.Revision=35.0.0' "$bin/source.properties"
for t in aapt aapt2 d8 zipalign apksigner; do test -x "$bin/$t"; done
python3 -IB tools/verify_public.py
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work"/{assets,classes,dex,src}
cp app/assets/{index.html,qa.css} "$work/assets/"
cp app/src/{index.tsx,WorkflowCard.tsx,fixture.ts} "$work/src/"
ln -s -- "$deps" "$work/node_modules"
"$deps/@esbuild/linux-x64/bin/esbuild" "$work/src/index.tsx" --bundle --target=chrome100 --jsx=automatic --minify --outfile="$work/assets/qa.js" >/dev/null 2>&1
"$bin/aapt2" link -I "$jar" --manifest app/AndroidManifest.xml -A "$work/assets" -o "$work/base.apk" >/dev/null 2>&1
javac --release 8 -encoding UTF-8 -classpath "$jar" -d "$work/classes" app/java/QaActivity.java >/dev/null 2>&1
"$bin/d8" --min-api 26 --lib "$jar" --output "$work/dex" "$work/classes"/org/example/upravlenieqa/*.class >/dev/null 2>&1
"$deps/@esbuild/linux-x64/bin/esbuild" app/src/fixture.ts --bundle --platform=node --format=cjs --outfile="$work/fixture.cjs" >/dev/null 2>&1
node tools/test_fixture.cjs "$work/fixture.cjs"
zip -qj "$work/base.apk" "$work/dex/classes.dex"
"$bin/zipalign" -f -p 4 "$work/base.apk" "$work/aligned.apk"
openssl rand -base64 30 > "$work/secret"
keytool -genkeypair -alias ephemeral-qa -keyalg RSA -keysize 2048 -dname CN=Ephemeral-QA \
  -storetype PKCS12 -keystore "$work/qa.p12" -storepass:file "$work/secret" -keypass:file "$work/secret" \
  -validity 2 >/dev/null 2>&1
test_signer=$(keytool -exportcert -alias ephemeral-qa -keystore "$work/qa.p12" -storepass:file "$work/secret" | sha256sum | cut -d' ' -f1)
"$bin/apksigner" sign --v4-signing-enabled false --ks "$work/qa.p12" --ks-pass file:"$work/secret" \
  --out "$work/qa.apk" "$work/aligned.apk" >/dev/null 2>&1
"$bin/apksigner" verify --verbose --print-certs "$work/qa.apk" > "$work/verified"
grep -qx 'Number of signers: 1' "$work/verified"
grep -qx "Signer #1 certificate SHA-256 digest: $test_signer" "$work/verified"
"$bin/aapt" dump badging "$work/qa.apk" > "$work/badging"
grep -q "^package: name='org.example.upravlenieqa' " "$work/badging"
"$bin/aapt" dump permissions "$work/qa.apk" > "$work/permissions"
if grep -q '^uses-permission' "$work/permissions"; then exit 6; fi
printf '%s\n' 'offline QA APK: compiled, ephemeral signer verified, zero declared permissions' \
  'not installed, published, or delivered; runtime UI/production E2E not verified'
