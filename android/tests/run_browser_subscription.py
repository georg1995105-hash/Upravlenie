"""Actual bundled Android UI, offline fixtures and native-clipboard stand-in. Standard WebDriver only."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import json,mimetypes,os,re,shutil,socket,subprocess,sys,tempfile,threading,time
from pathlib import Path
from urllib.request import build_opener,ProxyHandler,Request
from urllib.parse import urlsplit
old,new=map(Path,sys.argv[1:3])
fixture="  if(!localStorage.getItem('copy-fixture')) localStorage.setItem('copy-fixture','same-store');\n  const ts='2026-12-01T10:00:00Z';const users=[11,12].map(id=>({id,username:'qa-'+id,status:'ACTIVE',expireAt:'2030-12-01T10:00:00Z',online:ts,created:ts,first:ts,ever:true,tg:''}));\n  window.qa={requests:[],copied:[],missing:false};window.qa.seen=[];window.qa.errors=[];addEventListener('error',evt=>{window.qa.errors.push(String(evt.message).slice(0,100))});\n  window.Device={\n   theme:()=>'tide',paint(){},online:()=>true,boot:()=>true,calendarEnabled:()=>false,calendarAvailable:()=>false,version:()=>'fixture',copy:v=>{\n    const ids={['https://fixture.invalid/alpha']:11,['https://fixture.invalid/bravo']:12};\n    if(!ids[v])throw Error('Unexpected non-fixture data')\n    window.qa.copied.push(ids[v])\n   },\n   request:(ticket,data)=>{\n    const {op}=JSON.parse(data);let result;window.qa.seen.push(op.split('&')[0]);\n    if(op==='login')result={authorized:true};\n    else if(op==='subscriptions')result=users;\n    else if(op==='shop')result={at:1796100000,clients:[{id:21,username:'fixture-store-client',ids:[11,12],created:ts,tg:''}],payments:[]};\n    else if(op==='nodes') result={nodes:[],demo:null};\n    else if(op==='vpsWorkflowStatus') result={enabled:false,items:[]};\n    else if(op==='teams') result={internal:[],external:[]};\n    else if(op.startsWith('subscriptionLink&')){window.qa.requests.push(op);const id=op==='subscriptionLink&id=11'?11:op==='subscriptionLink&id=12'?12:0;\n      result=!id||window.qa.missing?{error:'Недоступно'}:{url:id===11?'https://fixture.invalid/alpha':'https://fixture.invalid/bravo'};}\n    else result=[];\n    setTimeout(()=>window.answer(ticket,JSON.stringify(result)),0);\n   }\n  };\n  location.hash='#search';"
class Static(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  p=urlsplit(self.path).path
  path=re.fullmatch(r'/(old|new)/(app|app\.js|app\.css)',p)
  if path:
   ver,name=path.groups()
   if name=='app':
    buf=('<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><div id=root></div><link rel=stylesheet href=app.css><script>'+fixture+'</script><script src=app.js></script>').encode()
    typ='text/html; charset=utf-8'
   else:
    buf=((old if ver=='old' else new)/name).read_bytes();typ='text/javascript' if name.endswith('.js') else 'text/css'
  else:buf=b'';typ='text/plain'
  self.send_response(200 if path else 404);self.send_header('Content-Type',typ);self.send_header('Content-Length',str(len(buf)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(buf)
server=ThreadingHTTPServer(('127.0.0.1',0),Static);threading.Thread(target=server.serve_forever,daemon=True).start()
site='http://127.0.0.1:'+str(server.server_port)
with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
driver=shutil.which('chromedriver');chrome=next((str(p) for p in (Path('/usr/bin/google-chrome'),Path('/usr/bin/chromium'),Path('/usr/bin/chromium-browser')) if p.is_file()),None)
if not driver or not chrome:raise SystemExit('Existing Chrome/ChromeDriver unavailable')
proc=subprocess.Popen([driver,'--port='+str(port),'--allowed-ips=127.0.0.1'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
opener=build_opener(ProxyHandler({}));endpoint='http://127.0.0.1:'+str(port)
def command(method,path,data=None):
 req=Request(endpoint+path,data=None if data is None else json.dumps(data).encode(),headers={'Content-Type':'application/json'},method=method)
 with opener.open(req,timeout=75 if path=='/session' and method=='POST' else 20) as res:return json.load(res).get('value')
session=None
def cmd(m,p,data=None):return command(m,'/session/'+session+p,data)
def js(script,*args):return cmd('POST','/execute/sync',{'script':script,'args':list(args)})
def until(f,desc):
 end=time.monotonic()+12
 while time.monotonic()<end:
  v=f()
  if v:return v
  time.sleep(.07)
 print('fixture diagnostics',desc,js("return {route:location.hash,operations:window.qa?.seen,errors:window.qa?.errors, headings:Array.from(document.querySelectorAll(\"h1,h2\")).slice(0,3).map(e=>e.textContent)}"),flush=True)
 raise AssertionError(desc+' did not pass')
def button(label):
 return js("return Array.from(document.querySelectorAll('button')).find(b=>b.getAttribute('aria-label')===arguments[0]||b.textContent.trim()===arguments[0])||null",label)
def click(element):
 key='element-6066-11e4-a52e-4f735466cecf'
 cmd('POST','/element/'+element[key]+'/click',{})
def copybtn(i):return button('Скопировать ссылку на подписку №'+str(i))
def visit(v):
 cmd('POST','/url',{'url':site+'/'+v+'/app'})
 until(lambda:js("return Array.from(document.querySelectorAll('b')).some(b=>b.textContent==='qa-11')"),'subscribed UI visible '+v)
try:
 for _ in range(60):
  try:
   if command('GET','/status').get('ready'):break
  except OSError:pass
  time.sleep(.1)
 for width in (412,820):
  with tempfile.TemporaryDirectory() as prof:
   args=['--headless=new','--disable-background-networking','--disable-component-update','--disable-default-apps','--disable-dev-shm-usage','--user-data-dir='+prof,'--window-size=1024,860','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=localhost;127.0.0.1']
   caps={'capabilities':{'alwaysMatch':{'browserName':'chrome','goog:chromeOptions':{'binary':chrome,'args':args}}}}
   session=command('POST','/session',caps)['sessionId']
   cmd('POST','/goog/cdp/execute',{'cmd':'Emulation.setDeviceMetricsOverride','params':{'width':width,'height':860,'deviceScaleFactor':1,'mobile':True}})
   visit('old');assert copybtn(11) is None
   js("localStorage.setItem('proof-same-origin','baseline')")
   visit('new');assert js("return localStorage.getItem('proof-same-origin')")=='baseline'
   assert js('return window.qa.requests')==[];assert copybtn(11) and copybtn(12)
   click(copybtn(12));until(lambda:js('return window.qa.copied')==[12],'single selected id')
   js("location.hash='#shop'");click(until(lambda:button('Клиенты'),'shop clients'))
   client=until(lambda:js("return Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('@fixture-store-client'))||null"),'two-subscription client')
   click(client);click(until(lambda:copybtn(11),'first linked subscription'))
   until(lambda:js('return window.qa.copied')==[12,11],'multiple subscriptions')
   js('window.qa.missing=true');click(copybtn(12))
   until(lambda:js("return document.body.innerText.includes('Не удалось скопировать ссылку')"),'missing link')
   assert js('return window.qa.requests')==['subscriptionLink&id=12','subscriptionLink&id=11','subscriptionLink&id=12']
   assert js('return window.qa.copied')==[12,11]
   assert not js("return document.body.innerText.includes('https://fixture.invalid/')")
   assert not js("return document.documentElement.scrollWidth>innerWidth")
   print('PASS width',width,'baseline missing, explicit copy, shop/client with 2 IDs, missing link kept prior clipboard, no bulk/no visible URL',flush=True)
   cmd('DELETE','');session=None
finally:
 if session:
  try:cmd('DELETE','')
  except OSError:pass
 proc.terminate();server.shutdown()
