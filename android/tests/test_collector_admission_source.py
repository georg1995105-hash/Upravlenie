#!/usr/bin/env python3
"""Replay exact old/new local admission methods with two concurrent callers.
Synthetic preferences only; never contact a server or sign an operation.
"""
import os
from pathlib import Path
import subprocess as sp
import tempfile

assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
root=Path(__file__).resolve().parents[2]
base='c39d0c544188cb56a95e37c535e9429cde40dfe5'
path='android/src/MainActivity.java'
old=sp.check_output(['git','-C',str(root),'show',base+':'+path],text=True)
new=(root/path).read_text()
def extract(s,start,end,offset=0):
    first=s.index(start,offset)
    return s[first:s.index(end,first+len(start))]
def collector(s):
    return s[s.index('    private final class CollectorFlow {'):s.index('    private final ThreadLocal<CollectorPilot.Call> collectorDispatch')]
def methods(s):
    c=collector(s)
    return extract(c,'        private boolean blocksOtherMutations(){','        private boolean mutationsClear(){')+extract(c,'        private void resumedOwner(){','        private void refresh(){')
def registry(s):
    return extract(s,'        @JavascriptInterface public synchronized boolean saveControlRegistryPending','        @JavascriptInterface public synchronized boolean clearControlRegistryPending')
admit=extract(collector(new),'        private CollectorPilot.Call admit(','        private void resumedOwner(){')
# Verify the other exact local new-claim boundaries use the same lock.
for name,begin,end in [('role status','RoleApproval.Link link=new RoleApproval.Link(card);','query(link);'),
                       ('archive','        @JavascriptInterface public String armArchive(','        @JavascriptInterface public boolean matchesArchive(')]:
    assert 'synchronized(OperationHistory.class)' in extract(new,begin,end),name
for klass in ('RepairFlow','RoleFlow'):
    pos=new.index('private final class '+klass)
    assert 'synchronized(OperationHistory.class)' in extract(new,'        private void resumedOwner(){','        private void refresh(){',pos)

