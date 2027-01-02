"""Build a test-only Android APK with an in-process VPS API fixture."""
import os
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def forecast_sample():
    today=datetime.now(timezone(timedelta(hours=3))).date()
    raw=Path(__file__).with_name('expense-forecast-fixture.json').read_text(encoding='utf-8')
    for day in (9,12,21):
        raw=raw.replace(f'@D{day:02d}@',(today+timedelta(days=day)).isoformat())
    assert '@D' not in raw
    return json.loads(raw)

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
            case "nodes":
                if (!"GET".equals(request.getString("method")) || request.opt("body")!=JSONObject.NULL)
                    throw new JSONException("invalid nodes request");
                return new JSONObject().put("demo",true).put("nodes",new JSONArray("[{\"name\":\"Амстердам\",\"cc\":\"NL\",\"place\":\"Нидерланды\",\"provider\":\"Север\",\"price\":\"€ 8\",\"service\":\"работает\",\"state\":\"Онлайн\",\"uptime\":86405,\"due\":\"2020-04-03T00:00:00Z\",\"source\":true,\"uuid\":\"c781aa36-5888-4e8d-81ca-123456789ab0\",\"alias\":\"\",\"load\":15,\"memory\":42,\"online\":3,\"custom\":\"\",\"url\":\"\"},{\"name\":\"Варшава\",\"cc\":\"PL\",\"place\":\"Польша\",\"provider\":\"Запад\",\"price\":\"€ 6\",\"service\":\"остановлена\",\"state\":\"Офлайн\",\"uptime\":0,\"due\":null,\"source\":false,\"uuid\":\"c781aa36-5888-4e8d-81ca-123456789ab1\",\"alias\":\"\",\"load\":15,\"memory\":42,\"online\":3,\"custom\":\"\",\"url\":\"\"},{\"name\":\"Хельсинки\",\"cc\":\"FI\",\"place\":\"Финляндия\",\"provider\":\"Восток\",\"price\":\"€ 10\",\"service\":\"нет данных\",\"state\":\"Онлайн\",\"uptime\":0,\"due\":null,\"source\":false,\"uuid\":\"c781aa36-5888-4e8d-81ca-123456789ab2\",\"alias\":\"\",\"load\":15,\"memory\":42,\"online\":3,\"custom\":\"\",\"url\":\"\"}]"));
            case "serverPassports": {
                if(!"GET".equals(request.getString("method")) || request.length()!=3 ||
                        request.opt("body")!=JSONObject.NULL)throw new JSONException("invalid passport request");
                long at=System.currentTimeMillis()/1000;
                JSONObject result=new JSONObject("{\"schema\":1,\"view\":\"serverPassports\",\"status\":\"partial\",\"reason\":\"incomplete\",\"checkedAt\":1800000000,\"expiresAt\":1800000120,\"sourceRevision\":\"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc\",\"items\":[{\"rowId\":\"CONTROL\",\"surveyedAt\":1800000000,\"os\":\"debian\",\"version\":\"12\",\"cpu\":\"aarch64\",\"cores\":4,\"ramBytes\":4294967296,\"diskBytes\":10737418240,\"diskFreeBytes\":7516192768,\"services\":[],\"containers\":[\"agent\"],\"roles\":[{\"purpose\":\"control\",\"activeVpn\":null}]},{\"rowId\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"surveyedAt\":1800000000,\"os\":\"ubuntu\",\"version\":\"24.04\",\"cpu\":\"x86_64\",\"cores\":4,\"ramBytes\":4294967296,\"diskBytes\":10737418240,\"diskFreeBytes\":7516192768,\"services\":[\"dns\",\"web\"],\"containers\":[],\"roles\":[{\"purpose\":\"vpn\",\"activeVpn\":null}]}]}");
                result.put("checkedAt",at).put("expiresAt",at+120);
                JSONArray rows=result.getJSONArray("items");
                for(int i=0;i<rows.length();++i)rows.getJSONObject(i).put("surveyedAt",at);
                return result;
            }
            case "controlServerRoster":
            case "recoveryCatalog": {
                if (!"GET".equals(request.getString("method")) || request.length()!=3 ||
                        request.opt("body")!=JSONObject.NULL) throw new JSONException("invalid signed read envelope");
                long now = System.currentTimeMillis()/1000;
                if ("controlServerRoster".equals(op)) return new JSONObject("{\"schema\":1,\"source\":\"control-ssh-registry-v1\",\"sourceRevision\":\"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc\",\"complete\":true,\"canRegister\":false,\"canDetach\":false,\"control\":{\"registered\":true,\"reachability\":\"unknown\",\"observedStatus\":\"unknown\",\"observedAt\":null,\"id\":\"CONTROL\",\"alias\":\"CONTROL\",\"managementAdmission\":\"self\"},\"items\":[{\"registered\":true,\"reachability\":\"unknown\",\"observedStatus\":\"unknown\",\"observedAt\":null,\"id\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"address\":\"192.0.2.33\",\"alias\":\"sample-test\",\"port\":22,\"managementAdmission\":\"not_admitted\",\"routeKind\":\"direct\",\"canDetach\":false}]}").put("generatedAt",now).put("expiresAt",now+1200);
                return new JSONObject("{\"schema\":1,\"independent\":false,\"restoreAllowed\":false,\"sources\":[{\"key\":\"control\",\"at\":\"TS\",\"maxAge\":86400,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"db\",\"at\":\"TS\",\"maxAge\":4500,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"standby\",\"at\":\"TS\",\"maxAge\":97200,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"nodes\",\"at\":\"TS\",\"maxAge\":96000,\"stage\":\"verified\",\"freshness\":\"fresh\",\"count\":1,\"history\":[{\"at\":\"TS\",\"current\":true}],\"gaps\":[]},{\"key\":\"restored\",\"at\":\"TS\",\"maxAge\":691200,\"stage\":\"partial\",\"freshness\":\"fresh\",\"count\":null,\"history\":[],\"gaps\":[]},{\"key\":\"panel-restored\",\"at\":\"TS\",\"maxAge\":691200,\"stage\":\"partial\",\"freshness\":\"fresh\",\"count\":null,\"history\":[],\"gaps\":[]},{\"key\":\"heartbeat\",\"at\":\"TS\",\"maxAge\":210,\"stage\":\"probe\",\"freshness\":\"fresh\",\"count\":null,\"history\":[],\"gaps\":[\"observation\"]}],\"offsite\":[{\"key\":\"nl\",\"at\":\"TS\",\"maxAge\":86400,\"state\":\"verified\",\"count\":1},{\"key\":\"pl\",\"at\":\"TS\",\"maxAge\":86400,\"state\":\"verified\",\"count\":1}],\"roles\":[{\"key\":\"control\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"monitor\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"panel\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"shop\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"vpn\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"shadow\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]},{\"key\":\"owner\",\"state\":\"blocked\",\"gaps\":[\"full_trial\"]}]}".replace("\"TS\"",Long.toString(now-50))).put("at",now);
            }
            case "paymentReview": {
                if (!"GET".equals(request.getString("method")) || request.length()!=3 ||
                        request.opt("body")!=JSONObject.NULL) throw new JSONException("invalid review request");
                long seen=System.currentTimeMillis()/1000;
                return new JSONObject("{\"schema\":1,\"windowDays\":7,\"complete\":false,\"panelChecked\":true,\"providerChecked\":false,\"methodAvailable\":null,\"total\":5,\"counts\":{\"withoutAccess\":1,\"period\":1,\"tariff\":1,\"uncertain\":1,\"historical\":1,\"other\":0,\"resolved\":1}}").put("checkedAt",seen).put("validUntil",seen+2100);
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

def stage_event_fixture(staged):
    # The normal fixture still has zero permissions. The separate synthetic
    # package can notify, but has no network permission, endpoint or owner key.
    src=staged/'android/src'
    build=src/'build_profile.py'
    profile=build.read_text()
    for before,after in [
        ('FIXTURE_ID=RELEASE_ID+".fixture"','FIXTURE_ID=RELEASE_ID+".events"'),
        ('FIXTURE_SCHEME=RELEASE_SCHEME+"fixture"','FIXTURE_SCHEME=RELEASE_SCHEME+"events"'),
        ('app.findall("receiver")+app.findall("service")','app.findall("receiver")'),
        ('        manifest=ET.tostring(tree,encoding="utf-8")',
         '        tree.insert(1,ET.Element("uses-permission",{A+"name":"android.permission.POST_NOTIFICATIONS"}))\n'
         '        manifest=ET.tostring(tree,encoding="utf-8")')]:
        assert profile.count(before)==1,'Review event fixture profile input '+before
        profile=profile.replace(before,after)
    build.write_text(profile)
    job=src/'HealthJob.java'
    source=job.read_text()
    guard='static boolean supported(){return BuildValues.ONLINE;}'
    assert source.count(guard)==1
    source=source.replace(guard,'static boolean supported(){return true;}')
    start=source.index('        private String fetch()throws Exception {')
    end=source.index('\n    }\n\n    private static long post(',start)
    sample=Path(__file__).with_name('synthetic_events.java.txt').read_text()
    source=source[:start]+sample+source[end:]
    assert 'openConnection(' not in source and 'AndroidKeyStore' not in source
    # Invalidate the captured epoch after the ordinary guard, before either
    # externally visible effect. The production methods must still reject it.
    effect='                if(params==null)schedule(app,this);'
    assert source.count(effect)==1
    source=source.replace(effect,'''                if("race".equals(app.getSharedPreferences("settings",Context.MODE_PRIVATE).getString("fixture.case","")))
                    revoke(app);
'''+effect)
    job.write_text(source)

if __name__ == "__main__":
    collector_test=sys.argv[2:]==['--system-pin','--collector']
    if collector_test:
        if os.environ.get('RUNNER_ENVIRONMENT')!='github-hosted' or os.environ.get('UPRAVLENIE_QA_ARCHIVE')!='1':
            raise SystemExit('Only the disposable GitHub-hosted credential fixture can test collector consent')
        sys.argv.pop()
    bridge_test=sys.argv[2:]==['--system-pin','--role','--bridge-epoch']
    if bridge_test:
        if os.environ.get('RUNNER_ENVIRONMENT')!='github-hosted' or os.environ.get('UPRAVLENIE_QA_ARCHIVE')!='1':
            raise SystemExit('Only the disposable GitHub-hosted credential fixture can test owner epochs')
        sys.argv.pop()
    role_test=sys.argv[2:]==['--system-pin','--role']
    if role_test:
        if os.environ.get('RUNNER_ENVIRONMENT')!='github-hosted' or os.environ.get('UPRAVLENIE_QA_ARCHIVE')!='1':
            raise SystemExit('Only the disposable GitHub-hosted credential fixture can test typed role consent')
        sys.argv.pop()
    events=sys.argv[2:]==['--system-pin','--events']
    if events:
        if os.environ.get('RUNNER_ENVIRONMENT')!='github-hosted' or os.environ.get('UPRAVLENIE_QA_ARCHIVE')!='1':
            raise SystemExit('Only the disposable GitHub-hosted credential fixture can test notifications')
        sys.argv.pop()
        marker='        String stage = testIntent.getStringExtra("offline_fixture_stage");'
        assert STUB.count(marker)==1
        STUB=STUB.replace(marker,'''        String sample=testIntent.getStringExtra("event_fixture");
        if(sample!=null&&sample.matches("outage|unsupported|lost|invalid|truncated|window|restored|denied|race")){
            prefs().edit().putString("fixture.case",sample).commit();return true;
        }
'''+marker)
    if os.environ.get('UPRAVLENIE_QA_ARCHIVE')=='1':
        if sys.argv[2:]!=['--system-pin']:raise SystemExit('archive fixture requires disposable PIN')
        # Only the disposable credential fixture has an admitted test placement.
        assert STUB.count(r'\"managementAdmission\":\"not_admitted\",\"routeKind\":\"direct\"')==1
        STUB=STUB.replace(r'\"managementAdmission\":\"not_admitted\",\"routeKind\":\"direct\"',
                          r'\"managementAdmission\":\"allowed\",\"routeKind\":\"direct\"')
        change=r'''                if(++surveys>1){
                    roleSurveyAt=at-10;
                    result.put("checkedAt",roleSurveyAt).put("expiresAt",at+110);
                    for(int i=0;i<rows.length();++i)rows.getJSONObject(i).put("surveyedAt",roleSurveyAt);
                    result.put("status","ok").put("reason","ok");
                    rows.getJSONObject(1).getJSONArray("roles").getJSONObject(0).put("activeVpn",true);
                    rows.getJSONObject(1).getJSONArray("containers").put("vpn");
                }
'''
        marker='                for(int i=0;i<rows.length();++i)rows.getJSONObject(i).put("surveyedAt",at);\n'
        assert STUB.count(marker)==1
        STUB='    private int surveys=0; private long roleSurveyAt;\n'+STUB.replace(marker,marker+change)
        operation=r'''            case "serviceRepairAvailability": {
                if(!"GET".equals(request.getString("method")) || request.length()!=3 ||
                     request.opt("body")!=JSONObject.NULL||surveys<2)throw new JSONException("bad service read");
                long at=System.currentTimeMillis()/1000;
                return new JSONObject().put("schema",1).put("view","serviceRepairAvailability")
                    .put("scenario","vpn.start.stopped").put("rowId","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
                    .put("sourceRevision","cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc")
                    .put("passportAt",roleSurveyAt).put("observedAt",new JSONArray().put(at-8).put(at-2)).put("checkedAt",at).put("expiresAt",at+50)
                    .put("repairRef","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
                    .put("canPrepare",true).put("execute",false).put("requiresConfirmation",true)
                    .put("status","available").put("reason","ready").put("sources",new JSONArray());
            }
'''
        STUB=STUB.replace('            case "serverPassports": {',operation+'            case "serverPassports": {')
        assert STUB.count('            case "vpsWorkflowStatus": {')==1
        STUB='    private boolean droppedArchive=false;\n    private static final String QA_ARCHIVE="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";\n    private static final String QA_BEFORE="1111111111111111111111111111111111111111111111111111111111111111";\n    private static final String QA_AFTER="2222222222222222222222222222222222222222222222222222222222222222";\n    private static final String QA_PROOF="3333333333333333333333333333333333333333333333333333333333333333";\n    private JSONObject archiveFixture() throws JSONException {\n        long now=System.currentTimeMillis()/1000;\n        int n=prefs().getInt("fixture.archives",0);\n        if(n>1 || droppedArchive)throw new JSONException("fixture reply unavailable");\n        JSONObject row=new JSONObject().put("id",QA_ARCHIVE).put("name","Test Archive").put("ip","192.0.2.77")\n            .put("updatedAt",1700000000).put("mode","safe").put("state","ready").put("port",22);\n        JSONObject result=new JSONObject().put("enabled",true).put("canArchiveEnrollment",true).put("canEnroll",false);\n        if(n==1){\n            long when=prefs().getLong("fixture.archivedAt",0);\n            if(!prefs().getBoolean("fixture.seen",false)){\n                String stored=archives().pending();\n                if(!stored.contains(QA_ARCHIVE)||stored.contains(QA_PROOF)||stored.contains("192.0.2.77")||\n                    !prefs().edit().putBoolean("fixture.seen",true).commit())throw new JSONException("no durable marker");\n            }\n            row.put("archived",true).put("recordRetained",true).put("archivedAt",when).put("archiveRevision",QA_AFTER);\n            return result.put("items",new JSONArray()).put("archivedItems",new JSONArray().put(row));\n        }\n        row.put("canArchiveEnrollment",true).put("archiveRevision",QA_BEFORE)\n            .put("archiveProofHash",QA_PROOF).put("archiveProofExpiresAt",now+110);\n        return result.put("items",new JSONArray().put(row)).put("archivedItems",new JSONArray());\n    }\n'+STUB.replace('            case "vpsWorkflowStatus": {','            case "vpsArchiveEnrollment": {\n                int n=prefs().getInt("fixture.archives",0)+1;\n                if(!"POST".equals(request.getString("method"))||body==null||body.length()!=4||\n                    !"ARCHIVE_ENROLLMENT_ONLY".equals(body.getString("confirmAction"))||\n                    !QA_ARCHIVE.equals(body.getString("workflowId"))||!QA_BEFORE.equals(body.getString("expectedRevision"))||\n                    !QA_PROOF.equals(body.getString("proofHash"))||!archives().pending().contains(QA_ARCHIVE))\n                    throw new JSONException("archive request shape");\n                if(!archives().current(archiveDispatch.get(),body)||archives().consume(body)!=null||archives().current(null,body)||archives().current(archiveDispatch.get(),new JSONObject(body.toString()).put("proofHash",QA_BEFORE)))throw new JSONException("dispatch recheck"); droppedArchive=true;\n                if(!prefs().edit().putInt("fixture.archives",n).putLong("fixture.archivedAt",System.currentTimeMillis()/1000).commit())\n                    throw new JSONException("cannot commit fixture");\n                throw new JSONException("intentionally lost reply");\n            }\n            case "vpsWorkflowStatus": {\n                if(fixtureVps==null && "GET".equals(request.optString("method")) && request.opt("body")==JSONObject.NULL)\n                    return archiveFixture();')
        # The production loader never sees this disposable response source.
        hook='    private Object vpsFixture(JSONObject request) throws JSONException {'
        assert STUB.count(hook)==1
        STUB=STUB.replace(hook,'    private Object vpsFixture(JSONObject request) throws Exception {')
        register=next(s for s in STUB.splitlines() if 'if ("controlServerRoster".equals(op)) return ' in s)
        assert register.endswith(';')
        STUB=STUB.replace(register,register[:-1].replace('return new JSONObject','return registryFixture(new JSONObject')+');')
        sample=json.dumps(forecast_sample(),ensure_ascii=False,separators=(',',':'))
        handlers=r'''            case "expenses":
                if(!"GET".equals(request.optString("method"))||request.opt("body")!=JSONObject.NULL)
                    throw new JSONException("unexpected expense write");
                if(!expenseRetry){
                    expenseRetry=true;
                    return new JSONObject().put("error","Тестовый ответ отсутствует");
                }
                return new JSONObject(FORECAST_DATA);
            case "history":
            case "subscriptions": return new JSONArray();
            case "controlServerStatus":
            case "serviceRepairPrepare":
            case "serviceRepairExecute":
            case "serviceRepairStatus":
            case "serviceRepairRecover": return repairFixture(op,request,body);
'''
        handlers=handlers.replace('FORECAST_DATA',json.dumps(sample,ensure_ascii=False))
        STUB='    private boolean expenseRetry;\n'+(ROOT/'android/tests/synthetic_repair.java.txt').read_text()+STUB.replace('            case "login":',handlers+'            case "login":')
    if role_test:
        # A detail route requests GET {workflowId}; the ordinary archive fixture
        # only answers GET null. Preserve exact scope, not an unscoped fallback.
        marker='            case "vpsWorkflowStatus": {'
        assert STUB.count(marker)==1
        scoped=marker+'''
                if(fixtureVps==null && "GET".equals(request.optString("method")) && body!=null){
                    if(body.length()!=1||!QA_ARCHIVE.equals(body.optString("workflowId")))
                        throw new JSONException("unexpected scoped role fixture");
                    if(!prefs().edit().putBoolean("fixture.roleScoped",true).commit())
                        throw new JSONException("cannot persist scoped read");
                    return archiveFixture();
                }
'''
        STUB=STUB.replace(marker,scoped,1)
        role_handlers='            case "roleOffer":\n            case "roleApprove":\n            case "roleStatus": return roleFixture(op,request,body);\n'
        assert STUB.count('            case "login":')==1
        STUB=(ROOT/'android/tests/synthetic_role.java.txt').read_text()+STUB.replace('            case "login":',role_handlers+'            case "login":')
    if collector_test:
        collector_handlers='            case "collectorPilotOffer":\n            case "collectorPilotExecute":\n            case "collectorPilotStatus": return collectorFixture(op,request,body);\n'
        assert STUB.count('            case "login":')==1
        STUB=(ROOT/'android/tests/synthetic_collector_pilot.java.txt').read_text()+STUB.replace('            case "login":',collector_handlers+'            case "login":')
    if bridge_test:
        bridge_handlers='            case "fixtureEpochRead":\n            case "fixtureEpochWrite": return fixtureEpochResponse(op,request,body);\n'
        assert STUB.count('            case "login":')==1
        STUB=(ROOT/'android/tests/synthetic_bridge_epoch.java.txt').read_text()+STUB.replace('            case "login":',bridge_handlers+'            case "login":')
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
        if bridge_test:
            hook='public final class Bridge{'
            assert source.count(hook)==1
            source=source.replace(hook,hook+'\n        @JavascriptInterface public void fixtureEpochDelivered(int id,String raw){MainActivity.this.fixtureEpochDelivered(id,raw);}',1)
            assert source.count('onNewIntent(Intent i){')==1
            source=source.replace('onNewIntent(Intent i){','onNewIntent(Intent i){ if(consumeBridgeEpochFixture(i)) {super.onNewIntent(i);return;} ',1)
        if source.count(marker + guard) != 1:
            raise SystemExit("Native offline guard moved. Update the isolated fixture.")
        source = source.replace(marker + guard, STUB + marker +
            "        if(!BuildValues.ONLINE) return vpsFixture(new JSONObject(request));")
        java.write_text(source)
        if events:
            stage_event_fixture(staged)
        env = dict(os.environ, UPRAVLENIE_OUTPUT_DIR=str(output),
                   UPRAVLENIE_NODE_MODULES=str(ROOT / "management" / "node_modules"))
        subprocess.run(["bash", "android/build.sh", "--fixture"], cwd=staged, env=env, check=True)
