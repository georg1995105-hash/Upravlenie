set -euo pipefail
A="$GITHUB_WORKSPACE/android"; qa="$A/tests/observer"; bt="$ANDROID_HOME/build-tools/35.0.0"; jar="$ANDROID_HOME/platforms/android-35/android.jar"
mkdir -p class dex assets dist res/raw; cp client.p12 assets/; cp ca.pem res/raw/observer_trust.crt
printf 'https://localhost:18443\n' >res/raw/observer_origin.txt
"$bt/aapt2" compile --dir res -o compiled.zip
printf '%s\n' 'package pro.veor.upravlenie; final class BuildValues{static final String LINK_SCHEME="synthetic-observer";}' > BuildValues.java
javac -source 8 -target 8 -encoding UTF-8 -cp "$jar" -d class "$A/src"/Independent*.java "$qa"/{Lab,LabScreen}.java BuildValues.java
jar cf classes.jar -C class .; "$bt/d8" --min-api 32 --lib "$jar" --output dex classes.jar
"$bt/aapt2" link -I "$jar" --manifest "$qa/AndroidManifest.xml" -A assets -o dist/raw.apk compiled.zip
(cd dex && zip -q "$OLDPWD/dist/raw.apk" classes.dex)
"$bt/zipalign" -f -p 4 dist/raw.apk dist/aligned.apk
keytool -genkeypair -keystore test-sign.p12 -storetype PKCS12 -storepass lab-only -keypass lab-only -alias synthetic -dname CN=Disposable -keyalg RSA -keysize 2048 -validity 1 >/dev/null 2>&1
"$bt/apksigner" sign --ks test-sign.p12 --ks-pass pass:lab-only --out dist/test.apk dist/aligned.apk
"$bt/apksigner" verify dist/test.apk

# The independent accessibility probe targets only its own disposable instrumentation process.
mkdir -p pro/cls pro/dex
javac -source 8 -target 8 -encoding UTF-8 -cp "$jar" -d pro/cls "$qa/Probe.java"
jar cf pro/probe.jar -C pro/cls .; "$bt/d8" --min-api 32 --lib "$jar" --output pro/dex pro/probe.jar
"$bt/aapt2" link -I "$jar" --manifest "$qa/ProbeManifest.xml" -o pro/raw.apk
(cd pro/dex && zip -q "../raw.apk" classes.dex)
"$bt/zipalign" -f -p 4 pro/raw.apk pro/aligned.apk
"$bt/apksigner" sign --ks test-sign.p12 --ks-pass pass:lab-only --out dist/probe.apk pro/aligned.apk
"$bt/apksigner" verify dist/probe.apk