harness=r'''
package pro.veor.upravlenie;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
final class CollectorAdmissionHarness {
    static void yes(boolean v,String msg){if(!v)throw new AssertionError(msg);}
    static void await(CountDownLatch latch)throws Exception{yes(latch.await(3,TimeUnit.SECONDS),"barrier timeout");}
    @interface JavascriptInterface {}
    static class JSONException extends Exception {}
    static class JSONObject {
        final Map<String,Object> value=new LinkedHashMap<>();
        JSONObject(){value.put("schema",2);value.put("outcome","UNKNOWN");}
        Iterator<String> keys(){return value.keySet().iterator();}
        Object get(String k){return value.get(k);}
        String getString(String k)throws JSONException{if(!(get(k) instanceof String))throw new JSONException();return (String)get(k);}
        int getInt(String k)throws JSONException{if(!(get(k) instanceof Integer))throw new JSONException();return (Integer)get(k);}
        public String toString(){return "registry";}
    }
    static class OperationHistory {}
    static class SystemClock{static long elapsedRealtime(){return 2L;}}
    static class State {
        final CountDownLatch beforeSave=new CountDownLatch(1),releaseSave=new CountDownLatch(1);
        volatile boolean pause=true;
        volatile int submissions=0;
        final Prefs prefs=new Prefs(this);
    }
    static class Prefs {
        final State state;volatile String registry="";volatile CollectorPilot.Link link;
        Prefs(State state){this.state=state;}
        boolean contains(String key){return CollectorPilot.PENDING.equals(key)&&link!=null;}
        String getString(String key,String def){return registry.isEmpty()?def:registry;}
        Editor edit(){return new Editor();}
        class Editor{
            String value;
            Editor putString(String key,String v){value=v;return this;}
            boolean commit(){registry=value;return true;}
        }
    }
    static class CollectorPilot {
        static final String PENDING="collector";
        static class Card {
            final String id="fixture";final String state="APPROVED";final boolean isOffer;
            Card(boolean b){isOffer=b;} Card(String raw){isOffer=false;}
            boolean offered(){return isOffer;} boolean fresh(){return isOffer;}
        }
        static class Link {
            final Card card;Link(Card c){card=c;}
            static Link load(Prefs p){return p.link;}
            static boolean closed(Prefs p,String id){return false;}
            boolean matches(Card c){return true;}
            boolean saveNew(Prefs p)throws Exception{
                if(p.state.pause){p.state.beforeSave.countDown();await(p.state.releaseSave);}
                synchronized(OperationHistory.class){
                    if(p.link!=null)return false;p.link=this;return true;
                }
            }
        }
        static class Call{
            final Link link;Call(Link l){link=l;}
            static Call approve(Card c,Link l){return new Call(l);}
            static Call status(Link l){return new Call(l);}
        }
    }
    interface RepairResponse {void accept(String data);}
    static class CollectorBase {
        final State st; CollectorBase(State s){st=s;}
        volatile CollectorPilot.Card approved,showing,challengeCard;
        volatile boolean admitting,busy;
        String pending="",notice="";
        long approvalTime=1,publishedBridgeEpoch=9;
        Prefs prefs(){return st.prefs;}
        boolean onTarget(){return true;}
        boolean hasCredential(){return true;}
        boolean bridgeAllowedOnMain(long epoch){return true;}
        boolean mutationsClear(){return st.prefs.registry.isEmpty();}
        void changed(){}
        void finished(String text){busy=false;notice=text;}
        void post(CollectorPilot.Call call,RepairResponse cb){st.submissions++;}
        void query(CollectorPilot.Link link){}
    }
    static class OldCollector extends CollectorBase{
        OldCollector(State s){super(s);}
__OLD_COLLECTOR__
        boolean blocked(){return blocksOtherMutations();}
    }
    static class NewCollector extends CollectorBase{
        NewCollector(State s){super(s);}
__NEW_COLLECTOR__
        boolean blocked(){return blocksOtherMutations();}
    }
    static class Gate {
        final BooleanSupplier check;Gate(BooleanSupplier f){check=f;}
        boolean blocksOtherMutations(){return check.getAsBoolean();}
    }
    static class RegistryBase {
        final State st;final Gate roles=new Gate(()->false),collector;
        volatile boolean unlocked=true;
        RegistryBase(State s,BooleanSupplier gate){st=s;collector=new Gate(gate);}
        Prefs prefs(){return st.prefs;}
        JSONObject checkedControlPending(String raw)throws JSONException{return raw.isEmpty()?null:new JSONObject();}
    }
    static class OldRegistry extends RegistryBase {
        OldRegistry(State s,BooleanSupplier gate){super(s,gate);}
__OLD_REGISTRY__
    }
    static class NewRegistry extends RegistryBase {
        NewRegistry(State s,BooleanSupplier gate){super(s,gate);}
__NEW_REGISTRY__
    }
    static void baseline()throws Exception{
        State s=new State();OldCollector c=new OldCollector(s);OldRegistry r=new OldRegistry(s,c::blocked);
        c.approved=new CollectorPilot.Card(true);
        Thread t=new Thread(c::resumedOwner);t.start();await(s.beforeSave);
        try{yes(r.saveControlRegistryPending("registry"),"old registry claim should expose race");}
        finally{s.releaseSave.countDown();t.join(3000);}
        yes(!t.isAlive()&&s.prefs.link!=null&&!s.prefs.registry.isEmpty()&&s.submissions==1,"old double admission reproduced");
        System.out.println("COLLECTOR_ADMISSION_BASELINE_TWO_LINKS");
    }
    static void fixed(boolean consent)throws Exception{
        State s=new State();NewCollector c=new NewCollector(s);NewRegistry r=new NewRegistry(s,c::blocked);
        if(consent)c.approved=new CollectorPilot.Card(true);
        Thread t=new Thread(()->{
            if(consent)c.resumedOwner();else try{c.admit(new CollectorPilot.Card(false),false);}
            catch(Exception e){throw new AssertionError(e);}
        });t.start();await(s.beforeSave);
        FutureTask<Boolean> claimant=new FutureTask<>(()->r.saveControlRegistryPending("registry"));
        Thread binder=new Thread(claimant);binder.start();
        try{
            long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);
            while(binder.getState()!=Thread.State.BLOCKED&&!claimant.isDone()&&System.nanoTime()<end)Thread.sleep(5);
            yes(binder.getState()==Thread.State.BLOCKED&&!claimant.isDone(),"registry must wait for actual shared lock");
        }finally{s.releaseSave.countDown();t.join(3000);}
        yes(!claimant.get(3,TimeUnit.SECONDS)&&!t.isAlive(),"registry loses occupied admission");
        yes(s.prefs.link!=null&&s.prefs.registry.isEmpty()&&s.submissions==(consent?1:0),"one retained link only");
    }
    static void registryFirst()throws Exception{
        State s=new State();s.pause=false;NewCollector c=new NewCollector(s);NewRegistry r=new NewRegistry(s,c::blocked);
        yes(r.saveControlRegistryPending("registry"),"registry first");
        c.approved=new CollectorPilot.Card(true);c.resumedOwner();
        yes(s.prefs.link==null&&!s.prefs.registry.isEmpty()&&s.submissions==0,"collector must not retain second link");
    }
    public static void main(String[] args)throws Exception{
        baseline();fixed(true);fixed(false);registryFirst();
        System.out.println("COLLECTOR_ADMISSION_SOURCE_PASS actual consent/status-only and registry boundaries, one retained link, no overlapping submission");
    }
}
'''.replace('__OLD_COLLECTOR__',methods(old)).replace('__NEW_COLLECTOR__',admit+methods(new)).replace('__OLD_REGISTRY__',registry(old)).replace('__NEW_REGISTRY__',registry(new))
with tempfile.TemporaryDirectory(prefix='collector-admission-source-') as tmp:
    source=Path(tmp)/'CollectorAdmissionHarness.java'
    source.write_text(harness,encoding='utf-8')
    sp.run(['javac','-encoding','UTF-8','--release','8','-d',tmp,
            str(root/'android/src/EntryVisibilityPolicy.java'),str(source)],check=True)
    sp.run(['java','-cp',tmp,'pro.veor.upravlenie.CollectorAdmissionHarness'],check=True,timeout=20)
