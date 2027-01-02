#!/usr/bin/env bash
set -euo pipefail
umask 077

caller=$PWD
from_caller(){ case "$1" in /*) printf '%s\n' "$1";; *) printf '%s/%s\n' "$caller" "$1";; esac; }
project=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$project")
mode=${1:-}
case "$mode" in
  --fixture|--bundle-only|--release) ;;
  *) printf 'Usage: %s --fixture | --bundle-only | --release\n' "$0" >&2; exit 2 ;;
esac
test "$#" -eq 1
outdir=$(from_caller "${UPRAVLENIE_OUTPUT_DIR:-"$repo/dist"}")
modules=${UPRAVLENIE_NODE_MODULES:-"$repo/management/node_modules"}
if [ ! -x "$modules/.bin/esbuild" ]; then
  printf '%s\n' 'Install the pinned dependencies under management/ first.' >&2; exit 2
fi
modules=$(cd "$modules" && pwd)
work=$(mktemp -d)
trap 'python3 -IB -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$work"' EXIT
cd "$work"
mkdir -p out/{ui,classes,dex,compiled} assets src
cp -R "$project/res" .
cp "$project/assets"/{index.html,Onest-LICENSE.txt} assets/
cp "$project/src"/{MainActivity.java,HealthEvents.java,HealthJob.java,IndependentObservation.java,IndependentNotice.java,IndependentProfile.java,IndependentEnrollment.java,OperationHistory.java,ServiceRepair.java,RoleApproval.java,CollectorPilot.java,ArchiveFence.java,ApkProvider.java,PaymentCalendar.java,RentalDates.java,RequestQueuePolicy.java,EntryVisibilityPolicy.java} src/
ln -s "$modules" out/node_modules
cp "$repo/management/app"/{mobile.tsx,model.ts,globals.css,graphics.tsx,subscription.tsx} out/ui/
cp "$project/src"/{start.tsx,request.ts,features.tsx,Operations.tsx,Servers.tsx,serverInventory.mjs,archivePending.mjs,Choice.tsx,Panel.tsx,NodeHistory.tsx,nodeHistoryView.mjs,HomeNodes.tsx,ShopPeriodPicker.tsx,Art.tsx,skin.css,fonts.css} out/ui/
cat "$repo/management/app/request.ts" >> out/ui/request.ts
sed -i 's/await navigator.clipboard.writeText(created.url)/window.Device.copy(created.url)/;s/placeholder="demo_user"/placeholder="Например, user123"/' out/ui/subscription.tsx
sed -i 's/target="_blank"/target="_self"/;s/dateText(n.due)/(n.source ? n.due.slice(0,10).split("-").reverse().join(".") : dateText(n.due))/;s/При изменении срока дата пересчитается./Уведомление в Telegram. При изменении срока дата пересчитается./' out/ui/mobile.tsx
python3 -B "$project/src/compose.py"
out/node_modules/.bin/esbuild out/ui/start.tsx --jsx=automatic --bundle --target=chrome100 --minify --outfile=assets/app.js
if [ "$mode" = --bundle-only ]; then
  mkdir -p "$outdir/assets"
  install -m 600 assets/{index.html,Onest-LICENSE.txt,app.js,app.css} "$outdir/assets/"
  exit 0
fi

sdk=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}
test -n "$sdk" || { printf '%s\n' 'Set ANDROID_SDK_ROOT.' >&2; exit 2; }
sdk=$(from_caller "$sdk")
bt="$sdk/build-tools/35.0.0"
jar="$sdk/platforms/android-35/android.jar"
test -s "$jar"
export PATH="$bt:$PATH"
for tool in aapt2 aapt d8 javac zip zipalign apksigner; do command -v "$tool" >/dev/null; done
if [ "$mode" = --release ]; then
  : "${UPRAVLENIE_PRIVATE_PROFILE:?Set the local private build profile}"
  : "${UPRAVLENIE_RELEASE_STORE:?Set the existing release keystore}"
  : "${UPRAVLENIE_RELEASE_STORE_PASSWORD_FILE:?Set the protected keystore password file}"
  : "${UPRAVLENIE_RELEASE_CERT_SHA256:?Set the expected production certificate SHA-256}"
  if [[ ! "$UPRAVLENIE_RELEASE_CERT_SHA256" =~ ^[0-9A-Fa-f]{64}$ ]]; then
    printf '%s\n' 'Invalid expected certificate digest.' >&2; exit 2
  fi
  python3 -B "$project/src/build_profile.py" release "$project/AndroidManifest.xml" "$work" --config "$(from_caller "$UPRAVLENIE_PRIVATE_PROFILE")"
  ks=$(from_caller "$UPRAVLENIE_RELEASE_STORE"); passfile=$(from_caller "$UPRAVLENIE_RELEASE_STORE_PASSWORD_FILE")
  outfile=Upravlenie.apk
else
  python3 -B "$project/src/build_profile.py" fixture "$project/AndroidManifest.xml" "$work"
  ks="$work/fixture.p12"; passfile="$work/fixture-pass"
  python3 -IB -c 'import secrets; print(secrets.token_urlsafe(24))' > "$passfile"
  keytool -genkeypair -storetype PKCS12 -keystore "$ks" -storepass:file "$passfile" \
    -alias offline-fixture -dname 'CN=Upravlenie offline fixture' -keyalg RSA -keysize 2048 -validity 365 >/dev/null 2>&1
  outfile=Upravlenie-fixture.apk
fi
if [ ! -s "$ks" ] || [ ! -s "$passfile" ]; then
  printf '%s\n' 'Signing inputs unavailable.' >&2; exit 2
fi
aapt2 compile --dir res -o out/compiled/
aapt2 link -I "$jar" --manifest AndroidManifest.xml -A assets -o out/base.apk out/compiled/*.flat
javac -J-Xmx200m -encoding UTF-8 --release 8 -classpath "$jar" -d out/classes src/*.java
d8 --min-api 26 --lib "$jar" --output out/dex out/classes/pro/veor/upravlenie/*.class
zip -qj out/base.apk out/dex/classes.dex
zipalign -f -p 4 out/base.apk out/aligned.apk
sign=(apksigner sign --ks "$ks" --ks-pass "file:$passfile")
if [ "$mode" = --release ] && [ -n "${UPRAVLENIE_RELEASE_KEY_ALIAS:-}" ]; then
  sign+=(--ks-key-alias "$UPRAVLENIE_RELEASE_KEY_ALIAS")
fi
if [ "$mode" = --release ] && [ -n "${UPRAVLENIE_RELEASE_KEY_PASSWORD_FILE:-}" ]; then
  sign+=(--key-pass "file:$(from_caller "$UPRAVLENIE_RELEASE_KEY_PASSWORD_FILE")")
fi
"${sign[@]}" --out "$outfile" out/aligned.apk
apksigner verify --verbose --print-certs "$outfile" > out/signature.txt
grep -qx 'Number of signers: 1' out/signature.txt
if [ "$mode" = --release ]; then
  grep -qx "Signer #1 certificate SHA-256 digest: ${UPRAVLENIE_RELEASE_CERT_SHA256,,}" out/signature.txt
fi
aapt dump badging "$outfile" | sed -n '1p'
mkdir -p "$outdir"
install -m 600 "$outfile" "$outdir/$outfile"
if [ -f "$outfile.idsig" ]; then install -m 600 "$outfile.idsig" "$outdir/$outfile.idsig"; fi
sha256sum "$outdir/$outfile"

