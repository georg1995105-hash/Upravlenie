#!/usr/bin/env python3
"""Execute the old and new exact native delivery methods with a deterministic main queue.
The Android emulator fixture separately exercises real focus loss/reopen + WebView.
"""
import os
from pathlib import Path
import subprocess as sp
import tempfile

assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
root=Path(__file__).resolve().parents[2]
base='a2090b12a8998fbcb0ed00abd75ba218b2d3097f'
path='android/src/MainActivity.java'
old=sp.check_output(['git','-C',str(root),'show',base+':'+path],text=True)
new=(root/path).read_text()
assert '                    }else answer(id,reply);' in old
assert '                    answerReceived(id,reply,ticket,boundedRead,passport,availability,knownNotSent);' in new
assert '                    }else answer(id,reply);' not in new
assert new.index('if(nativeRole||nativeCollector||topology)throw new NotSent();') < new.index('KeyPairGenerator gen=KeyPairGenerator.getInstance')
def methods(source):
    start=source.index('        private void answer(int id,String reply) {')
    end=source.index('        @JavascriptInterface public void request(int id,String value){',start)
    return source[start:end]
def topology(source):
    start=source.index('    private static boolean checkTopologyRead(JSONObject msg)')
    end=source.index('    private long guardPassportRead()',start)
    return source[start:end]

