"""Disposable hosted runner only. Synthetic transport separate from protected production owner adapter."""
import base64,hashlib,http.server,json,os,pathlib,re,secrets,ssl,subprocess as sp,threading,time
P=pathlib.Path('.')
def exe(*cmd,inp=None):
    return sp.check_output(['openssl',*map(str,cmd)],input=inp,stderr=sp.DEVNULL,timeout=12)
def stamp(seconds):
    from datetime import datetime,timezone
    return datetime.fromtimestamp(seconds,tz=timezone.utc).strftime('%Y%m%d%H%M%SZ')
def prepare(avd_seconds):
    avd=int(avd_seconds);host=int(time.time())
    assert abs(host-avd)<=900,'synthetic AVD clock skew exceeded bounded fixture window'
    start=min(host,avd)-120;end=max(host,avd)+1800
    print('SYNTHETIC_CLOCK host=',host,'avd=',avd,'skew_seconds=',host-avd,'cert_not_before=',start,'ca_not_after=',end,flush=True)
    (P/'validity.json').write_text(json.dumps(dict(start=stamp(start),end=stamp(end-60))))
    for name in ('server-ca','client-ca'):
        d=P/(name+'-db');d.mkdir();(d/'index').write_text('');(d/'serial').write_text('1000\n');(d/'new').mkdir()
        cfg=P/(name+'.cnf')
        cfg.write_text(f'[ca]\ndefault_ca=issuer\n[issuer]\ndatabase={d}/index\nserial={d}/serial\nnew_certs_dir={d}/new\nprivate_key={name}.key\ncertificate={name}.pem\ndefault_md=sha256\npolicy=policy\nunique_subject=no\ndefault_days=1\n[policy]\ncommonName=supplied\n[ca_ext]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n')
        exe('req','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes',
            '-keyout',name+'.key','-out',name+'.csr','-subj','/CN=Disposable '+name)
        exe('ca','-batch','-selfsign','-config',cfg,'-in',name+'.csr','-out',name+'.pem','-notext',
            '-startdate',stamp(start),'-enddate',stamp(end),'-extensions','ca_ext')
        (P/(name+'.der')).write_bytes(exe('x509','-in',name+'.pem','-outform','DER'))
    for name in ('server','wrong-device'):
        exe('req','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout',name+'.key',
            '-out',name+'.csr','-subj','/CN='+('localhost' if name=='server' else 'PHANTOM independent observer'))
    (P/'server.ext').write_text('[leaf]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost\n')
    exe('ca','-batch','-config','server-ca.cnf','-in','server.csr','-out','server.pem','-notext',
        '-startdate',stamp(start),'-enddate',stamp(end-60),'-extfile','server.ext','-extensions','leaf')
    (P/'mode').write_text('good')
def sha(b):return hashlib.sha256(b).hexdigest()
def b64(b):return base64.b64encode(b).decode()
PROFILE=lambda:sha(('OBS-ENROLL-PROFILE-1\nhttps://localhost:18443\n'+sha((P/'server-ca.der').read_bytes())+'\n'+sha((P/'client-ca.der').read_bytes())+'\ntest.phantom.observer.enroll\n').encode())
allowed=set();current='';records={};measured={};lock=threading.Lock()
def check(ok):
    if not ok:raise ValueError('synthetic contract')
def signcheck(c,kind,value,proof):
    raw=('OBS-ENROLL-'+kind+'-1\n'+PROFILE()+'\n'+c['challenge']+'\n'+value+'\n'+c['previous']+'\n').encode()
    (P/(c['challenge']+'.sig')).write_bytes(base64.b64decode(proof,validate=True))
    out=exe('dgst','-sha256','-verify',c['challenge']+'.pub','-signature',c['challenge']+'.sig',inp=raw)
    check(b'Verified OK' in out)
