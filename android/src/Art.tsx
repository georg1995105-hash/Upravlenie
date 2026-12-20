import React from "react"
export const styles=[['taiga','Хвоя','Капли росы'],['tide','Прилив','Северное море'],['iris','Янтарь','Золотая орбита'],['stone','Графит','Холодный металл']]
function stars(){
 return Array.from({length:48},(_,i)=><circle key={i} cx={77+(i*61.73)%169} cy={8+(i*11.37)%87} r={i%8===0?1.12:.6} fill="white" opacity={.24+(i%6)*.12}/>)
}
function Pine({id}){
 const paint=k=>'url(#'+id+k+')'
 // Reuse the needle geometry on each shoot. Length tapers towards the tip.
 const needles=Array.from({length:26},(_,i)=>{
  const t=i/25,x=72*t,y=-7*Math.sin(t*2.7),len=14+14*Math.sin(t*3.4)
  return [1,-1].map(side=>{
   const dx=8+19*t+6*Math.sin(i*37+side),dy=side*len*(.82+.19*Math.cos(i*13+side))
   return <path key={i*side+side} d={`M${x} ${y}q${dx*.62} ${dy*.24} ${dx} ${dy}q${-dx*.39} ${-dy*.38} ${-dx} ${-dy}`}
    fill={paint(side===1?'light':'dark')} opacity={.83+.16*Math.sin(i*8.2)}/>
  })
 })
 return <>
  <defs>
   <radialGradient id={id+'mist'}><stop stopColor="#27ffa3" stopOpacity=".4"/><stop offset="1" stopColor="#00c671" stopOpacity="0"/></radialGradient>
   <linearGradient id={id+'light'} x2=".28" y2="1"><stop stopColor="#082f28"/><stop offset=".62" stopColor="#35ce83"/><stop offset="1" stopColor="#c1ffb7"/></linearGradient>
   <linearGradient id={id+'dark'} x2=".82" y2=".7"><stop stopColor="#a1ffd2"/><stop offset=".45" stopColor="#11ac64"/><stop offset="1" stopColor="#075039"/></linearGradient>
   <radialGradient id={id+'dew'} cx=".32" cy=".29" r=".72"><stop stopColor="#faffec"/><stop offset=".21" stopColor="#b6ffda"/><stop offset=".53" stopColor="#137849"/><stop offset=".95" stopColor="#78f8b3"/></radialGradient>
   <g id={id+'sprig'}>
    <path d="M-8 1Q30 -12 87 -2" stroke="#4e8052" strokeWidth="2" fill="none"/>
    {needles}
   </g>
  </defs>
  <circle cx="158" cy="84" r="104" fill={paint('mist')}/>
  <g opacity=".43"><use href={'#'+id+'sprig'} transform="translate(254,82) rotate(-158) scale(1.16)"/><use href={'#'+id+'sprig'} transform="translate(251,156) rotate(-103) scale(1.24)"/></g>
  <path d="M270 151Q207 84 124 64" stroke="#477b49" strokeWidth="4" fill="none"/>
  <use href={'#'+id+'sprig'} transform="translate(199,99) rotate(-110) scale(.9)"/>
  <use href={'#'+id+'sprig'} transform="translate(184,88) rotate(-154) scale(1.13)"/>
  <use href={'#'+id+'sprig'} transform="translate(217,107) rotate(169) scale(1.05)"/>
  <use href={'#'+id+'sprig'} transform="translate(254,143) rotate(-116) scale(.98)"/>
  {[[137,66,4],[177,42,3],[201,108,5],[150,124,2.4],[222,91,2.6]].map(([x,y,r])=><circle key={x} cx={x} cy={y} r={r} fill={paint('dew')}/>)}
 </>
}
function Amber({id}){
 const paint=k=>'url(#'+id+k+')'
 return <>
  <defs>
   <radialGradient id={id+'halo'}><stop stopColor="#ffdc70"/><stop offset=".39" stopColor="#ffb332"/><stop offset=".53" stopColor="#ed790a" stopOpacity=".54"/><stop offset="1" stopColor="#fb7100" stopOpacity="0"/></radialGradient>
   <radialGradient id={id+'shadow'} cx=".34" cy=".29" r=".72"><stop stopColor="#211725"/><stop offset=".68" stopColor="#402127"/><stop offset=".94" stopColor="#8c3d13"/><stop offset="1" stopColor="#ffaf38"/></radialGradient>
   <linearGradient id={id+'ring'} x1="0" x2="1" y1=".9" y2=".08"><stop stopColor="#ffaa21" stopOpacity="0"/><stop offset=".39" stopColor="#ffba52"/><stop offset=".68" stopColor="#ffedbd"/><stop offset="1" stopColor="#ff8a18" stopOpacity=".15"/></linearGradient>
   <radialGradient id={id+'flare'}><stop stopColor="#fffde1"/><stop offset=".16" stopColor="#ffd671"/><stop offset="1" stopColor="#ffb32a" stopOpacity="0"/></radialGradient>
  </defs>
  <circle cx="157" cy="80" r="96" fill={paint('halo')}/>
  {stars()}
  <g transform="rotate(-23 159 79)" stroke={paint('ring')} fill="none">
   {[20,24,30,39].map((r,i)=><ellipse key={r} cx="159" cy="79" rx={95+i*15} ry={r} strokeWidth={i===0?2:.8}/>)}
  </g>
  <circle cx="157" cy="80" r="39" fill="#fff2b0"/>
  <circle cx="155" cy="78" r="38" fill={paint('shadow')}/>
  <g transform="rotate(-23 159 79)" fill="none" stroke={paint('ring')}>
   {[20,24,30,39].map((r,i)=><path key={r} d={`M${64-i*15} 79a${95+i*15} ${r} 0 0 0 ${190+i*30} 0`} strokeWidth={i===0?2:.8}/>)}
  </g>
  <circle cx="186" cy="104" r="23" fill={paint('flare')}/>
  <path d="M185 92l1.5 10 14 2-14 1-1 10-1.6-10-14-1 14-1.5Z" fill="#fffae2"/>
  <circle cx="96" cy="61" r="5" fill="#ffcb64"/><circle cx="104" cy="59" r="1.5" fill="#fff0b3"/>
 </>
}
function Metal({id}){
 const paint=k=>'url(#'+id+k+')'
 const stops=['#334353','#849ebc','#eff9ff','#88ade0','#324361','#152337','#425374','#91b2e3','#e6f4ff','#728eb0','#263548']
 const gradient=(key,angle)=><linearGradient id={id+key} gradientUnits="userSpaceOnUse" x1="58" y1="100" x2="263" y2="100" gradientTransform={'rotate('+angle+' 165 100)'}>
  {stops.map((color,i)=><stop key={i} stopColor={color} offset={[0,.18,.29,.34,.43,.57,.67,.77,.81,.9,1][i]}/>)}
 </linearGradient>
 return <>
  <defs>
   {gradient('foil',-34)}{gradient('silver',25)}{gradient('steel',-8)}
   <radialGradient id={id+'ice'}><stop stopColor="#e0f6ff"/><stop offset=".23" stopColor="#a1d6ff" stopOpacity=".62"/><stop offset="1" stopColor="#609aff" stopOpacity="0"/></radialGradient>
   <linearGradient id={id+'edge'} x1="0" x2="0" y1="0" y2="1"><stop stopColor="#e5f6ff"/><stop offset=".43" stopColor="#a7bee4"/><stop offset="1" stopColor="#3c5988"/></linearGradient>
  </defs>
  <circle cx="158" cy="58" r="95" fill={paint('ice')} opacity=".34"/>
  <path d="M56 172C132 131 103 11 184 40S230 31 266 8L264 81C219 143 182 30 134 76S102 174 56 172" fill={paint('silver')} stroke={paint('edge')} strokeWidth=".8"/>
  <path d="M66 166C110 143 120 29 177 59S223 64 253 15L258 105C206 159 168 65 134 99S101 175 66 166" fill={paint('foil')} stroke={paint('edge')} strokeWidth=".9"/>
  <path d="M41 175C105 149 130 30 194 83S235 93 265 40L265 117C194 138 183 80 135 119S71 186 41 175" fill={paint('steel')} stroke={paint('edge')} strokeWidth=".8"/>
  <path d="M42 184C102 162 133 57 193 102Q234 135 272 50V180Z" fill={paint('foil')} opacity=".64"/>
  {Array.from({length:14},(_,i)=><path key={i} d={`M60 ${169+i*2}C118 ${143+i*3} 135 ${48+i*4} 194 ${98+i*3}Q238 ${142+i*2} 261 ${71+i*4}`} stroke="#dbecff" strokeOpacity={i===0?.85:.22} fill="none" strokeWidth={i===0?1.1:.6}/>)}
  <circle cx="149" cy="42" r="21" fill={paint('ice')} opacity=".84"/>
  <path d="M149 32l1 9 10 1-10 1-1 9-1-9-10-1 10-1Z" fill="#f3fcff"/>
 </>
}
export function Art({theme,id}){
 const variant=theme==='taiga'?<Pine id={id}/>:theme==='iris'?<Amber id={id}/>:theme==='stone'?<Metal id={id}/>:null
 if(variant)return <svg className="art" viewBox="0 0 240 180" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">{variant}</svg>
 return <svg className="art" viewBox="0 0 240 180" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
 <defs>
 <radialGradient id={id+'glow'}><stop stopColor="var(--shine)" stopOpacity=".84"/><stop offset="1" stopColor="var(--shine)" stopOpacity="0"/></radialGradient>
 <linearGradient id={id+'sea'} x1="0" x2="1" y1="0" y2="1"><stop stopColor="var(--shine)"/><stop offset="1" stopColor="var(--ink)"/></linearGradient>
 </defs>
 <circle cx="169" cy="68" r="115" fill={'url(#'+id+'glow)'}/>
 <circle cx="152" cy="67" r="22" fill="var(--sun)" opacity=".91"/>
 {Array.from({length:15},(_,i)=><path key={i} d={`M0 ${100+i*6} Q60 ${70+i*9},120 ${106+i*6} T270 ${72+i*7}`} fill={'url(#'+id+'sea)'} stroke="var(--sun)" strokeOpacity=".37" strokeWidth=".8" opacity={.35+i*.04}/>)}
 <path d="M129 56q5 -2 9 2q2 -5 8 -6M114 66q4 -2 7 1q2 -4 5 -4" stroke="var(--ink)" strokeWidth="1.5" fill="none"/>
 </svg>
}
