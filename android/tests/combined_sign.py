"""Only disposable OFFLINE .fixture packages. Pair under a new QA signer; retain installed payload."""
from pathlib import Path
import hashlib,os,secrets,subprocess,sys,zipfile
previous,current,dest=map(Path,sys.argv[1:]);dest.mkdir(parents=True,exist_ok=True)
bt=Path(os.environ['ANDROID_HOME'])/'build-tools'/'35.0.0'
expected='cd9c22d4f95d2433e08414d73dfcb262522782e0d3397f045b9d5b929b03a85d'
assert hashlib.sha256(previous.read_bytes()).hexdigest()==expected
def run(*a,**kw):return subprocess.check_output(list(map(str,a)),text=True,**kw)
def payload(f):
 with zipfile.ZipFile(f) as z:
  return {q.filename:hashlib.sha256(z.read(q)).hexdigest() for q in z.infolist() if not q.is_dir() and not q.filename.startswith('META-INF/')}
value=secrets.token_urlsafe(34)+'\n'
password=dest/'qa-store-pass';keypass=dest/'qa-key-pass';keystore=dest/'qa-only.p12'
for pf in (password,keypass):
 pf.touch(mode=0o600);pf.write_text(value)
run('keytool','-genkeypair','-storetype','PKCS12','-keystore',keystore,'-storepass:file',password,'-keypass:file',keypass,'-alias','fixture','-dname','CN=Upravlenie ephemeral A/B QA','-keyalg','RSA','-keysize','2048','-validity','2')
certs=[]
for src,name,version in [(previous,'previous.apk',"versionCode='22'"),(current,'candidate.apk',"versionCode='22'")]:
 bad=run(bt/'aapt','dump','badging',src).splitlines()[0];assert "name='pro.veor.upravlenie.fixture'" in bad and version in bad,bad
 assert 'android.permission.INTERNET' not in run(bt/'aapt','dump','permissions',src)
 check=run(bt/'apksigner','verify','--print-certs',src);assert 'CN=Upravlenie offline fixture' in check
 out=dest/name
 run(bt/'apksigner','sign','--ks',keystore,'--ks-pass','file:'+str(password),'--key-pass','file:'+str(keypass),'--out',out,src)
 check=run(bt/'apksigner','verify','--print-certs',out);certs.append(next(x for x in check.splitlines() if 'certificate SHA-256 digest:' in x))
 assert payload(out)==payload(src),'re-sign changed installed application payload'
 print(name,hashlib.sha256(out.read_bytes()).hexdigest(),bad,flush=True)
assert certs[0]==certs[1] and 'CN=Upravlenie ephemeral A/B QA' in check
password.unlink();keypass.unlink();keystore.unlink()
