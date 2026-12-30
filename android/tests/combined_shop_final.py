from pathlib import Path
src=Path(__file__).with_name('combined_home_shop.py')
program=src.read_text().split("adb('logcat','-c')",1)[0]
exec(compile(program,str(src),'exec'),globals())
def awake():
 sh('svc','power','stayon','true');sh('settings','put','system','screen_off_timeout','600000')
def watch():
 visible_header();tap(view('Карточки'));assert js("document.hasFocus()"),'focus actual Android WebView before measuring refresh'
 js("""(()=>{window.__shopObserved=[];window.__shopFailed=[];const a=window.answer;window.answer=(id,text)=>{try{const v=JSON.parse(text);if(Array.isArray(v.payments))window.__shopObserved.push(v.payments.map(p=>({id:p.id,date:p.date})));}catch{};return a(id,text)};addEventListener('unhandledrejection',e=>window.__shopFailed.push(String(e.reason)));return true})()""")
 assert js("document.visibilityState==='visible'")
 js("location.hash='#shop'");until("document.querySelectorAll('button.pay').length===1 && document.body.innerText.includes('@qa_purchase')")
def sample():return js("""({visible:document.visibilityState,focus:document.hasFocus(),errors:window.__shopFailed,paid:[...document.querySelectorAll('button.pay')].map(e=>e.innerText),snap:window.__shopObserved.at(-1),at:document.querySelector('small[aria-live]')?.innerText})""")
def waitrows(count,sec):
 logs=[];t=time.monotonic()
 while (d:=time.monotonic()-t)<sec:
  a=sample();logs.append(a);assert a['visible']=='visible',a
  if len(a['paid'])==count:return logs,d
  time.sleep(.25)
 return logs,d
def write(name,data):(proof/name).write_text(json.dumps(data,ensure_ascii=False,indent=2))
assert 'Success' in adb('install','-r',previous);awake();ws=start();old=identity()
assert installed_hash()==hashlib.sha256(previous.read_bytes()).hexdigest();watch()
logs,dt=waitrows(2,18);write('old-last.json',logs[-1])
assert len(logs[-1]['paid'])==1 and any('Illegal invocation' in e for e in logs[-1]['errors']),logs[-1]
manual="button[aria-label='Обновить платежи']";show(manual);tap(manual);until("document.querySelectorAll('button.pay').length===2")
assert len(sample()['snap'])==2
note('A: earlier .18 on awake real WebView missed renewal; timer Illegal invocation; manual button fetched second approved record.')
ws.close();sh('am','force-stop',pkg);assert 'Success' in adb('install','-r',apk);awake();ws=start();new=identity()
assert new==old and installed_hash()==hashlib.sha256(apk.read_bytes()).hexdigest()
watch();logs,dt=waitrows(2,24);last=logs[-1];assert len(last['paid'])==2 and not last['errors'] and dt<23,(last,dt)
assert any('@qa_purchase' in p and 'Покупка' in p for p in last['paid']) and any('@qa_renewal' in p and 'Продление' in p for p in last['paid'])
check=js("""(()=>{const obs=window.__shopObserved.at(-1),rows=[...document.querySelectorAll('button.pay')],fmt=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});return obs.every(x=>rows.some(r=>r.innerText.includes(fmt.format(Date.parse(x.date))+' · МСК')))})()""")
assert check and 'МСК' in last['at'],last;write('new-last.json',last)
shopshot();show(manual);tap(manual);until("!!document.querySelector('p.error') && document.querySelectorAll('button.pay').length===2")
tap(manual);until("!document.querySelector('p.error') && document.querySelectorAll('button.pay').length===2")
assert len(sample()['paid'])==2
write('result.json',{'sha':os.getenv('GITHUB_SHA'),'run':os.getenv('GITHUB_RUN_ID'),'previous_sha':hashlib.sha256(previous.read_bytes()).hexdigest(),'candidate_sha':installed_hash(),'old_new_identity':new,'seconds_to_second_record':round(dt,3),'platform':'GitHub-hosted Android 15/API 35 Google APIs ordinary WebView','proof':'same install, raw time, purchase, renewal, error preservation, no duplicate; synthetic inputs','screenshot_sha':hashlib.sha256((proof/'04-shop.png').read_bytes()).hexdigest()})
note('B: new same-install Shop displayed purchase and renewal automatically after '+str(round(dt,3))+'s; agreed Moscow timestamp verified on actual row, manual error retained payments, recovery avoided duplicates.')
