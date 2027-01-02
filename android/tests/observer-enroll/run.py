"""Targeted unlocked AVD: actual AndroidKeyStore CSR/chain replacement; synthetic issuer only."""
import os,pathlib,subprocess as sp,time
P='test.phantom.observer.enroll';C=P+'/pro.veor.upravlenie.EnrollmentLab'
assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
def adb(*a,check=True):
 r=sp.run(['adb',*a],stdout=sp.PIPE,stderr=sp.STDOUT,timeout=30)
 if check and r.returncode:raise RuntimeError('adb '+str(a[:3])+' '+r.stdout.decode(errors='replace')[-250:])
 return r.stdout.decode(errors='replace').strip()
def sh(*a,**kw):return adb('shell',*a,**kw)
def retry(f,timeout=25):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  v=f()
  if v:return v
  time.sleep(.5)
 raise AssertionError('timeout result')
adb('install','-r','dist/test.apk');adb('reverse','tcp:18443','tcp:18443');adb('reverse','tcp:18445','tcp:18445')
identity=None
for mode in ('good','offline','badkey','badtls','good'):
 pathlib.Path('mode').write_text(mode);sh('run-as',P,'rm','-f','files/result',check=False)
 sh('am','start','-W','-f','0x30000000','-a','test.phantom.observer.ENROLL','-n',C,'--es','mode',mode)
 def result():
  text=sh('run-as',P,'cat','files/result',check=False)
  return text if text.startswith(('OK ','REJECT ','ERROR ')) else ''
 res=retry(result);print('ENROLL_FIXTURE',res,flush=True)
 if mode=='good':
  assert res.startswith('OK good ') and res.endswith(' nonexportable'),res
  new=res[len('OK good '):-len(' nonexportable')]
  assert new!=identity
  if identity is not None:assert new.split()[0]!=identity.split()[0]
  identity=new
 else:
  assert res.startswith('REJECT '+mode+' preserved=true identity='+identity+' reason='),res
print('PASS native AndroidKeyStore nonexportable CSR, chain install, exact synthetic mTLS read, rotation and previous identity on missing route/wrong SPKI/TLS denial; no production enrollment',flush=True)
