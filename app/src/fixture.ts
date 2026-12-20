type Input={address:string,desiredPort?:number};
export function createFixture(){
 let row:any=null, polls=0, down=false;
 const status=async()=>{
  if(down)throw new Error('fixture unavailable');
  if(row?.state==='queued')row={...row,state:'active',stage:'prepare'};
  else if(row?.state==='active'&&++polls>=2)
   row=row.ip.endsWith('.11')?{...row,state:'stopped',stage:'prepare',reason:'case12'}:{...row,state:'ready',stage:'done'};
  return {enabled:true,items:row?[{...row}]:[]};
 };
 const start=async(input:Input)=>{
  if(down)throw new Error('fixture unavailable');
  if(!['192.0.2.10','192.0.2.11'].includes(input.address))return {state:'stopped',reason:'case01'};
  const port=input.desiredPort??40220;
  if(!Number.isInteger(port)||port<1024||port>65535||port===40221)return {state:'stopped',reason:'case02'};
  if(row)return row.ip===input.address&&row.port===port?{...row}:{state:'stopped',reason:'case03'};
  polls=0; row={id:'fixture-1',ip:input.address,port,stage:'enroll',state:'queued'};
  return {...row};
 };
 return {status,start,setUnavailable:(value:boolean)=>{down=value}};
}
