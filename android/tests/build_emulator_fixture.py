"""Build a test-only Android APK with an in-process VPS API fixture."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[2]
STUB = r"""
    private JSONObject fixtureVps;
    private volatile String fixtureOutcome = "";
    private boolean consumeFixtureOutcome(Intent testIntent) {
        String stage = testIntent.getStringExtra("offline_fixture_stage");
        if (!"rolled_back".equals(stage) && !"restart_pending".equals(stage) && !"ready".equals(stage)) return false;
        fixtureOutcome=stage; return true;
    }
    private static final String FIXTURE_FP = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    private Object vpsFixture(JSONObject request) throws JSONException {
        String op = request.getString("op");
        JSONObject body = request.optJSONObject("body");
        switch (op) {
            case "login": return new JSONObject().put("authorized",true);
            case "nodes": return new JSONObject().put("nodes",new JSONArray());
            case "controlServerRoster":
            case "recoveryCatalog": {
                if (!"GET".equals(request.getString("method")) || request.length()!=3 ||
                        request.opt("body")!=JSONObject.NULL) throw new JSONException("invalid signed read envelope");
                long now = System.currentTimeMillis()/1000;
                if ("controlServerRoster".equals(op)) return new JSONObject("{\"schema\":1,\"source\":\"control-ssh-registry-v1\",\"sourceRevision\":\"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc\",\"complete\":true,\"canRegister\":false,\"canDetach\":false,\"control\":{\"registered\":true,\"reachability\":\"unknown\",\"observedStatus\":\"unknown\",\"observedAt\":null,\"id\":\"CONTROL\",\"alias\":\"CONTROL\",\"managementAdmission\":\"self\"},\"items\":[{\"registered\":true,\"reachability\":\"unknown\",\"observedStatus\":\"unknown\",\"observedAt\":null,\"id\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"address\":\"192.0.2.33\",\"alias\":\"sample-test\",\"port\":22,\"managementAdmission\":\"not_admitted\",\"routeKind\":\"direct\",\"canDetach\":false}]}").put("generatedAt",now).put("expiresAt",now+1200);
                return new JSONObject("{\"schema\":1,\"independent\":false,\"restoreAllowed\":false,\"sources\":[{\"key\":\"control\",\"at\":\"TS\",\"maxAge\":86400,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"db\",\"at\":\"TS\",\"maxAge\":4500,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"standby\",\"at\":\"TS\",\"maxAge\":97200,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"nodes\",\"at\":\"TS\",\"maxAge\":96000,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"restored\",\"at\":\"TS\",\"maxAge\":691200,\"stage\":\"partial\",\"freshness\":\"fresh\",\"count\":null,\"history\":[],\"gaps\":[]},{\"key\":\"panel-restored\",\"at\":\"TS\",\"maxAge\":691200,\"stage\":\"partial\",\"freshness\":\"fresh\",\"count\":null,\"history\":[],\"gaps\":[]},{\"key\":\"heartbeat\",\"at\":\"TS\",\"maxAge\":210,\"stage\":\"probe\",\"freshness\":\"fresh\",\"count\":null,\"history\":[],\"gaps\":[\"observation\"]}],\"offsite\":[{\"key\":\"nl\",\"at\":\"TS\",\"maxAge\":86400,\"state\":\"verified\",\"count\":1},{\"key\":\"pl\",\"at\":\"TS\",\"maxAge\":86400,\"state\":\"verified\",\"count\":1}],\"roles\":[{\"key\":\"control\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"monitor\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"panel\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"shop\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"vpn\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"shadow\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"owner\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]}]}".replace("\"TS\"",Long.toString(now-50))).put("at",now);
            }
            case "healthSummary": {
                if (!"GET".equals(request.getString("method")) || request.length()!=3 ||
                        request.opt("body")!=JSONObject.NULL) throw new JSONException("invalid summary read");
                long now = System.currentTimeMillis()/1000;
                JSONObject sample = new JSONObject().put("key","bot").put("state","failed")
                        .put("source","Монитор бота").put("attemptAt",now).put("successAt",now-300)
                        .put("period",30).put("maxAge",120).put("observed","Обнаружен сбой")
                        .put("expected","Обработчик отвечает").put("reason","Проверка выявила ошибку")
                        .put("confidence","confirmed").put("evidence","Контейнер и обработчик");
                return new JSONObject().put("schema",1).put("at",now).put("items",new JSONArray().put(sample));
            }
            case "vpsWorkflowStatus": {
                JSONArray items = new JSONArray();
                if (fixtureVps != null) {
                    if ("safe".equals(fixtureVps.optString("mode")) && !fixtureOutcome.isEmpty()) {
                        fixtureVps.remove("confirmCommand"); fixtureVps.remove("deadline"); fixtureVps.remove("reason");
                        fixtureVps.put("retryAvailable",false).put("rebootRequired",false).put("canInstallNode",false);
                        if ("rolled_back".equals(fixtureOutcome)) {
                            fixtureVps.put("state","review").put("reason","safe_rolled_back").put("port",22)
                                .put("events",new JSONArray().put(new JSONObject().put("at",1700000000).put("label","Откат подтверждён")));
                        } else if ("restart_pending".equals(fixtureOutcome)) {
                            fixtureVps.put("state","prepared_restart_pending").put("rebootRequired",true);
                        } else if ("ready".equals(fixtureOutcome)) {
                            fixtureVps.put("state","ready").put("port",6187).put("serverId","node-fixture");
                        }
                        fixtureOutcome="";
                    }
                    JSONObject row = new JSONObject(fixtureVps.toString());
                    if (body == null) row.remove("bootstrapCommand");
                    items.put(row);
                }
                return new JSONObject().put("enabled",true).put("canEnroll",true).put("items",items);
            }
            case "vpsStartWorkflow":
                if (!"192.0.2.4".equals(body.optString("ip"))
                        || body.optInt("currentPort") != 22 || body.optInt("newPort") != 6187)
                    throw new JSONException("unexpected enrollment data");
                if (fixtureVps == null && "safe".equals(body.optString("mode")) && !body.has("workflowId") && "VPS-DRAFT".equals(body.optString("name"))) {
                    fixtureVps = new JSONObject(body.toString()).put("id","server-fixture")
                        .put("state","awaiting_fingerprint").put("canEdit",true);
                } else if (fixtureVps != null && !body.has("mode") && fixtureVps.optBoolean("canEdit")
                        && "server-fixture".equals(body.optString("workflowId"))
                        && "VPS-FIXTURE".equals(body.optString("name"))) {
                    fixtureVps.put("name",body.getString("name"));
                } else {
                    throw new JSONException("unexpected enrollment data");
                }
                return fixtureVps;
            case "vpsConfirmFingerprint":
                if (!FIXTURE_FP.equals(body.optString("fingerprint")) || !"server-fixture".equals(body.optString("workflowId")))
                    throw new JSONException("unexpected fingerprint");
                return fixtureVps.put("state","awaiting_access").put("canEdit",false).put("fingerprint",FIXTURE_FP)
                    .put("bootstrapCommand","printf 'CONTROL fixture only\\n'");
            case "vpsCheckAccess":
                if (!"server-fixture".equals(body.optString("workflowId")))
                    throw new JSONException("unexpected server");
                if ("awaiting_fingerprint".equals(fixtureVps.optString("state")))
                    return fixtureVps.put("candidateFingerprint",FIXTURE_FP);
                if ("safe".equals(fixtureVps.optString("mode"))) {
                    fixtureVps.remove("bootstrapCommand");
                    return fixtureVps.put("state","awaiting_owner").put("stage","prepare").put("currentPort",22)
                        .put("deadline",System.currentTimeMillis()/1000+900)
                        .put("confirmCommand","sudo /usr/bin/env SSH_CONNECTION=\"$SSH_CONNECTION\" /usr/bin/python3 -I -S -B /usr/local/libexec/phantom-vps-enrollment/guest.pyz confirm")
                        .put("canInstallNode",false);
                }
                return fixtureVps.put("state","prepared_restart_pending").put("stage","reboot")
                    .put("reason","manual_restart_required").put("retryAvailable",true).put("rebootRequired",true)
                    .put("steps",new JSONArray().put(new JSONObject().put("id","ssh")
                        .put("label","Проверка SSH").put("state","done").put("detail","Новый порт проверен")));
            case "vpsRetryWorkflow":
                if (!"server-fixture".equals(body.optString("workflowId"))
                        || !"prepared_restart_pending".equals(fixtureVps.optString("state")))
                    throw new JSONException("unexpected restart check");
                fixtureVps.remove("reason");
                return fixtureVps.put("state","ready").put("stage","done").put("serverId","node-fixture")
                    .put("canInstallNode",true).put("retryAvailable",false).put("rebootRequired",false);
            case "vpsInstallNode":
                if (!"node-fixture".equals(body.optString("id"))) throw new JSONException("unexpected node");
                return fixtureVps.put("state","installed");
            default: return new JSONObject().put("error","fixture_operation_unavailable");
        }
    }

