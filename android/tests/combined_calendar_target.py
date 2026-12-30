from pathlib import Path
src=Path(__file__).with_name('combined_home_shop.py')
program=src.read_text().split("adb('logcat','-c')",1)[0]
exec(compile(program,str(src),'exec'),globals())
from datetime import date
def day(y,m,d):return (date(y,m,d)-date(1970,1,1)).days
D30=day(2026,12,30);D29=day(2026,12,29);D28=day(2026,12,28);D24=day(2026,12,24);D27=day(2026,12,27);D01=day(2026,12,1);N30=day(2026,11,30)
def awake():
 sh('svc','power','stayon','true');sh('settings','put','system','screen_off_timeout','600000')
def total():
 return js("document.querySelector('.revenue strong')?.innerText.replace(/\\s/g,'')")
def wait_total(n):
 until("document.querySelector('.revenue strong')?.innerText.replace(/\\s/g,'')==="+json.dumps(str(n)+'₽'))
def rows(n):
 until("document.querySelectorAll('button.pay').length==="+str(n))
def shop():
 js("location.hash='#shop'");until("!!document.querySelector('.revenue strong')")
def refresh():
 sel="button[aria-label='Обновить платежи']";show(sel);until("!document.querySelector("+json.dumps(sel)+")?.disabled");tap(sel)
def calendar():
 show('.shopPeriodTrigger');tap('.shopPeriodTrigger');until("!!document.querySelector('dialog.shopCalendarDialog[open]')")
def summary():
 return js("document.querySelector('.shopCalSummary')?.innerText")
def apply():
 ensure('.shopCalApply');tap('.shopCalApply');until("!document.querySelector('dialog.shopCalendarDialog[open]')")
def day_css(d):return '[data-cal-day="'+str(d)+'"]'
def bring_day(d):
 # Move through actual month arrows, at most 13 if the test is run later.
 for i in range(13):
  sel=day_css(d)
  if js("!!document.querySelector("+json.dumps(sel)+")"):return
  first=js("Number(document.querySelector('.shopCalGrid [data-cal-day]').dataset.calDay)")
  nav='[data-cal-nav="-1"]' if d<first else '[data-cal-nav="1"]'
  show(nav);tap(nav)
 raise AssertionError('day outside navigable month '+str(d))
def ensure(sel):
 js("document.querySelector("+json.dumps(sel)+").scrollIntoView({block:'nearest',behavior:'instant'})");time.sleep(.12)
def select(d):
 bring_day(d);sel=day_css(d);ensure(sel);tap(sel)
import struct,zlib
def state():
 return js("""(()=>({period:document.querySelector('.shopPeriodTrigger b')?.innerText,total:document.querySelector('.revenue strong')?.innerText.replace(/\\s/g,''),counts:document.querySelector('.revenue p')?.innerText,rows:document.querySelectorAll('button.pay').length,stamp:document.querySelector('.revenue + .row small')?.innerText,error:document.querySelector('p.error')?.innerText||'',visible:document.visibilityState,hash:location.hash}))()""")
def trace():
 return js("window.__fixtureResponses")
def save_trace(name):
 (proof/name).write_text(json.dumps({'responses':trace(),'dom':js('window.__fixtureDom'),'screen':state()},ensure_ascii=False,indent=2))
def install_observer():
 until("typeof window.answer==='function'")
 assert js("""(()=>{
    const received=[],observed=[];window.__fixtureResponses=received;window.__fixtureDom=observed;
    const original=window.answer;
    window.answer=(id,text)=>{try{
      const data=JSON.parse(text);
      if(Array.isArray(data.payments)){
        const ids=data.payments.map(p=>p.id),unique=new Set(ids).size;
        received.push({id,at:data.at,count:ids.length,unique,duplicates:ids.length-unique,observedMs:Math.round(performance.now())});
      }
    }catch{}return original(id,text)};
    let last='';const read=()=>{const v={period:document.querySelector('.shopPeriodTrigger b')?.innerText,total:document.querySelector('.revenue strong')?.innerText.replace(/\\s/g,''),counts:document.querySelector('.revenue p')?.innerText,rows:document.querySelectorAll('button.pay').length,stamp:document.querySelector('.revenue + .row small')?.innerText,error:document.querySelector('p.error')?.innerText||''};
      const str=JSON.stringify(v);if(str!==last){last=str;if(observed.length<150)observed.push({...v,ms:Math.round(performance.now())})}};
    const observer=new MutationObserver(read);observer.observe(document.body,{subtree:true,childList:true,characterData:true});read();return true
 })()""")
