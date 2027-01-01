import {useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import Mobile from './mobile'
import {HealthProvider,OfflineGuide} from './Health'
import {badge} from './graphics'
import {api} from './request'
import './globals.css'
import './skin.css'

window.goBack=()=>{
 const dialog=document.querySelector("dialog[open]");if(dialog){dialog.close();return true}
 const screen=location.hash
 if(!screen||screen==='#home')return false
 location.hash=screen.startsWith('#servers/')?'#servers':screen.startsWith('#edit/')?'#'+(window.originTab||'search'):screen==='#history'?'#search':'#home'
 return true
}
function Root(){
 const [theme,paint]=useState(window.Device.theme())
 function choose(t){paint(t);window.Device.paint(t)}
 document.documentElement.dataset.color=theme
 const [active,open]=useState(false),[busy,wait]=useState(true),[error,fail]=useState(''),[code,set]=useState(''),[first,need]=useState(false)
 async function check(value=''){
  wait(true);fail('')
  try{
   const status=await api('login','POST',{code:value.trim()})
   if(status.authorized)open(true)
   else need(true)
  }catch(e){fail(e.message)}finally{wait(false)}
 }
 useEffect(()=>{check()},[])
 if(active)return <HealthProvider><Mobile theme={theme} choose={choose}/></HealthProvider>
 return <main className="screen">
 <header className="hero"><p className="identity">{badge}УПРАВЛЕНИЕ</p><h1>Серверы<br/>и подписки<span>.</span></h1><p className="status">Личный доступ</p></header>
 <form className="records" onSubmit={e=>{e.preventDefault();check(code)}}>
 {first&&<div className="card form-panel">
 <h2 className="name">Подключить телефон</h2>
 <label className="field">Одноразовый код<input type="password" autoComplete="off" autoCorrect="off" autoCapitalize="off" placeholder="Вставьте код из файла" value={code} required onChange={e=>set(e.target.value)}/></label>
 <p className="place">Код понадобится только при первом входе. Приложение привяжется к этому устройству.</p>
 </div>}
 {error&&<p className="error">{error}</p>}
 <button type="submit" className="action main" disabled={busy}>{busy?'Проверка доступа…':first?'Подключить':'Повторить'}</button>
 </form><OfflineGuide/></main>
}
createRoot(document.getElementById('root')).render(<Root/>)