"""

if __name__ == "__main__":
    if len(sys.argv) not in (2,3) or sys.argv[2:] not in ([],["--system-pin"]):
        raise SystemExit("Pass a directory for the fixture APK and optionally --system-pin")
    output = Path(sys.argv[1]).resolve()
    with tempfile.TemporaryDirectory(prefix="upravlenie-emulator-fixture-") as work:
        staged = Path(work)
        shutil.copytree(ROOT / "android", staged / "android", ignore=shutil.ignore_patterns("tests"))
        shutil.copytree(ROOT / "management" / "app", staged / "management" / "app")
        java = staged / "android" / "src" / "MainActivity.java"
        marker = "    private Object execute(String request) throws Exception{\n        guardBeforeSend();\n"
        guard = '        if(!BuildValues.ONLINE) return new JSONObject().put("error",OFFLINE);'
        source = java.read_text()
        if sys.argv[2:] == ["--system-pin"]:
            # The offline manifest strips every permission, including USE_BIOMETRIC.
            # Select the existing system PIN path in this test copy only. Its
            # generation, owner, freshness and activity-result checks stay intact.
            prompt = "if(Build.VERSION.SDK_INT>=30){systemPrompt(id);return;}"
            credential = 'createConfirmDeviceCredentialIntent("Подтвердите вход",null)'
            if source.count(prompt) != 1 or source.count(credential) != 1:
                raise SystemExit("Review the system credential flow before building this fixture.")
            source = source.replace(prompt, "if(BuildValues.ONLINE && Build.VERSION.SDK_INT>=30){systemPrompt(id);return;}")
        source = source.replace('onNewIntent(Intent i){', 'onNewIntent(Intent i){ if(consumeFixtureOutcome(i)) {super.onNewIntent(i);return;} ', 1)
        if source.count(marker + guard) != 1:
            raise SystemExit("Native offline guard moved. Update the isolated fixture.")
        source = source.replace(marker + guard, STUB + marker +
            "        if(!BuildValues.ONLINE) return vpsFixture(new JSONObject(request));")
        java.write_text(source)
        env = dict(os.environ, UPRAVLENIE_OUTPUT_DIR=str(output),
                   UPRAVLENIE_NODE_MODULES=str(ROOT / "management" / "node_modules"))
        subprocess.run(["bash", "android/build.sh", "--fixture"], cwd=staged, env=env, check=True)
