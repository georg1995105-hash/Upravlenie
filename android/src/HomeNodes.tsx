import React from 'react'
import {LayoutGrid,List} from 'lucide-react'
import {Panel} from './Panel'
const KEY='upravlenie.home.nodes.v1'
function read(){try{const p=JSON.parse((window.Device?.homeNodeViewPrefs?window.Device.homeNodeViewPrefs():localStorage.getItem(KEY))||'{}');return {mode:p?.mode==='list'?'list':'cards',ids:Array.isArray(p?.ids)?[...new Set(p.ids.filter(x=>typeof x==='string'))]:[]}}catch{return {mode:'cards',ids:[]}}}
function ordered(nodes,ids){const left=new Map(nodes.map(n=>[n.uuid,n])), result=[];for(const id of ids){const n=left.get(id);if(n){result.push(n);left.delete(id)}}return result.concat(Array.from(left.values()))}
function move(ids,id,to){const a=ids.indexOf(id);if(a<0||to<0||to>=ids.length||a===to)return ids;const result=ids.slice();result.splice(to,0,result.splice(a,1)[0]);return result}
function scrollHost(el){for(let p=el.parentElement;p;p=p.parentElement){if(/auto|scroll/.test(getComputedStyle(p).overflowY)&&p.scrollHeight>p.clientHeight)return p}return document.scrollingElement}
export function HomeNodes({nodes,error,loaded,refresh}){
 const [p,setP]=React.useState(read),[announcement,announce]=React.useState(''),host=React.useRef(null),live=React.useRef(null),suppress=React.useRef(0)
 const rows=ordered(nodes||[],p.ids)
 const pref=React.useRef(p),[storageError,setStorageError]=React.useState(false)
 const update=change=>{const next={...pref.current,...change};pref.current=next;setP(next);try{const json=JSON.stringify(next);if(window.Device?.saveHomeNodeViewPrefs){if(!window.Device.saveHomeNodeViewPrefs(json))throw Error('preferences')}else localStorage.setItem(KEY,json);setStorageError(false)}catch{setStorageError(true)}}
 function finish(id,index){const current=rows.map(n=>n.uuid),next=move(current,id,index);if(next===current)return;update({ids:next});announce((rows.find(n=>n.uuid===id)?.alias||rows.find(n=>n.uuid===id)?.name||'Нода')+': позиция '+(index+1)+' из '+rows.length)}
 live.current={finish,ids:rows.map(n=>n.uuid)}
 const layoutKey=JSON.stringify(live.current.ids)
 React.useEffect(()=>{
  const el=host.current;if(!el)return
  let g=null,raf=0,timer=0
  const items=()=>Array.from(el.querySelectorAll(':scope > [data-node-id]'))
  const clear=()=>{clearTimeout(timer);cancelAnimationFrame(raf);raf=0;if(g?.active){for(const row of items()){row.style.transform='';row.classList.remove('lifted','shifting')}}g=null}
  const frame=()=>{if(!g?.active)return;const s=g.scroller,box=s===document.scrollingElement?{top:0,bottom:innerHeight}:s.getBoundingClientRect(),zone=Math.min(78,(box.bottom-box.top)/4);let d=0;if(g.y<box.top+zone)d=-Math.min(14,(box.top+zone-g.y)/4);else if(g.y>box.bottom-zone)d=Math.min(14,(g.y-box.bottom+zone)/4);if(d)s.scrollTop+=d;
   const shift=s.scrollTop-g.scroll,y=g.y-g.startY+shift;g.row.style.transform='translate3d(0,'+y+'px,0)'
   const center=g.base[g.from].mid+y;let to=g.from
   for(let i=0;i<g.base.length;i++){if(i<g.from&&center<g.base[i].mid){to=i;break}if(i>g.from&&center>g.base[i].mid)to=i}
   if(to!==g.to){g.to=to;const gap=g.base.length<2?0:Math.max(0,g.base[1].top-g.base[0].bottom),size=g.base[g.from].height+gap;g.base.forEach((b,i)=>{if(i!==g.from)b.row.style.transform='translate3d(0,'+((i>g.from&&i<=to)?-size:(i<g.from&&i>=to)?size:0)+'px,0)'})}
   raf=requestAnimationFrame(frame)
  }
  const start=(e,x,y,type)=>{if(g||e.target.closest('button,input,textarea,.panelActions,.billing,summary,[data-skip-drag]'))return;const row=e.target.closest('[data-node-id]');if(!row||row.parentElement!==el)return;const all=items();if(all.length<2)return
   g={row,id:row.dataset.nodeId,startX:x,startY:y,y,type,active:false}
   timer=setTimeout(()=>{if(!g)return;const scroller=scrollHost(el);g.base=items().map(row=>{const r=row.getBoundingClientRect();return {row,top:r.top,bottom:r.bottom,mid:(r.top+r.bottom)/2,height:r.height}});g.from=g.base.findIndex(b=>b.row===g.row);if(g.from<0){clear();return}g.to=g.from;g.active=true;g.scroller=scroller;g.scroll=scroller.scrollTop;g.row.classList.add('lifted');g.base.forEach(b=>{if(b.row!==g.row)b.row.classList.add('shifting')});raf=requestAnimationFrame(frame)},420)
  }
  const motion=(e,x,y,type)=>{if(!g||type!==g.type)return;if(!g.active){if(Math.hypot(x-g.startX,y-g.startY)>8)clear();return}if(e.cancelable)e.preventDefault();g.y=y}
  const end=(e,cancel=false)=>{if(!g)return;const {active,id,to}=g;if(active){if(e?.cancelable)e.preventDefault();suppress.current=performance.now()+400}clear();if(active&&!cancel)live.current?.finish(id,to)}
  const ts=e=>{if(e.touches.length!==1){end(e,true);return}start(e,e.touches[0].clientX,e.touches[0].clientY,'touch')},tm=e=>{if(e.touches.length!==1){end(e,true);return}motion(e,e.touches[0].clientX,e.touches[0].clientY,'touch')},te=e=>{if(g?.type==='touch')end(e)},tc=e=>end(e,true)
  const ms=e=>{if(e.button===0&&!e.sourceCapabilities?.firesTouchEvents)start(e,e.clientX,e.clientY,'mouse')},mm=e=>motion(e,e.clientX,e.clientY,'mouse'),me=e=>{if(g?.type==='mouse')end(e)}
  const click=e=>{if(performance.now()<suppress.current){e.stopImmediatePropagation();e.preventDefault()}},ctx=e=>{if(g)e.preventDefault()},blur=()=>end(null,true),cancelDrag=e=>{if(g)e.preventDefault()}
  el.addEventListener('touchstart',ts,{passive:true});el.addEventListener('touchmove',tm,{passive:false});el.addEventListener('touchend',te,{passive:false});el.addEventListener('touchcancel',tc);el.addEventListener('mousedown',ms);window.addEventListener('mousemove',mm);window.addEventListener('mouseup',me);el.addEventListener('click',click,true);el.addEventListener('contextmenu',ctx);el.addEventListener('dragstart',cancelDrag);window.addEventListener('blur',blur)
  return ()=>{clear();el.removeEventListener('touchstart',ts);el.removeEventListener('touchmove',tm);el.removeEventListener('touchend',te);el.removeEventListener('touchcancel',tc);el.removeEventListener('mousedown',ms);window.removeEventListener('mousemove',mm);window.removeEventListener('mouseup',me);el.removeEventListener('click',click,true);el.removeEventListener('contextmenu',ctx);el.removeEventListener('dragstart',cancelDrag);window.removeEventListener('blur',blur)}
 },[layoutKey,p.mode])
 return <section className="records homeNodes" aria-label="Ноды"><div className="row listHeader"><h2 className="section-title">Серверы</h2><div className="nodeViewSwitch" data-view={p.mode} role="group" aria-label="Вид нод">{[['cards','Карточки',LayoutGrid],['list','Список',List]].map(([v,label,Icon])=><button type="button" key={v} title={label} aria-label={label} aria-pressed={p.mode===v} onClick={()=>update({mode:v})}><Icon aria-hidden="true" size={19}/></button>)}</div><a href="#servers" className="small serverEntry">+ Сервер</a></div>
 {storageError&&<p className="error" role="status">Не удалось сохранить вид и порядок нод на устройстве.</p>}
 {error&&<p role="alert" className="error">{error}{loaded?' Показаны последние данные.':''}</p>}
 <div className={'nodeDeck '+p.mode} ref={host}>{rows.map((n,i)=><div key={n.uuid} data-node-id={n.uuid} className="nodeSlot" tabIndex={0} aria-label={(n.alias||n.name)+'. Позиция '+(i+1)+' из '+rows.length} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onKeyDown={e=>{if(e.target!==e.currentTarget||!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();finish(n.uuid,i+(e.key==='ArrowUp'?-1:1))}}><Panel n={n} refresh={refresh} compact={p.mode==='list'} outdated={!!error}/></div>)}</div>
 {!loaded&&!error&&<p className="hint" role="status">Загружаем серверы…</p>}{loaded&&!rows.length&&<p className="hint">В панели пока нет нод</p>}<span className="nodeSr" aria-live="polite">{announcement}</span></section>
}
