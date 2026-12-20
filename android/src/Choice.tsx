import React,{useRef} from 'react'
import {Check,ChevronDown,X} from 'lucide-react'

export function Choice({title,name,value,options,change}){
 const ref=useRef<HTMLDialogElement>(null)
 const current=options.find(([id])=>id===value)
 function show(){
  const dialog=ref.current
  dialog.showModal()
  dialog.querySelector<HTMLElement>('[aria-pressed=true]')?.focus()
 }
 return <div className="field">{title}
  <button type="button" className="choice" name={name} aria-label={title} aria-haspopup="dialog" onClick={show}>
   <span>{current?.[1]||'Не выбран'}</span><ChevronDown size={16}/>
  </button>
  <dialog ref={ref} aria-label={title} onClick={e=>{if(e.target===ref.current)ref.current.close()}}>
   <div className="picker">
    <div className="row"><b>{title}</b><button type="button" className="small" aria-label="Закрыть" onClick={()=>ref.current.close()}><X size={18}/></button></div>
    {options.map(([id,text])=><button type="button" key={id} aria-pressed={id===value} onClick={()=>{change(id);ref.current.close()}}>
     <span>{text}</span>{id===value&&<Check size={19}/>}
    </button>)}
   </div>
  </dialog>
 </div>
}
