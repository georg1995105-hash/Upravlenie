export function nextMonthDate(value){
 if(typeof value!=='string'||!/^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.test(value))return null
 const [year,month,day]=value.split('-').map(Number)
 const days=(y,m)=>m===2?((y%4===0&&(y%100!==0||y%400===0))?29:28):([4,6,9,11].includes(m)?30:31)
 if(year<1||year>9999||month<1||month>12||day<1||day>days(year,month))return null
 const y=year+(month===12?1:0),m=month===12?1:month+1
 if(y>9999)return null
 const d=Math.min(day,days(y,m))
 return String(y).padStart(4,'0')+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0')
}
