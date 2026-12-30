# Next-release source-only checks (not .19)
Focused synthetic checks, no network/real payment:
- node --test android/tests/requestSafety.test.mjs android/tests/financeProjection.test.mjs android/tests/shopPeriods.test.mjs android/tests/shopFreshness.test.mjs
- javac -d <temporary-dir> android/src/RequestQueuePolicy.java android/tests/RequestQueuePolicyTest.java; java -cp <temporary-dir> pro.veor.upravlenie.RequestQueuePolicyTest
- Actual GitHub-hosted AVD bridge acceptance: blocked long read + queued write, ensure expired locally or unknown with one safe GET; no delayed mutation after JS timeout/lock or duplicate click. Actual native timer wrappers are preserved. No fake production changes.
Finance uses same Moscow paid projection; unknown fees and missing expense sources do not masquerade as exact profit, current monthly expense plan is not history. Open old and new same installation without clearing data; test stale source/rollover and calendar behaviour.
This branch is source-only; no APK, signing, OTA, CI or production changes.