def png_repack(data):
 assert data[:8]==b'\x89PNG\r\n\x1a\n'
 chunks=[];p=8
 while p<len(data):
  assert p+12<=len(data)
  size=struct.unpack('>I',data[p:p+4])[0];kind=data[p+4:p+8];body=data[p+8:p+8+size]
  assert p+12+size<=len(data)
  assert (zlib.crc32(kind+body)&0xffffffff)==struct.unpack('>I',data[p+8+size:p+12+size])[0]
  chunks.append((kind,body));p+=size+12
 assert p==len(data) and chunks[0][0]==b'IHDR' and chunks[-1][0]==b'IEND'
 raw=zlib.decompress(b''.join(b for t,b in chunks if t==b'IDAT'));compressed=zlib.compress(raw,9)
 def chunk(t,b):return struct.pack('>I',len(b))+t+b+struct.pack('>I',zlib.crc32(t+b)&0xffffffff)
 out=data[:8];placed=False
 for t,b in chunks:
  if t==b'IDAT':
   if not placed:out+=chunk(t,compressed);placed=True
  else:out+=chunk(t,b)
 assert zlib.decompress(compressed)==raw
 return (out if len(out)<len(data) else data),struct.unpack('>II',chunks[0][1][:8]),hashlib.sha256(raw).hexdigest()
def compact_capture(name,dialog):
 # All captures come directly from the running, foreground Android WebView.
 # Prefer full viewport pixels; if PNG budget requires it request a smaller actual
 # capture scale from CDP, then losslessly repack PNG IDAT bytes. No drawing or mock.
 before=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x)
 assert js("document.visibilityState==='visible' && location.hash==='#shop' && "+("!!document.querySelector('dialog.shopCalendarDialog[open]')" if dialog else "!document.querySelector('dialog.shopCalendarDialog[open]')"))
 ctx=js("""({viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,period:document.querySelector('.shopPeriodTrigger b')?.innerText,calendar:document.querySelector('.shopCalSummary')?.innerText,amount:document.querySelector('.revenue strong')?.innerText})""")
 vv=cdp('Page.getLayoutMetrics').get('cssVisualViewport') or js('({pageX:scrollX,pageY:scrollY,clientWidth:innerWidth,clientHeight:innerHeight})')
 chosen=None
 for scale in (None,.8,.65,.52,.42):
  args={'format':'png','fromSurface':True,'captureBeyondViewport':False}
  if scale is not None:
   if not vv:continue
   args['clip']={'x':vv['pageX'],'y':vv['pageY'],'width':vv['clientWidth'],'height':vv['clientHeight'],'scale':scale}
  try:
   p=cdp('Page.captureScreenshot',args);data=base64.b64decode(p['data'])
   raw_len=len(data);z,dims,pixel_stream_sha=png_repack(data)
   if len(z)<=450*1024 and dims[0]>=320 and dims[1]>=480 and len(z)>3000:
    chosen=(z,dims,scale,raw_len,pixel_stream_sha);break
  except Exception as e:note('Capture option '+str(scale)+' unavailable: '+type(e).__name__)
 assert chosen is not None,'Could not capture real viewport within 450 KiB per-file budget'
 out,dims,scale,raw_len,pixel_stream_sha=chosen
 after=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x)
 assert js("document.visibilityState==='visible' && location.hash==='#shop'")
 (proof/(name+'.png')).write_bytes(out)
 evidence={'foreground_before':before,'foreground_after':after,'dialog':dialog,'dimensions':dims,'bytes':len(out),'capture_scale':scale,'unrepacked_bytes':raw_len,'sha256':hashlib.sha256(out).hexdigest(),'lossless_png_scanline_sha256':pixel_stream_sha,'context':ctx}
 (proof/(name+'.json')).write_text(json.dumps(evidence,ensure_ascii=False,indent=2))
 note('ACTUAL_NATIVE_PNG '+name+' '+str(dims)+' '+str(len(out))+' B scale='+str(scale))

