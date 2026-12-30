"""Only for the isolated GitHub Android fixture. Never modifies the shipped bridge."""
from pathlib import Path
import json,sys
source=Path(__file__).with_name('build_emulator_fixture.py')
s=source.read_text()
ids=['10000000-0000-4000-8000-%012d'%i for i in range(1,8)]
names=['Baltic Lab','North Lab','Express Lab','Nordic Lab','Central Lab','Pacific Lab','New Lab']
cc=['PL','NL','DE','FI','SE','NL','DE']
def node(i):return dict(uuid=ids[i],name=names[i],alias='',cc=cc[i],place=['Польша','Нидерланды','Германия','Финляндия','Швеция','Нидерланды','Германия'][i],provider='',state='Онлайн',service='работает',load=15+i,memory=34+i,online=18+i,uptime=98200,price='510 ₽ / месяц',due='2027-01-21',source=False,url='',cpuAt=1798636140,cpuMinutes=20)
arr=lambda indices:json.dumps(json.dumps([node(i) for i in indices],ensure_ascii=False),ensure_ascii=False)
a='case "nodes": return new JSONObject().put("nodes",new JSONArray());'
b='case "nodes": return new JSONObject().put("nodes",new JSONArray(getIntent().getIntExtra("fixture_nodes_variant",0)==1 ? '+arr([3,5,0,6,2,4])+' : '+arr(range(6))+'));'
assert s.count(a)==1
s=s.replace(a,b)
s=s.replace("private JSONObject fixtureVps;","private int shopFixtureReads=0;\n    private JSONObject fixtureVps;")
shop=r'''case "shop": {
               int n=++shopFixtureReads;
               if(n==3) throw new JSONException("QA: источник временно недоступен");
               long ts=System.currentTimeMillis()/1000;
               String date=java.time.Instant.ofEpochSecond(ts-5).toString();
               JSONArray clients=new JSONArray().put(new JSONObject().put("id","qa-one").put("username","qa_purchase")).put(new JSONObject().put("id","qa-two").put("username","qa_renewal"));
               JSONObject one=new JSONObject().put("id","qa-p1").put("client","qa-one").put("date",date).put("currency","RUB").put("price",150).put("kind","NEW").put("plan","QA");
               JSONArray payments=new JSONArray().put(one);
               if(n>=2)payments.put(new JSONObject().put("id","qa-p2").put("client","qa-two").put("date",date).put("currency","RUB").put("price",320).put("kind","RENEW").put("plan","QA"));
               return new JSONObject().put("at",ts).put("clients",clients).put("payments",payments);
            }
            '''
assert s.count('case "vpsWorkflowStatus": {')==1
s=s.replace('case "vpsWorkflowStatus": {',shop+'case "vpsWorkflowStatus": {')
a='        java.write_text(source)'
b='''        assert source.count("web=new WebView(this);")==1
        source=source.replace("web=new WebView(this);","WebView.setWebContentsDebuggingEnabled(true); web=new WebView(this);")
        source=source.replace('getString("theme","taiga")','getString("theme","tide")')
        source=source.replace('getBoolean("lock",true)','getBoolean("lock",false)')
        java.write_text(source)'''
assert s.count(a)==1
exec(compile(s.replace(a,b),str(source),'exec'),{'__file__':str(source),'__name__':'__main__'})
