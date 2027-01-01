const epochEnd=253402300799
const int=(x,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max
function exact(x,names) {
 const keys=names.split(' ')
 return x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&
  keys.every(k=>Object.prototype.hasOwnProperty.call(x,k))
}
function row(x,n){
 return exact(x,'ordinal role lifecycle power locked expiresAt monthlyMinor')&&x.ordinal===n&&
  ['owner','admin','view'].includes(x.role)&&['active','expired_stopped','reload','unknown'].includes(x.lifecycle)&&
  ['running','paused','stopped','on','off','unknown'].includes(x.power)&&typeof x.locked==='boolean'&&
  (x.expiresAt===null||int(x.expiresAt,1,epochEnd))&&int(x.monthlyMinor)
}
export function hosted(value,now){
 if(!int(now,1,epochEnd)||!exact(value,'schema view status reason checkedAt expiresAt historyGap retryAfterSeconds data')||
  value.schema!==1||value.view!=='sync')return null
 const {data:d,status,reason,historyGap:g,checkedAt:t,expiresAt:e,retryAfterSeconds:after}=value
 if(status==='unavailable'){
  if(!['no_access','rate_limit','unavailable','invalid_data'].includes(reason)||d!==null||
    g!==null||t!==null||e!==null||!(after===null||(['unavailable','rate_limit'].includes(reason)&&int(after,1))))return null
  return value
 }
 if(typeof g!=='boolean'||after!==null||!int(t,1,now)||!int(e,now+1,Math.min(epochEnd,t+120))||
  !exact(d,'currency balanceMinor monthlySpendMinor active totalEver listed owned shared locked truncated items')||
  d.currency!=='USD'||!int(d.balanceMinor,Number.MIN_SAFE_INTEGER)||!int(d.monthlySpendMinor)||
  !int(d.active)||!int(d.totalEver,d.active)||!int(d.listed,0,128)||
  !['owned','shared','locked'].every(k=>int(d[k],0,d.listed))||d.owned+d.shared!==d.listed||d.truncated!==(d.listed>100)||
  !Array.isArray(d.items)||d.items.length!==Math.min(d.listed,100))return null
 let owned=0,locked=0,incomplete=d.truncated
 for(let i=0;i<d.items.length;++i){
  const r=d.items[i]
  if(!row(r,i+1))return null
  owned+=Number(r.role==='owner')
  locked+=Number(r.locked)
  if(r.expiresAt===null||r.lifecycle==='unknown'||r.power==='unknown')incomplete=true
 }
 const hidden=d.listed-d.items.length
 if(!int(d.owned,owned,owned+hidden)||!int(d.locked,locked,locked+hidden))return null
 return status===(g||incomplete?'partial':'ok')&&reason===(g?'history_gap':incomplete?'incomplete':'ok')?value:null
}
export function dollars(cents){
 if(!Number.isSafeInteger(cents))throw Error('amount')
 const raw=String(Math.abs(cents)).padStart(3,'0')
 return (cents<0?'−':'')+raw.slice(0,-2)+','+raw.slice(-2)+' USD'
}
export function inconsistent(r,now){
 return r.expiresAt!==null&&((r.lifecycle==='active'&&r.expiresAt<=now)||
  (r.lifecycle==='expired_stopped'&&r.expiresAt>now))
}
export function reviewSoon(items,now){
 return items.filter(r=>r.locked||r.lifecycle!=='active'||r.power==='unknown'||r.expiresAt===null||
  r.expiresAt<=now+7*86400).sort((a,b)=>(a.expiresAt??0)-(b.expiresAt??0))
}
