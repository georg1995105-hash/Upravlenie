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
    if len(sys.argv) != 2:
        raise SystemExit("Pass a directory for the fixture APK")
    output = Path(sys.argv[1]).resolve()
    with tempfile.TemporaryDirectory(prefix="upravlenie-emulator-fixture-") as work:
        staged = Path(work)
        shutil.copytree(ROOT / "android", staged / "android", ignore=shutil.ignore_patterns("tests"))
        shutil.copytree(ROOT / "management" / "app", staged / "management" / "app")
        kind=os.environ.get("UPRAVLENIE_QA_RADIO_KIND", "")
        if kind not in ("internet", "network", "bridge"):
            raise SystemExit("isolated network probe needs a named fixture variant")
        gen=staged / "android" / "src" / "build_profile.py"
        gx=gen.read_text()
        anchor='        manifest=ET.tostring(tree,encoding="utf-8")'
        assert gx.count(anchor)==1
        names=["android.permission.INTERNET"] + ([] if kind=="internet" else ["android.permission.ACCESS_NETWORK_STATE"])
        # Temporary fixture generator only: production endpoint stays absent; all calls remain in-process.
        lines='\n'.join('        tree.insert(0, ET.Element("uses-permission",{"{http://schemas.android.com/apk/res/android}name":'+repr(v)+'}))' for v in names)
        gen.write_text(gx.replace(anchor,lines+'\n'+anchor))
        java = staged / "android" / "src" / "MainActivity.java"
        if kind=="bridge":
            jx=java.read_text()
            assert jx.count("    @Override protected void onResume(){")==1
            jx=jx.replace("    @Override protected void onResume(){","    // Report the presence of the OS default network, not reachability of CONTROL.\n    // No pings, transport filtering, background polling, or active network request.\n    private android.net.ConnectivityManager netManager;\n    private android.net.ConnectivityManager.NetworkCallback netCallback;\n    private Boolean lastNetworkOnline;\n    private void publishNetwork() {\n        if (netManager == null || web == null || isDestroyed()) return;\n        final boolean online = netManager.getActiveNetwork() != null;\n        if (lastNetworkOnline == null || lastNetworkOnline != online) {\n            lastNetworkOnline = online;\n            web.setNetworkAvailable(online);\n        }\n    }\n    private void watchNetwork() {\n        if (checkSelfPermission(android.Manifest.permission.ACCESS_NETWORK_STATE)\n                != android.content.pm.PackageManager.PERMISSION_GRANTED) return;\n        netManager = getSystemService(android.net.ConnectivityManager.class);\n        if (netManager == null || netCallback != null) return;\n        netCallback = new android.net.ConnectivityManager.NetworkCallback() {\n            @Override public void onAvailable(android.net.Network network) { publishNetwork(); }\n            @Override public void onLost(android.net.Network network) { publishNetwork(); }\n        };\n        netManager.registerDefaultNetworkCallback(netCallback, new Handler(Looper.getMainLooper()));\n        publishNetwork();\n    }\n    private void unwatchNetwork() {\n        if (netManager != null && netCallback != null) netManager.unregisterNetworkCallback(netCallback);\n        netCallback = null;\n        netManager = null;\n        lastNetworkOnline = null;\n    }\n"+"    @Override protected void onResume(){\n        watchNetwork();")
            anchor="super.onStop();"
            if anchor in jx:
                assert jx.count(anchor)==1
                jx=jx.replace(anchor,"unwatchNetwork();super.onStop();")
            else:
                jx=jx.replace("    @Override protected void onDestroy(){","    @Override protected void onStop(){unwatchNetwork();super.onStop();}\n    @Override protected void onDestroy(){")
            java.write_text(jx)
        marker = "    private Object execute(String request) throws Exception{\n"
        guard = '        if(!BuildValues.ONLINE) return new JSONObject().put("error",OFFLINE);'
        source = java.read_text()
        source = source.replace('onNewIntent(Intent i){', 'onNewIntent(Intent i){ if(consumeFixtureOutcome(i)) {super.onNewIntent(i);return;} ', 1)
        if source.count(marker + guard) != 1:
            raise SystemExit("Native offline guard moved. Update the isolated fixture.")
        source = source.replace(marker + guard, STUB + marker +
            "        if(!BuildValues.ONLINE) return vpsFixture(new JSONObject(request));")
        java.write_text(source)
        env = dict(os.environ, UPRAVLENIE_OUTPUT_DIR=str(output),
                   UPRAVLENIE_NODE_MODULES=str(ROOT / "management" / "node_modules"))
        subprocess.run(["bash", "android/build.sh", "--fixture"], cwd=staged, env=env, check=True)
