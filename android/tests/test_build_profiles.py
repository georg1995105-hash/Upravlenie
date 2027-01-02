import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("build_profile",ROOT/"src/build_profile.py")
build=importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)
A=build.A

class BuildProfiles(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.out=Path(self.temp.name)
        self.source=ROOT/"AndroidManifest.xml"
        self.cfg=self.out/"private.json"
    def profile(self, url="https://api.example.invalid/manage", port=22022, reserved=(22024,)):
        self.cfg.write_text(json.dumps({"endpoint":url,"preferredSshPort":port,
                                        "reservedSshPorts":list(reserved)}),encoding="utf-8")
        return self.cfg
    def read(self,name):
        return (self.out/name).read_text(encoding="utf-8")
    def test_release_manifest_byte_identical_and_private_configuration_explicit(self):
        build.prepare("release", self.source, self.out, self.profile())
        self.assertEqual(self.source.read_bytes(),(self.out/"AndroidManifest.xml").read_bytes())
        m=ET.fromstring(self.read("AndroidManifest.xml"))
        self.assertEqual(m.get("package"),build.RELEASE_ID)
        self.assertEqual(m.get(A+"versionName"),"1.1.26")
        self.assertEqual(m.get(A+"versionCode"),"30")
        names={el.get(A+"name") for el in m.findall("uses-permission")}
        self.assertIn("android.permission.ACCESS_NETWORK_STATE",names)
        self.assertEqual(names,{"android.permission."+n for n in ("USE_BIOMETRIC","INTERNET",
            "ACCESS_NETWORK_STATE","REQUEST_INSTALL_PACKAGES","POST_NOTIFICATIONS","RECEIVE_BOOT_COMPLETED")})
        job=m.find("application/service")
        self.assertEqual(job.get(A+"name"),".HealthJob")
        self.assertEqual(job.get(A+"permission"),"android.permission.BIND_JOB_SERVICE")
        self.assertEqual(job.get(A+"exported"),"false")
        self.assertNotIn("android.permission.CHANGE_NETWORK_STATE",names)
        self.assertEqual(m.find("application/provider").get(A+"authorities"),build.RELEASE_ID+".update")
        self.assertEqual(m.find("application/activity/intent-filter/data").get(A+"scheme"),build.RELEASE_SCHEME)
        values=self.read("src/BuildValues.java")
        self.assertIn('ONLINE=true',values)
        self.assertIn('ENDPOINT="https://api.example.invalid/manage"',values)
        self.assertIn('SSH_PORT=22022',values)
        self.assertIn('RESERVED_SSH_PORTS={22024}',values)
    def test_fixture_distinct_identity_no_network_or_installer_permissions(self):
        build.prepare("fixture",self.source,self.out)
        m=ET.fromstring(self.read("AndroidManifest.xml"))
        self.assertNotEqual(m.get("package"),build.RELEASE_ID)
        self.assertEqual(m.get("package"),build.FIXTURE_ID)
        app=m.find("application")
        self.assertEqual(app.find("activity").get(A+"name"),build.RELEASE_ID+".MainActivity")
        self.assertIsNone(app.find("receiver"))
        self.assertIsNone(app.find("service"))
        self.assertEqual(app.find("provider").get(A+"name"),build.RELEASE_ID+".ApkProvider")
        self.assertEqual(app.find("provider").get(A+"authorities"),build.FIXTURE_ID+".update")
        self.assertEqual(app.find("activity/intent-filter/data").get(A+"scheme"),build.FIXTURE_SCHEME)
        self.assertFalse(any(el.tag.rsplit("}",1)[-1].startswith("uses-permission") for el in m))
        values=self.read("src/BuildValues.java")
        self.assertIn('ONLINE=false',values)
        self.assertIn('ENDPOINT=""',values)
        self.assertIn("SSH_PORT=0",values)
        self.assertIn("RESERVED_SSH_PORTS={}",values)
    def test_fixture_removes_version_specific_permissions_and_native_calendar_is_disabled(self):
        extra=self.source.read_text().replace("<application ",'<uses-permission-sdk-23 android:name="android.permission.VIBRATE"/>\n <application ',1)
        p=self.out/"source.xml"
        p.write_text(extra)
        build.prepare("fixture",p,self.out)
        self.assertNotIn("uses-permission",self.read("AndroidManifest.xml"))
        src=(ROOT/"src/MainActivity.java").read_text()
        self.assertIn("if(BuildValues.ONLINE)PaymentCalendar.migrate(this)",src)
        self.assertIn("if(BuildValues.ONLINE)PaymentCalendar.refresh(this)",src)
        self.assertIn("return BuildValues.ONLINE && PaymentCalendar.enabled(",src)
        self.assertIn("if(!BuildValues.ONLINE){calendarResult(OFFLINE);return;}",src)
        self.assertIn("if(!BuildValues.ONLINE || !(response instanceof JSONObject))return;",src)
    def test_private_reserved_ports_checked_in_native_and_ui(self):
        java=(ROOT/"src/MainActivity.java").read_text()
        ui=(ROOT/"src/Servers.tsx").read_text()
        self.assertIn("return BuildValues.isReservedSshPort(port);",java)
        self.assertIn("window.Device.isReservedSshPort?.(newPort) === true",ui)
    def test_event_fixture_adaptation_keeps_an_isolated_component_and_only_notifications(self):
        module=importlib.util.spec_from_file_location('fixture_script',ROOT/'tests/build_emulator_fixture.py')
        fixture=importlib.util.module_from_spec(module)
        module.loader.exec_module(fixture)
        staged=self.out/'staged'
        src=staged/'android/src'
        src.mkdir(parents=True)
        for name in ('HealthJob.java','build_profile.py'):
            (src/name).write_bytes((ROOT/'src'/name).read_bytes())
        fixture.stage_event_fixture(staged)
        profile=importlib.util.spec_from_file_location('events_profile',src/'build_profile.py')
        events=importlib.util.module_from_spec(profile)
        profile.loader.exec_module(events)
        events.prepare('fixture',self.source,self.out)
        manifest=ET.fromstring(self.read('AndroidManifest.xml'))
        self.assertEqual(manifest.get('package'),build.RELEASE_ID+'.events')
        self.assertEqual([x.get(A+'name') for x in manifest.findall('uses-permission')],
                         ['android.permission.POST_NOTIFICATIONS'])
        self.assertIsNone(manifest.find('application/receiver'))
        self.assertEqual(manifest.find('application/service').get(A+'name'),build.RELEASE_ID+'.HealthJob')
        self.assertIn('ONLINE=false',self.read('src/BuildValues.java'))
        self.assertIn('LINK_SCHEME="veormanageevents"',self.read('src/BuildValues.java'))
        self.assertNotIn('AndroidKeyStore',(src/'HealthJob.java').read_text())
        self.assertNotIn('openConnection(',(src/'HealthJob.java').read_text())
    def test_release_requires_explicit_profile_fixture_rejects_profile(self):
        with self.assertRaises(ValueError):
            build.prepare("release",self.source,self.out)
        with self.assertRaises(ValueError):
            build.prepare("fixture",self.source,self.out,self.profile())
        self.assertFalse((self.out/"src/BuildValues.java").exists())
    def test_endpoint_injection_refuses_cleartext_inline_credentials_and_ambiguous_urls(self):
        for url in ("http://example.invalid/manage","https://u:pw@example.invalid/manage",
                    "https://example.invalid/manage?x=1","https://example.invalid/manage#x",
                    "https://example.invalid","https://example.invalid/\n","https://example.invalid/%20 ",
                    "https://example.invalid\\@evil.invalid/manage","https://example.invalid:0/manage",
                    "https://example.invalid:70000/manage","https://foo%2fbar.invalid/manage"):
            with self.subTest(url=url):
                with self.assertRaises(ValueError):
                    build.read_profile(self.profile(url))
    def test_profile_rejects_extra_secret_fields_duplicates_and_reserved_port(self):
        for port in (None,22024,1023,65536,False,"22022"):
            with self.subTest(port=port):
                with self.assertRaises(ValueError):
                    build.read_profile(self.profile(port=port))
        for reserved in ((),(22024,22024),(True,),(80,),(65536,),("22024",)):
            with self.subTest(reserved=reserved):
                with self.assertRaises(ValueError):
                    build.read_profile(self.profile(reserved=reserved))
        for raw in ('{"endpoint":"https://example.invalid/manage","preferredSshPort":22022,"reservedSshPorts":[22024],"secret":"dummy"}',
                    '{"endpoint":"https://example.invalid/manage","endpoint":"https://example.invalid/duplicate","preferredSshPort":22022,"reservedSshPorts":[22024]}'):
            self.cfg.write_text(raw)
            with self.assertRaises(ValueError):
                build.read_profile(self.cfg)
    def test_guard_precedes_keystore_and_network_and_also_blocks_updater(self):
        src=(ROOT/"src/MainActivity.java").read_text()
        body=src[src.index("private Object execute"):src.index("private SharedPreferences")]
        self.assertLess(body.index("if(!BuildValues.ONLINE)"),body.index("KeyStore.getInstance"))
        self.assertLess(body.index("if(!BuildValues.ONLINE)"),body.index(".openConnection()"))
        self.assertIn("c.setInstanceFollowRedirects(false)",body)
        updater=src[src.index("public void upgrade"):src.index("public void request")]
        self.assertLess(updater.index("if(!BuildValues.ONLINE)"),updater.index("canRequestPackageInstalls"))
        self.assertIn("java.util.Arrays.equals(self.signatures,next.signatures)",updater)
    def test_legacy_web_route_not_in_shared_request_helper(self):
        s=(ROOT.parent/"management/app/request.ts").read_text()
        self.assertNotIn("fetch(",s)
        self.assertNotIn("/api/manage",s)
        self.assertTrue(s.startswith("export function dateText"))
    def test_original_settings_key_alias_and_provider_contract_retained(self):
        a=(ROOT/"src/MainActivity.java").read_text()
        self.assertIn('ALIAS="owner-v1"',a)
        self.assertIn('getSharedPreferences("settings",MODE_PRIVATE)',a)
        c=(ROOT/"src/PaymentCalendar.java").read_text()
        self.assertIn('getSharedPreferences("renewal-reminders",',c)
        self.assertIn('CHANNEL="rental-expiry", ENABLED="opt-in-v13", ROWS="calendar-v13"',c)
        self.assertIn('BuildValues.LINK_SCHEME+"://node/"',c)
        provider=(ROOT/"src/ApkProvider.java").read_text()
        self.assertIn('BuildValues.APP_ID+".update/update.apk"',provider)

if __name__=="__main__":
    unittest.main()

