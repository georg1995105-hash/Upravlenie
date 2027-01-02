import React from 'react'
import {Clock3,Users,ChevronRight,Plus,Activity,MemoryStick,ArrowUpRight,ScanLine,CalendarDays,PenLine,Server,MoreHorizontal} from 'lucide-react'
import {term} from './model'
import {api} from './request'
import {NodeHistory} from './NodeHistory'
import {xrayConfirmed,nodeCheckResult} from './serverInventory.mjs'
export function Flag({cc}){
 const stripes={NL:['#b72840','#fff','#2552a4'],RU:['white','#184db8','#e73b45'],DE:['#222','#e33540','#ffce46'],PL:['white','#ec325a'],FI:['white'],SE:['#087ab7']}
 const colors=stripes[cc]
 if(!cc)return <Server className="country countryUnknown" size={23} aria-hidden="true"/>
 if(!colors)return <span className="country">{cc}</span>
 return <svg className="country" viewBox="0 0 36 26">{colors.map((c,i)=><rect key={i} x="0" y={26*i/colors.length} width="36" height={26/colors.length+.4} fill={c}/>)}{['FI','SE'].includes(cc)&&<path stroke={cc==='FI'?'#215399':'#ffce38'} strokeWidth="5" d="M12 0V26M0 13H36"/>}</svg>
}
function Meter({label,value,Icon}){
 const pct=Number.isFinite(value)?Math.round(value):null
 return <div><div className="metric"><Icon size={15}/>{label}<b>{pct===null?'—':pct+'%'}</b></div><div className="track"><i style={{width:Math.min(100,pct||0)+'%',background:pct>85?'#ffab84':undefined}}/></div></div>
}
function rentalLabel(n){
 if(!n.source)return term(n.due)
 const date=typeof n.due==='string' && /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(n.due)
 return date && Number.isFinite(Date.parse(n.due)) ? date[3]+'.'+date[2]+'.'+date[1] : 'Дата не указана'
}
export function Panel({n,detail,compact=false,outdated=false,refresh}){
 const [more,setMore]=React.useState(false)
 const [checked,set]=React.useState(null)
 const report=outdated ? (checked?'Нет свежих данных. Повторите проверку.':'') :
   checked&&checked===nodeCheckResult(n)?checked:''
 const [busy,wait]=React.useState(false)
 const [renaming,rename]=React.useState(false),[alias,setAlias]=React.useState('')
 const [saving,saveBusy]=React.useState(false),[renameStatus,showRenameStatus]=React.useState('')
 const left=n.due?Date.parse(n.due)-Date.now():null
 const link='#node/'+n.uuid
 const online=!outdated&&xrayConfirmed(n)
 const status=online?'В сети':outdated?'Нет данных':n.state==='Офлайн'?'Офлайн':n.state==='Онлайн'?'Проверить':'Нет данных'
 async function inspect(){
  if(busy)return
  wait(true);set(null)
  try{
   const next=await refresh()
   if(!next)return
   const row=next.nodes.find(x=>x.uuid===n.uuid)
   if(row)set(nodeCheckResult(row))
  }catch{set('error')}finally{wait(false)}
 }
 async function saveAlias(event){
  event.preventDefault()
  if(saving)return
  saveBusy(true);showRenameStatus('')
  try{
   await api('expenseRow','PUT',{kind:'node',id:n.uuid,alias:alias.trim()})
   rename(false)
   showRenameStatus('Название сохранено')
   window.dispatchEvent(new Event('upravlenie:nodes-changed'))
  }catch(e){showRenameStatus(e.message)}finally{saveBusy(false)}
 }
 const title=<a href={link} className="panelTop"><Flag cc={n.cc}/><div className="nodeInfo"><strong>{n.alias||n.name}</strong><small>{[n.place,n.provider].filter(Boolean).join(' · ')}</small></div>
 <div className="signal">{online?<><i role="img" aria-label="Нода доступна"/><span>В сети</span></>:<><i/>{status}</>}</div></a>
 if(compact&&!detail){
  return <article className={'panel nodeLine '+(online?'':'down')}>
   <div className="nodeLineMain"><a className="nodeLineLink" href={link}><Flag cc={n.cc}/><div className="nodeLineInfo"><strong>{n.alias||n.name}</strong><small><span className={'nodeState '+(online?'up':'')} aria-label={status}>{status}</span><span className="nodeTerm">{n.source?'Дата из названия · '+rentalLabel(n):n.due?term(n.due):n.place||n.provider}</span></small></div></a>
   <button className="nodeMore" type="button" aria-label={'Действия: '+(n.alias||n.name)} aria-expanded={more} onClick={()=>setMore(!more)}><MoreHorizontal aria-hidden="true" size={20}/></button></div>
   {more&&<div className="nodeLineActions" data-skip-drag><div className="panelActions"><button disabled={busy} onClick={inspect}><ScanLine size={16}/>{busy?'Проверка…':'Проверить'}</button><a href={n.url||link} rel="noreferrer">Продлить<ArrowUpRight size={16}/></a></div>{report&&<small className="result">{report}</small>}</div>}
  </article>
 }
 return <article className={'panel '+(online?'':'down')}>
 {detail?<div className="row">{title}<button type="button" className="small" aria-label="Изменить название" aria-expanded={renaming} disabled={saving} onClick={()=>{setAlias(n.alias||'');showRenameStatus('');rename(!renaming)}}><PenLine size={15}/></button></div>:title}
 {renaming&&<form className="stack" onSubmit={saveAlias}>
  <label className="field">Название<input maxLength={80} placeholder={n.name} value={alias} onChange={e=>setAlias(e.target.value)}/></label>
  <small>Пустое поле вернёт актуальное название из панели.</small>
  <button className="action main" disabled={saving}>Сохранить</button>
 </form>}
 {renameStatus&&<small className="result" role="status">{renameStatus}</small>}
 {detail&&<><a href={link} className="statLine"><Users size={16}/> <b aria-label={'Пользователей: '+(n.online??'нет данных')}>{n.online??'—'}</b><span/><Clock3 size={15}/> Xray <b>{n.uptime>0?(n.uptime>=86400?Math.floor(n.uptime/86400)+' д '+Math.floor(n.uptime/3600%24)+' ч':n.uptime>=3600?Math.floor(n.uptime/3600)+' ч':Math.floor(n.uptime/60)+' мин'):'—'}</b><ChevronRight size={16}/></a>
 <div className="meters"><Meter Icon={Activity} label="CPU" value={n.load}/><Meter Icon={MemoryStick} label="Память" value={n.memory}/></div>
 <small className="cpuStamp">{n.cpuAt?'CPU за '+n.cpuMinutes+' мин · замер в '+new Date(n.cpuAt*1000).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):n.cpuReason==='systemd'?'Замер отклонён: системная проверка не пройдена':n.cpuReason==='collector'?'Замер отклонён проверкой состояния':'Нет свежего замера CPU'}</small>
 <NodeHistory key={n.uuid} uuid={n.uuid}/></>}
 <div className="billing"><a href={'#expenses/'+n.uuid}><small>Стоимость</small><b className="mint">{n.price||'Указать цену'}</b></a><a href={link}><small>{n.source?'Дата из названия':'Срок действия'}</small><b className={!n.source&&left!==null&&left<=3*86400000?'soon':''}>{rentalLabel(n)}</b></a></div>
 {!detail&&<><div className="panelActions"><button disabled={busy} onClick={inspect}><ScanLine size={16}/>{busy?'Проверка…':'Проверить'}</button><a href={n.url||link} rel="noreferrer">Продлить<ArrowUpRight size={16}/></a></div>{report&&<small className="result">{report}</small>}</>}
 </article>
}
