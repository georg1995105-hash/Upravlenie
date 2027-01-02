#!/usr/bin/env python3
"""Exercise exact old/new native collector HTTP read-loop/watch slices.
All connections and transfers are synthetic in this process; no network or keys.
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
def network(s):
    return extract(s,'        c.setRequestMethod("POST");c.setDoOutput(true);c.setInstanceFollowRedirects(false);',
                   '    static byte[] signedPacket(',s.index('private Object execute(String request)'))
def guard(s):
    return extract(s,'    private long guardPassportRead()','    private static String localError(')
def close(s):
    return extract(s,'    private void closeBridgeGate(){','    private void openBridgeGate(){')
c=new[new.index('    private final class CollectorFlow {'):new.index('    private final ThreadLocal<CollectorPilot.Call> collectorDispatch')]
assert 'boolean read=!CollectorPilot.EXECUTE.equals(call.op);' in c
assert '(read?summaryReader:queue).execute' in c
assert 'read&&ticket.passportRemaining(SystemClock.elapsedRealtime(),requestEpoch,visible)<=0' in c
assert 'read?RequestQueuePolicy.PASSPORT_MS:RequestQueuePolicy.DEFAULT_MS' in c
harness=r'''
package pro.veor.upravlenie;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
final class CollectorBoundedReadHarness {
    static void yes(boolean v,String msg){if(!v)throw new AssertionError(msg);}
    static class SystemClock{static final long ORIGIN=System.nanoTime();static long elapsedRealtime(){return 1000L+TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-ORIGIN);}}
    static class CollectorPilot{
        static final String OFFER="collectorPilotOffer",STATUS="collectorPilotStatus",EXECUTE="collectorPilotExecute";
    }
    static class ServiceRepair{
        static final String EXECUTE="serviceRepairExecute";
        static boolean reserved(String s){return false;}
    }
    static class NotSent extends IOException {}
    static class JSONObject {
        final String op;JSONObject(String op){this.op=op;}
        String optString(String k){return op;}
    }
    static class JSONTokener {
        final String text;JSONTokener(String t){text=t;}
        Object nextValue(){return text.equals("{}")||text.equals("{}x")?new JSONObject("parsed"):text;}
        char nextClean(){return text.equals("{}x")?'x':0;}
    }
    static class Dummy {
        void clearEvidence(){}void clearShowing(){}void clearPresentation(){}
    }
    // A read either supplies the next small chunk after delay or remains blocked
    // until the very same connection's disconnect releases it.
    static class HttpsURLConnection {
        final CountDownLatch entered=new CountDownLatch(1);
        final Object lock=new Object();
        final long delay;final byte[] response;int chunks,index;volatile boolean disconnected;
        HttpsURLConnection(long delay,int chunks){this.delay=delay;this.chunks=chunks;this.response=null;}
        HttpsURLConnection(byte[] response){this.delay=0;this.chunks=response.length;this.response=response;}
        void setRequestMethod(String s){}void setDoOutput(boolean b){}void setInstanceFollowRedirects(boolean b){}
        void setConnectTimeout(int n){}void setReadTimeout(int n){}void setRequestProperty(String k,String v){}
        void setFixedLengthStreamingMode(int n){}
        OutputStream getOutputStream(){return new ByteArrayOutputStream();}
        int getResponseCode(){return 200;}
        InputStream getErrorStream(){return getInputStream();}
        InputStream getInputStream(){
            return new InputStream(){
                public int read()throws IOException{byte[] b=new byte[1];return read(b)<0?-1:b[0];}
                public int read(byte[] b)throws IOException{
                    entered.countDown();
                    long until=SystemClock.elapsedRealtime()+delay;
                    synchronized(lock){
                        while(!disconnected&&SystemClock.elapsedRealtime()<until){
                            try{lock.wait(Math.max(1L,until-SystemClock.elapsedRealtime()));}
                            catch(InterruptedException e){Thread.currentThread().interrupt();throw new IOException();}
                        }
                        if(disconnected)throw new IOException("synthetic disconnect");
                        if(chunks--<=0)return -1;b[0]=response==null?(byte)'x':response[index++];return 1;
                    }
                }
            };
        }
        void disconnect(){synchronized(lock){disconnected=true;lock.notifyAll();}}
    }
    static abstract class Activity{
        final ThreadPoolExecutor summaryReader=new ThreadPoolExecutor(0,1,15L,TimeUnit.SECONDS,
            new SynchronousQueue<Runnable>(),new ThreadPoolExecutor.AbortPolicy());
        final ScheduledThreadPoolExecutor passportWatch=new ScheduledThreadPoolExecutor(1);
        volatile HttpsURLConnection passportConnection;
        volatile long requestEpoch=9,publishedBridgeEpoch=9;
        volatile boolean unlocked=true;
        final ThreadLocal<RequestQueuePolicy.Ticket> executionTicket=new ThreadLocal<>();
        final ThreadLocal<Object> repairDispatch=new ThreadLocal<>();
        final Dummy repair=new Dummy(),roles=new Dummy(),collector=new Dummy();
        boolean bridgeAllowed(long epoch){return EntryVisibilityPolicy.bridgeAllowed(epoch,requestEpoch,publishedBridgeEpoch,unlocked);}
        void guardBeforeSend()throws NotSent{
            RequestQueuePolicy.Ticket t=executionTicket.get();
            if(t==null||!t.canStart(SystemClock.elapsedRealtime(),requestEpoch,bridgeAllowed(t.epoch)))throw new NotSent();
        }
        void checkArchive(JSONObject msg)throws NotSent{}
        abstract Object wire(HttpsURLConnection c,JSONObject msg,boolean nativeCollector,boolean nativeRole,
                             boolean nativeObserver,byte[] body)throws Exception;
        abstract void closeFixtureGate();
        Future<String> run(String op,HttpsURLConnection c,long ttl,boolean read){
            return summaryReader.submit(()->{
                executionTicket.set(RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),ttl,publishedBridgeEpoch,read));
                try{return String.valueOf(wire(c,new JSONObject(op),op.startsWith("collectorPilot"),false,false,new byte[]{1,2,3}));}
                catch(IOException e){return "FAILED";}
                finally{executionTicket.remove();}
            });
        }
        void waitEntered(HttpsURLConnection c)throws Exception{yes(c.entered.await(2,TimeUnit.SECONDS),"read did not start");}
        void slotBusy(){
            try{summaryReader.submit(()->true);throw new AssertionError("baseline reader unexpectedly free");}
            catch(RejectedExecutionException expected){}
        }
        void slotFree()throws Exception{
            long until=SystemClock.elapsedRealtime()+1200;
            while(SystemClock.elapsedRealtime()<until){
                try{yes(summaryReader.submit(()->true).get(1,TimeUnit.SECONDS),"optional slot usable");return;}
                catch(RejectedExecutionException e){Thread.sleep(10);}
            }
            throw new AssertionError("optional summary reader still occupied");
        }
        void dispose(){summaryReader.shutdownNow();passportWatch.shutdownNow();}
    }
    static class Old extends Activity {
__OLD_CLOSE__
__OLD_GUARD__
        void closeFixtureGate(){closeBridgeGate();}
        Object wire(HttpsURLConnection c,JSONObject msg,boolean nativeCollector,boolean nativeRole,boolean nativeObserver,byte[] body)throws Exception{
            boolean topology="networkTopology".equals(msg.optString("op"));
__OLD_NET__
    }
    static class Fixed extends Activity {
__NEW_CLOSE__
__NEW_GUARD__
        void closeFixtureGate(){closeBridgeGate();}
        Object wire(HttpsURLConnection c,JSONObject msg,boolean nativeCollector,boolean nativeRole,boolean nativeObserver,byte[] body)throws Exception{
            boolean topology="networkTopology".equals(msg.optString("op"));
__NEW_NET__
    }
    // Keep a real one-second queue-start allowance while exercising the absolute response deadline.
    static void baselineDeadline()throws Exception{
        Old a=new Old();HttpsURLConnection c=new HttpsURLConnection(80,50);
        try{
            Future<String> f=a.run(CollectorPilot.OFFER,c,3000,true);a.waitEntered(c);
            Thread.sleep(3200);yes(!f.isDone()&&!c.disconnected,"old slow drip crossed absolute deadline");a.slotBusy();
            f.get(5,TimeUnit.SECONDS);a.slotFree();
        }finally{a.dispose();}
    }
    static void baselineOwnerLoss()throws Exception{
        Old a=new Old();HttpsURLConnection c=new HttpsURLConnection(3000,1);
        try{
            Future<String> f=a.run(CollectorPilot.STATUS,c,16000,true);a.waitEntered(c);
            a.closeFixtureGate();Thread.sleep(200);
            yes(!f.isDone()&&!c.disconnected,"old owner loss left collector socket blocked");a.slotBusy();
            yes("FAILED".equals(f.get(8,TimeUnit.SECONDS)),"old stale response finally refused");a.slotFree();
        }finally{a.dispose();}
    }
    static void fixedDeadline(long delay,int chunks)throws Exception{
        Fixed a=new Fixed();HttpsURLConnection c=new HttpsURLConnection(delay,chunks);
        try{
            Future<String> f=a.run(CollectorPilot.OFFER,c,3000,true);a.waitEntered(c);
            yes("FAILED".equals(f.get(5000,TimeUnit.MILLISECONDS))&&c.disconnected,"absolute read deadline released blocked connection");
            a.slotFree();
        }finally{a.dispose();}
    }
    static void fixedOwnerLoss()throws Exception{
        Fixed a=new Fixed();HttpsURLConnection c=new HttpsURLConnection(3000,1);
        try{
            Future<String> f=a.run(CollectorPilot.STATUS,c,16000,true);a.waitEntered(c);
            yes(a.passportConnection==c,"collector status is actual watched connection");
            a.closeFixtureGate();
            yes("FAILED".equals(f.get(2500,TimeUnit.MILLISECONDS))&&c.disconnected,"owner loss disconnected collector status");
            a.slotFree();
        }finally{a.dispose();}
    }
    static void executeNotRead()throws Exception{
        Fixed a=new Fixed();HttpsURLConnection c=new HttpsURLConnection(350,1);
        try{
            Future<String> f=a.run(CollectorPilot.EXECUTE,c,50000,false);a.waitEntered(c);
            yes(a.passportConnection==null,"consent submission wrongly classified optional read");
            a.closeFixtureGate();
            yes(!c.disconnected,"read watcher must not classify an already dispatched write");
            yes("FAILED".equals(f.get(3,TimeUnit.SECONDS)),"stale write outcome not treated as fresh");
        }finally{a.dispose();}
    }
    static void topologyRead()throws Exception{
        Fixed a=new Fixed();HttpsURLConnection c=new HttpsURLConnection(4500,1);
        try{
            Future<String> f=a.run("networkTopology",c,3000,true);a.waitEntered(c);
            yes("FAILED".equals(f.get(5000,TimeUnit.MILLISECONDS))&&c.disconnected,"topology absolute budget");
            a.slotFree();
            // The exact production normal-JSON boundary rejects malformed
            // UTF-8 before parsing, and non-object/trailing response results.
            for(byte[] malformed:new byte[][]{"[]".getBytes(StandardCharsets.UTF_8),
                    "{}x".getBytes(StandardCharsets.UTF_8),new byte[]{(byte)0xc3,0x28}}){
                yes("FAILED".equals(a.run("networkTopology",new HttpsURLConnection(malformed),3000,true)
                        .get(2,TimeUnit.SECONDS)),"malformed topology response accepted");
                a.slotFree();
            }
            yes(!"FAILED".equals(a.run("networkTopology",new HttpsURLConnection("{}".getBytes(StandardCharsets.UTF_8)),3000,true)
                    .get(2,TimeUnit.SECONDS)),"normal parsed topology object");
            a.slotFree();
        }finally{a.dispose();}
    }
    public static void main(String[] args)throws Exception{
        baselineDeadline();baselineOwnerLoss();
        System.out.println("COLLECTOR_BOUNDED_READ_BASELINE_OCCUPIED slow drip and owner loss");
        fixedDeadline(80,50);fixedDeadline(4500,1);fixedOwnerLoss();executeNotRead();
        System.out.println("COLLECTOR_BOUNDED_READ_SOURCE_PASS exact watch/read/owner-loss methods, optional slot freed, Execute remains write");
        topologyRead();
        System.out.println("TOPOLOGY_NATIVE_BOUNDED_PARSE_PASS delayed read releases slot; malformed UTF-8/non-object/trailing rejected");
    }
}
'''.replace('__OLD_CLOSE__',close(old)).replace('__OLD_GUARD__',guard(old)).replace('__OLD_NET__',network(old)).replace('__NEW_CLOSE__',close(new)).replace('__NEW_GUARD__',guard(new)).replace('__NEW_NET__',network(new))
with tempfile.TemporaryDirectory(prefix='collector-bounded-read-source-') as tmp:
    source=Path(tmp)/'CollectorBoundedReadHarness.java'
    source.write_text(harness,encoding='utf-8')
    sp.run(['javac','-encoding','UTF-8','--release','8','-d',tmp,
            str(root/'android/src/EntryVisibilityPolicy.java'),
            str(root/'android/src/RequestQueuePolicy.java'),str(source)],check=True)
    sp.run(['java','-cp',tmp,'pro.veor.upravlenie.CollectorBoundedReadHarness'],check=True,timeout=30)