harness=r'''
package pro.veor.upravlenie;
import java.util.ArrayDeque;
final class BridgeDeliverySourceHarness {
    static final String SECRET="synthetic-delayed-body";
    static void yes(boolean condition,String name){if(!condition)throw new AssertionError(name);}
    static class NotSent extends Exception {}
    static class JSONObject {
        static final Object NULL=new Object();
        final java.util.Map<String,Object> fields=new java.util.LinkedHashMap<>();
        JSONObject put(String name,Object value){fields.put(name,value);return this;}
        Object opt(String name){return fields.get(name);}
        String optString(String name){Object v=opt(name);return v==null?"":v.toString();}
        int length(){return fields.size();}
        static String quote(String s){return "\""+s.replace("\\","\\\\").replace("\"","\\\"")+"\"";}
    }
    static class SystemClock {
        static long now=1000L;
        static long elapsedRealtime(){return now;}
    }
    static class Web {
        String last;
        int n;
        void evaluateJavascript(String data,Object ignored){last=data;n++;}
    }
    static class Repair {
        String evidence;
        boolean slow;
        void observed(String body){
            evidence=body.isEmpty()?null:body;
            if(slow&&!body.isEmpty())SystemClock.now+=2;
        }
    }
    static class Activity {
        final Web web=new Web();
        final Repair repair=new Repair();
        long requestEpoch=9,published=9;
        boolean ready=true,unlocked=true,destroyed,main;
        final ArrayDeque<Runnable> posted=new ArrayDeque<>();
        boolean isDestroyed(){return destroyed;}
        boolean bridgeAllowedOnMain(long epoch){
            yes(main,"final delivery not on main");
            return ready&&EntryVisibilityPolicy.bridgeAllowed(epoch,requestEpoch,published,unlocked);
        }
        void runOnUiThread(Runnable r){if(main)r.run();else posted.add(r);}
        void close(){requestEpoch++;published=EntryVisibilityPolicy.CLOSED_BRIDGE_EPOCH;ready=false;unlocked=false;}
        void reopen(){requestEpoch++;published=requestEpoch;ready=true;unlocked=true;}
        void drain(){main=true;while(!posted.isEmpty())posted.remove().run();main=false;}
        static String localError(String code,String text){return code+":"+text;}
        RequestQueuePolicy.Ticket ticket(boolean read){return RequestQueuePolicy.capture(1000L,50000L,9,read);}
        void only(String token,boolean raw){
            yes(web.n==1,"one delivered callback");
            yes(web.last.contains(token),"classification "+token);
            yes(web.last.contains(SECRET)==raw,"stale raw body disclosure");
        }
    }
    static final class Old extends Activity {
__OLD__
    }
    static final class Fixed extends Activity {
__NEW__
__TOPOLOGY__
    }
    public static void main(String[] args){
        // Baseline executes the exact old answer(id,reply) used by the
        // old non-passport worker, queued before the real gate generation changes.
        for(int i=0;i<2;i++){
            Old old=new Old();old.answer(i,SECRET);old.close();if(i==1)old.reopen();
            old.drain();old.only(SECRET,true);
        }
        System.out.println("BRIDGE_BASELINE_REPRODUCED closed and reopened raw response");
        for(boolean read:new boolean[]{true,false}){
            for(boolean reopen:new boolean[]{false,true}){
                Fixed f=new Fixed();
                f.answerReceived(1,SECRET,f.ticket(read),false,false,false,false);
                f.close();if(reopen)f.reopen();
                f.drain();f.only(read?"READ_FAILED":"WRITE_UNKNOWN",false);
            }
        }
        Fixed fresh=new Fixed();
        fresh.answerReceived(1,SECRET,fresh.ticket(false),false,false,false,false);
        fresh.drain();fresh.only(SECRET,true);
        Fixed notSent=new Fixed();
        notSent.answerReceived(1,"NOT_SENT:local pre-send guard",notSent.ticket(false),false,false,false,true);
        notSent.close();notSent.reopen();notSent.drain();notSent.only("NOT_SENT",false);
        Fixed closedBeforeStart=new Fixed();
        closedBeforeStart.close();
        closedBeforeStart.answerReceived(1,"NOT_SENT:local pre-send guard",closedBeforeStart.ticket(true),true,true,false,true);
        closedBeforeStart.drain();closedBeforeStart.only("NOT_SENT",false);
        Fixed expiredPassport=new Fixed();
        expiredPassport.answerReceived(1,SECRET,expiredPassport.ticket(true),true,true,true,false);
        SystemClock.now=17000L;expiredPassport.drain();expiredPassport.only("READ_FAILED",false);
        yes(expiredPassport.repair.evidence==null,"no expired evidence");
        Fixed duringEvidence=new Fixed();duringEvidence.repair.slow=true;
        SystemClock.now=16999L;
        duringEvidence.answerReceived(1,SECRET,duringEvidence.ticket(true),true,true,true,false);
        duringEvidence.drain();duringEvidence.only("READ_FAILED",false);
        yes(duringEvidence.repair.evidence==null,"expired evidence discarded");
        Fixed expiredTopology=new Fixed();
        SystemClock.now=17000L;
        expiredTopology.answerReceived(1,SECRET,expiredTopology.ticket(true),true,false,false,false);
        expiredTopology.drain();expiredTopology.only("READ_FAILED",false);
        yes(!expiredTopology.web.last.contains("паспорт"),"topology mislabeled as passport");
        try {
            yes(Fixed.checkTopologyRead(new JSONObject().put("op","networkTopology").put("method","GET").put("body",JSONObject.NULL)),"exact topology read");
            yes(!Fixed.checkTopologyRead(new JSONObject().put("op","nodes")),"other operation unchanged");
            JSONObject[] invalid={
                new JSONObject().put("op","networkTopology&query=1").put("method","GET").put("body",JSONObject.NULL),
                new JSONObject().put("op","NETWORKTOPOLOGY").put("method","GET").put("body",JSONObject.NULL),
                new JSONObject().put("op","prefixNetworkTopology").put("method","GET").put("body",JSONObject.NULL),
                new JSONObject().put("op","networkTopology").put("method","POST").put("body",JSONObject.NULL),
                new JSONObject().put("op","networkTopology").put("method","GET").put("body",new JSONObject()),
                new JSONObject().put("op","networkTopology").put("method","GET"),
                new JSONObject().put("op","networkTopology").put("body",JSONObject.NULL),
                new JSONObject().put("op","networkTopology").put("method","GET").put("body",JSONObject.NULL).put("query","x")
            };
            for(JSONObject x:invalid){
                boolean allowed=false;
                try{allowed=Fixed.checkTopologyRead(x);}catch(NotSent expected){}
                yes(!allowed,"invalid topology envelope accepted");
                // All variants are in the reserved family, so must throw, not
                // merely return false as if they were unrelated operations.
                boolean rejected=false;try{Fixed.checkTopologyRead(x);}catch(NotSent expected){rejected=true;}
                yes(rejected,"topology variant fell through generic transport");
            }
        }catch(NotSent e){throw new AssertionError("valid topology rejected",e);}
        System.out.println("TOPOLOGY_NATIVE_ENVELOPE_PASS exact bodyless GET only; delayed reply not passport");
        SystemClock.now=1000L;
        Fixed destroyed=new Fixed();
        destroyed.answerReceived(1,SECRET,destroyed.ticket(false),false,false,false,false);
        destroyed.destroyed=true;destroyed.drain();yes(destroyed.web.n==0,"destroyed WebView");
        System.out.println("BRIDGE_DELIVERY_SOURCE_PASS exact native old/new methods, closed/reopened/expired, no stale raw body or duplicate callback");
    }
}
'''.replace('__OLD__',methods(old)).replace('__NEW__',methods(new)).replace('__TOPOLOGY__',topology(new))
with tempfile.TemporaryDirectory(prefix='bridge-delivery-source-') as tmp:
    source=Path(tmp)/'BridgeDeliverySourceHarness.java'
    source.write_text(harness,encoding='utf-8')
    sp.run(['javac','-encoding','UTF-8','--release','8','-d',tmp,
            str(root/'android/src/EntryVisibilityPolicy.java'),
            str(root/'android/src/RequestQueuePolicy.java'),str(source)],check=True)
    sp.run(['java','-cp',tmp,'pro.veor.upravlenie.BridgeDeliverySourceHarness'],check=True)