def control(op,b):
    global current
    mode=(P/'mode').read_text().strip()
    if mode=='offline':raise ValueError('synthetic route unavailable')
    check(b['profile']==PROFILE())
    if op=='observerEnrollmentChallenge':
        check(b['origin']=='https://localhost:18443' and b['previous']==current)
        raw=base64.b64decode(b['csr'],validate=True);cid=secrets.token_hex(16)
        (P/(cid+'.csr')).write_bytes(raw)
        exe('req','-inform','DER','-in',cid+'.csr','-verify','-noout')
        (P/(cid+'.pub')).write_bytes(exe('req','-inform','DER','-in',cid+'.csr','-pubkey','-noout'))
        c=dict(profile=PROFILE(),challenge=cid,previous=current,csrHash=sha(raw),expires=int(time.time())+200)
        records[cid]=dict(c);return c
    cid=b['challenge'];c=records[cid];check(c['previous']==b['previous'])
    basic=dict(profile=PROFILE(),challenge=cid,previous=c['previous'])
    if op=='observerEnrollmentIssue':
        check('leaf' not in c and c['csrHash']==sha(base64.b64decode(b['csr'],validate=True)))
        signcheck(c,'ISSUE',c['csrHash'],b['proof'])
        (P/(cid+'.ext')).write_text('[leaf]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:urn:phantom:observer-profile:'+PROFILE()+'\n')
        csr='wrong-device.csr' if mode=='badkey' else cid+'.csr.pem'
        if mode!='badkey':(P/csr).write_bytes(exe('req','-inform','DER','-in',cid+'.csr','-outform','PEM'))
        validity=json.loads((P/'validity.json').read_text())
        exe('ca','-batch','-config','client-ca.cnf','-in',csr,'-out',cid+'.pem','-notext',
            '-startdate',validity['start'],'-enddate',validity['end'],'-extfile',cid+'.ext','-extensions','leaf')
        cert=exe('x509','-in',cid+'.pem','-outform','DER')
        expires=int(ssl.cert_time_to_seconds(ssl._ssl._test_decode_cert(cid+'.pem')['notAfter']))
        c.update(leaf=sha(cert),expires=expires)
        if mode=='good':allowed.add(c['leaf'])
        return dict(basic,csrHash=c['csrHash'],leaf=c['leaf'],expires=expires,chain=[b64(cert),b64((P/'client-ca.der').read_bytes())])
    check(c['leaf']==b['leaf'] and c['leaf'] in allowed)
    check(measured.get(c['leaf'])==(cid,PROFILE()))
    if op=='observerEnrollmentConfirm':
        signcheck(c,'CONFIRM',c['leaf'],b['proof']);c['confirmed']=True;current=c['leaf']
        return dict(basic,leaf=c['leaf'],confirmed=True)
    if op=='observerEnrollmentRetire':
        signcheck(c,'RETIRE',c['leaf'],b['proof']);check(c['confirmed'])
        allowed.discard(c['previous'])
        return dict(basic,leaf=c['leaf'],retired=True)
    raise ValueError('unknown')
class Quiet(http.server.BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def reply(self,status,raw,ctype):
        self.send_response(status);self.send_header('Content-Type',ctype);self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(raw)));self.send_header('Connection','close');self.end_headers();self.wfile.write(raw)
class Issuer(Quiet):
    def do_POST(self):
        try:
            n=int(self.headers.get('Content-Length','0'));check(0<n<16000)
            body=json.loads(self.rfile.read(n))
            with lock:out=control(self.path[1:],body)
            self.reply(200,json.dumps(out,separators=(',',':')).encode(),'application/json')
        except Exception as e:
            print('SYNTHETIC_ISSUER_DENIED',type(e).__name__,flush=True);self.reply(503,b'{}','application/json')
class Observer(Quiet):
    def do_GET(self):
        leaf=sha(self.connection.getpeercert(binary_form=True))
        with lock:ok=leaf in allowed
        if not ok or self.path!='/v1/observer/availability':
            self.reply(404,b'','text/plain; charset=us-ascii');return
        self.reply(200,('OBS1 '+str(int(time.time()))+' 0 0 unknown\n').encode(),'text/plain; charset=us-ascii')
        with lock:
            for cid,c in records.items():
                if c.get('leaf')==leaf:measured[leaf]=(cid,PROFILE())
def serve():
    issuer=http.server.ThreadingHTTPServer(('127.0.0.1',18445),Issuer)
    threading.Thread(target=issuer.serve_forever,daemon=True).start()
    observer=http.server.ThreadingHTTPServer(('127.0.0.1',18443),Observer)
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.minimum_version=ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain('server.pem','server.key');ctx.load_verify_locations('client-ca.pem');ctx.verify_mode=ssl.CERT_REQUIRED
    observer.socket=ctx.wrap_socket(observer.socket,server_side=True)
    observer.serve_forever()
if __name__=='__main__':
    import sys
    assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
    if sys.argv[1]=='prepare':prepare(sys.argv[2])
    elif sys.argv[1]=='serve':serve()
    else:raise ValueError('unknown fixture operation')
