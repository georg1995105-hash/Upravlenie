"""Synthetic tests of private-profile resource gating; does not sign/activate APK."""
import base64,importlib.util,json,pathlib,tempfile,sys
module,manifest,where=map(pathlib.Path,sys.argv[1:])
spec=importlib.util.spec_from_file_location('build_profile',module);p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
def b64(path):return base64.b64encode(path.read_bytes()).decode('ascii')
old=dict(endpoint='https://owner.invalid/upravlenie/v1',preferredSshPort=2222,reservedSshPorts=[6187,2223])
observer=dict(origin='https://localhost:18443',serverCaDer=b64(where/'server-ca.der'),clientCaDer=b64(where/'client-ca.der'))
names=('observer_origin.txt','observer_trust.crt','observer_client_ca.crt','observer_enrollment.txt')
with tempfile.TemporaryDirectory() as tmp:
 root=pathlib.Path(tmp);cfg=root/'config.json'
 cfg.write_text(json.dumps(old));normal=root/'normal';normal.mkdir()
 p.prepare('release',manifest,normal,cfg)
 assert not any((normal/'res'/'raw'/n).exists() for n in names)
 fixture=root/'fixture';fixture.mkdir();p.prepare('fixture',manifest,fixture)
 assert not any((fixture/'res'/'raw'/n).exists() for n in names)
 cfg.write_text(json.dumps(dict(old,observerEnrollment=observer)));enabled=root/'enabled';enabled.mkdir()
 p.prepare('release',manifest,enabled,cfg);raw=enabled/'res'/'raw'
 assert (raw/names[0]).read_text()=='https://localhost:18443\n'
 assert (raw/names[1]).read_bytes()==(where/'server-ca.der').read_bytes()
 assert (raw/names[2]).read_bytes()==(where/'client-ca.der').read_bytes()
 assert (raw/names[3]).read_text()=='OBS-ENROLL-1\n'
 for invalid in (dict(observer,origin='https://localhost:18443/other'),dict(observer,clientCaDer=observer['serverCaDer']),
                 dict(observer,serverCaDer=b64(where/'server.key')),dict(observer,serverCaDer=base64.b64encode((where/'server-ca.der').read_bytes()+b'extra').decode())):
  cfg.write_text(json.dumps(dict(old,observerEnrollment=invalid)))
  bad=root/('bad-'+str(len(list(root.iterdir()))));bad.mkdir()
  try:p.prepare('release',manifest,bad,cfg)
  except (ValueError,TypeError):pass
  else:raise AssertionError('unsafe observer profile accepted')
  assert not any((bad/'res'/'raw'/n).exists() for n in names)
  assert not (bad/'AndroidManifest.xml').exists()
 cfg.write_text(json.dumps(old));collision=root/'collision';(collision/'res'/'raw-v35').mkdir(parents=True)
 (collision/'res'/'raw-v35'/'observer_origin.bin').write_bytes(b'fake public resource')
 try:p.prepare('release',manifest,collision,cfg)
 except ValueError:pass
 else:raise AssertionError('preexisting qualified observer resource accepted')
 print('PASS private optional observer resources; legacy/fixture disabled; wrong origin/same CA/private key/appended DER rejected')
