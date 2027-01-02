#!/usr/bin/env bash
set -euo pipefail
A="$GITHUB_WORKSPACE/android"; qa="$A/tests/observer-enroll"; bt="$ANDROID_HOME/build-tools/35.0.0"; jar="$ANDROID_HOME/platforms/android-35/android.jar"
mkdir -p class dex dist res/raw
printf 'https://localhost:18443\n' >res/raw/observer_origin.txt
printf 'OBS-ENROLL-1\n' >res/raw/observer_enrollment.txt
cp server-ca.der res/raw/observer_trust.crt
cp client-ca.der res/raw/observer_client_ca.crt
"$bt/aapt2" compile --dir res -o compiled.zip
javac -source 8 -target 8 -encoding UTF-8 -cp "$jar" -d class "$A/src"/{IndependentObservation,IndependentProfile,IndependentEnrollment}.java "$qa/EnrollmentLab.java"
jar cf classes.jar -C class .; "$bt/d8" --min-api 32 --lib "$jar" --output dex classes.jar
"$bt/aapt2" link -I "$jar" --manifest "$qa/AndroidManifest.xml" -o dist/raw.apk compiled.zip
(cd dex && zip -q "$OLDPWD/dist/raw.apk" classes.dex)
"$bt/zipalign" -f -p 4 dist/raw.apk dist/aligned.apk
keytool -genkeypair -keystore test-sign.p12 -storetype PKCS12 -storepass lab-only -keypass lab-only -alias synthetic -dname CN=Disposable -keyalg RSA -keysize 2048 -validity 1 >/dev/null 2>&1
"$bt/apksigner" sign --ks test-sign.p12 --ks-pass pass:lab-only --out dist/test.apk dist/aligned.apk
"$bt/apksigner" verify dist/test.apk