adb('logcat','-c')
assert 'Success' in adb('install','-r',apk);awake();ws=start(2)
same_identity=identity();assert installed_hash()==hashlib.sha256(apk.read_bytes()).hexdigest()
install_observer()
def exception_report(kind,value,tb):
 try:save_trace('failure-trace.json')
 except Exception as e:note('trace unavailable '+type(e).__name__)
 sys.__excepthook__(kind,value,tb)
sys.excepthook=exception_report
shop();until("document.body.innerText.includes('Последние полученные данные')")
until("window.__fixtureResponses.length>=1 && window.__fixtureResponses[0].duplicates===0")
calendar();select(D30);apply();wait_total(150);rows(1)
initial=state();initial_trace=trace()[0]
assert 'Последние полученные данные' in initial['stamp'] and initial['total']=='150₽' and initial['rows']==1
n=len(trace());refresh()
until("window.__fixtureResponses.length>"+str(n)+" && window.__fixtureResponses.some(x=>x.duplicates>0)")
save_trace('00-actual-duplicate-response.json')
until("document.querySelector('p.error')?.innerText.includes('повторную оплату')")
wait_total(150);rows(1);blocked=state()
assert blocked['period']==initial['period'] and blocked['counts']==initial['counts'] and blocked['stamp']==initial['stamp'] and blocked['error']
save_trace('01-duplicate-rejected.json')
note('DUPLICATE_ACTUAL_RESPONSE_REJECTED: selected period/count/sum and stale last good timestamp unchanged')
# Only the disposable fixture exposes this gate; production source is unchanged. Duplication
# remains active through any number of automatic/manual refreshes until this explicit release.
n=len(trace());assert js("window.Device.releaseFixtureShop()")
refresh();until("window.__fixtureResponses.slice("+str(n)+").some(x=>x.duplicates===0 && x.at>"+str(initial_trace['at'])+")")
save_trace('00-valid-response-after-release.json')
until("!document.querySelector('p.error') && document.querySelector('.revenue + .row small')?.innerText.startsWith('Данные магазина:')")
wait_total(150);rows(1);recovered=state()
assert recovered['period']==initial['period'] and recovered['counts']==initial['counts'] and recovered['error']=='' and recovered['stamp']!=initial['stamp']
for v in js('window.__fixtureDom'):
 if v.get('period')==initial['period']:
  assert v.get('total')=='150₽' and v.get('rows')==1,(v,initial)
assert identity()==same_identity and installed_hash()==hashlib.sha256(apk.read_bytes()).hexdigest()
save_trace('02-recovered.json')
note('RECOVERY_ACTUAL_VALID_RESPONSE: same 150 RUB / 1 row / selected period; no duplicate/double counting observed, fresh timestamp')
# User-visible real captures of a populated selected range, not a repeat of the full gesture suite.
calendar();select(D24);select(D30);assert '1320' in ''.join(summary().split())
ensure('.shopCalTitle');compact_capture('03-calendar-selected',True)
apply();wait_total(1320);rows(6);show('.revenue');compact_capture('04-shop-selected-result',False)
assert sum(x.stat().st_size for x in proof.glob('*.png'))<=1024*1024
(proof/'result.json').write_text(json.dumps({'run':os.getenv('GITHUB_RUN_ID'),'sha':os.getenv('GITHUB_SHA'),'attempt':os.getenv('GITHUB_RUN_ATTEMPT'),'installed_sha256':installed_hash(),'identity':same_identity,'platform':'Android 15/API35 real foreground offline fixture','initial':initial,'blocked':blocked,'recovery':recovered,'pngs_verified':2,'proof':'persistent duplicate actual responses until explicit fixture-only release, unchanged selected range and totals, valid recovery, compact genuine Android WebView captures'},ensure_ascii=False,indent=2))
ws.close()
