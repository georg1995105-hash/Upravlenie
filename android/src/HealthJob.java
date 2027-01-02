package pro.veor.upravlenie;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Network;
import android.net.Uri;
import android.os.*;
import android.service.notification.StatusBarNotification;
import java.io.*;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/**
 * One native, read-only operation independent of the WebView and its action queue.
 * A job can run with the screen locked. It cannot generate an owner key or sign
 * user input, and the server still authorizes each individual request.
 */
public final class HealthJob extends JobService {
    private static final int JOB=24037, NOTICE=24038;
    static final String CHANNEL="service-events-v1";
    private static final String JOURNAL="health-events-v1";
    private static final Object LOCK=new Object();
    private static final ExecutorService worker=Executors.newSingleThreadExecutor();
    private static final ScheduledExecutorService deadlines=Executors.newSingleThreadScheduledExecutor();
    private static final AtomicBoolean busy=new AtomicBoolean();
    private static final AtomicLong generation=new AtomicLong(1);
    private static java.lang.ref.WeakReference<MainActivity> owner=new java.lang.ref.WeakReference<>(null);
    private static volatile boolean revoked;
    private static volatile boolean storageError;
    private static volatile long nextRead;
    private Poll running;

    static boolean supported(){return BuildValues.ONLINE;}
    private static long now(){return System.currentTimeMillis()/1000;}
    private static SharedPreferences prefs(Context c){
        return c.getSharedPreferences(JOURNAL,Context.MODE_PRIVATE);
    }
    private static JSONObject load(Context c)throws Exception {
        if(storageError)throw new IOException();
        return new JSONObject(prefs(c).getString("journal","{}"));
    }
    private static void save(Context c,JSONObject state)throws Exception {
        if(!prefs(c).edit().putString("journal",state.toString()).commit()){
            storageError=true;
            throw new IOException();
        }
    }
    static boolean read(Context c,long epoch,long seq){
        synchronized(LOCK){
            if(!allowed(epoch))return false;
            try{
                JSONObject state=load(c);
                if(!HealthEvents.markRead(state,seq))return false;
                save(c,state);
                return true;
            }catch(Exception e){return false;}
        }
    }
    static String view(Context c,long epoch){
        if(!supported())return "!";
        try{
            JSONObject state;
            synchronized(LOCK){
                if(!allowed(epoch))return "!";
                state=load(c);
            }
            ActivityManager activity=c.getSystemService(ActivityManager.class);
            PowerManager power=c.getSystemService(PowerManager.class);
            try{
                JSONObject observed=IndependentNotice.view(c);
                if(observed.optLong("at")>0)state.put("observer",observed);
            }catch(RuntimeException ignored){} // The optional observer cannot break the ordinary event view.
            return state.put("permission",permission(c))
                .put("observerEnrollment",IndependentEnrollment.available(c))
                .put("scheduled",c.getSystemService(JobScheduler.class).getPendingJob(JOB)!=null)
                .put("restricted",Build.VERSION.SDK_INT>=28&&activity.isBackgroundRestricted())
                .put("saving",power.isPowerSaveMode()).put("idle",power.isDeviceIdleMode())
                .put("busy",busy.get()).toString();
        }catch(Exception e){return "{\"problem\":\"storage\"}";}
    }
    private static String permission(Context c){
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=33&&c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                !=PackageManager.PERMISSION_GRANTED)return "denied";
        if(!nm.areNotificationsEnabled())return "app";
        NotificationChannel ch=nm.getNotificationChannel(CHANNEL);
        if(ch!=null&&ch.getImportance()==NotificationManager.IMPORTANCE_NONE)return "channel";
        return "allowed";
    }
    private static void schedule(Context c,Poll request){
        try{
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);
            if(scheduler.getPendingJob(JOB)!=null)return;
            JobInfo.Builder job=new JobInfo.Builder(JOB,new ComponentName(c,HealthJob.class))
                    .setPeriodic(HealthEvents.WINDOW*1000L);
            if(BuildValues.ONLINE)job.setPersisted(true).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
            synchronized(LOCK){
                if(request.current())scheduler.schedule(job.build());
            }
        }catch(RuntimeException ignored){} // The UI reads the actual registration.
    }
    static boolean allowed(long epoch){
        return epoch>0&&!revoked&&epoch==generation.get();
    }
    // A grant only exists in this process and comes from a signed login.
    // The durable marker can deny a restarted job, never authorize one.
    static long login(MainActivity activity){
        synchronized(LOCK){
            try{
                SharedPreferences records=prefs(activity);
                if(records.getBoolean("revoked",false)&&!records.edit().remove("revoked").commit())return 0;
            }catch(RuntimeException unavailable){return 0;}
            owner=new java.lang.ref.WeakReference<>(activity);
            nextRead=0;
            long token=generation.incrementAndGet();
            revoked=false;
            return token;
        }
    }
    private static void unschedule(Context c){
        try{c.getSystemService(JobScheduler.class).cancel(JOB);}catch(RuntimeException ignored){}
    }
    static void revoke(Context c){
        synchronized(LOCK){
            revoked=true;
            long stale=generation.getAndIncrement();
            nextRead=0;
            MainActivity active=owner.get();
            if(active!=null)active.closeEvents(stale);
            owner.clear();
            try{
                if(!prefs(c).edit().putBoolean("revoked",true).commit())storageError=true;
            }catch(RuntimeException e){storageError=true;}
            unschedule(c);
            try{IndependentNotice.clear(c);}catch(RuntimeException ignored){}
            try{
                NotificationManager nm=c.getSystemService(NotificationManager.class);
                for(StatusBarNotification notice:nm.getActiveNotifications()){
                    String tag=notice.getTag();
                    if(notice.getId()==NOTICE&&tag!=null&&tag.startsWith("service-event-"))nm.cancel(tag,NOTICE);
                }
            }catch(RuntimeException ignored){}
        }
    }
    static void refresh(Context c,long epoch){
        if(supported()&&allowed(epoch)&&SystemClock.elapsedRealtime()>=nextRead)new Poll(c,null,null,epoch).start();
    }
    @Override public boolean onStartJob(JobParameters params){
        if(!supported()||revoked||params.getJobId()!=JOB)return false;
        Poll task=new Poll(this,this,params,generation.get());
        if(!task.start())return false;
        running=task;
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){
        Poll poll=running;
        running=null;
        if(poll!=null)poll.stop();
        return true;
    }
    private void finished(Poll poll){
        if(running==poll){running=null;jobFinished(poll.params,false);}
    }
    private static final class Unsupported extends IOException {}
    private static final class Denied extends IOException {}
    private static final class Poll implements Runnable {
        final Context app;
        final HealthJob service;
        final JobParameters params;
        final long epoch;
        volatile boolean stopped;
        volatile HttpsURLConnection connection;

        Poll(Context c,HealthJob service,JobParameters params,long epoch){
            app=c.getApplicationContext();this.service=service;this.params=params;this.epoch=epoch;
        }
        boolean start(){
            if(!busy.compareAndSet(false,true))return false;
            worker.execute(this);
            return true;
        }
        void stop(){
            stopped=true;
            HttpsURLConnection c=connection;
            if(c!=null)deadlines.execute(c::disconnect);
        }
        boolean current(){return !stopped&&allowed(epoch);}
        void independent(){
            if(!current())return;
            try {
                IndependentObservation.Peer p=IndependentProfile.approved(app);
                if(p==null)return; // A temporarily unavailable keystore is not an authoritative revocation.
                String body;
                try{body=IndependentObservation.read(p);}
                catch(IndependentObservation.AccessGone removed){
                    synchronized(LOCK){if(current())IndependentEnrollment.applyIfCurrent(p,()->IndependentNotice.clear(app));}
                    return;
                }
                synchronized(LOCK){if(current()&&!prefs(app).getBoolean("revoked",false))
                    IndependentEnrollment.applyIfCurrent(p,()->IndependentNotice.apply(app,body,now()));}
            }catch(Exception unavailable){/* A timeout or invalid sample cannot prove an outage. */}
        }
        @Override public void run(){
            try{
                if(!current()||prefs(app).getBoolean("revoked",false))return;
                String raw=fetch();
                if(!current())return;
                JSONObject feed;
                try{feed=HealthEvents.parse(raw,now());}
                catch(Exception invalid){fail("invalid");return;}
                long batch;
                JSONObject state;
                long time=now();
                synchronized(LOCK){
                    if(!current())return;
                    state=load(app);
                    batch=HealthEvents.merge(state,feed,time,"allowed".equals(permission(app)),params!=null);
                    state.remove("problem");
                    state.put("attemptAt",time);
                    // Commit the sequence and the attempt together before contacting
                    // Android. An interrupted attempt stays unconfirmed, never replayed.
                    save(app,state);
                }
                if(!current())return;
                if(params==null)schedule(app,this);
                if("down".equals(app.getSharedPreferences(IndependentNotice.STORE,Context.MODE_PRIVATE).getString("definitive","unknown")))independent();
                if(batch>0){
                    try{
                        long when=post(app,batch,this);
                        if(when>0)synchronized(LOCK){
                            if(!current())return;
                            JSONObject latest=load(app);
                            HealthEvents.confirm(latest,batch,when);
                            save(app,latest);
                        }
                    }catch(Exception ignored){} // No evidence of delivery.
                }
            }catch(HealthEvents.Lost e){fail("lost");}
            catch(Unsupported e){
                synchronized(LOCK){if(current()){fail("unsupported");unschedule(app);}}
            }
            catch(Denied e){
                synchronized(LOCK){if(current()){fail("denied");revoke(app);}}
            }
            catch(Exception e){
                fail("unavailable");
                independent();
                // Even if the first signed read loses its connection, retry
                // when the OS can provide a network to the authorized job.
                if(params==null&&current())schedule(app,this);
            }
            finally{
                synchronized(LOCK){if(current())nextRead=SystemClock.elapsedRealtime()+3000L;}
                busy.set(false);
                if(service!=null)new Handler(Looper.getMainLooper()).post(()->service.finished(this));
            }
        }
        void fail(String problem){
            synchronized(LOCK){
                if(!current())return;
                try{save(app,load(app).put("problem",problem).put("attemptAt",now()));}
                catch(Exception e){storageError=true;}
            }
        }
        private static void checkResponse(int code)throws IOException {
            if(code==401||code==403)throw new Denied();
            if(code==404||code==405||code==501)throw new Unsupported();
            if(code!=200)throw new IOException();
        }
        private String fetch()throws Exception {
            if(!BuildValues.ONLINE||!current())throw new IOException();
            KeyStore keys=KeyStore.getInstance("AndroidKeyStore");
            keys.load(null);
            if(!keys.containsAlias(MainActivity.ALIAS))throw new Denied();
            byte[] body=MainActivity.signedPacket(keys,new JSONObject().put("op","healthEvents")
                    .put("method","GET").put("body",JSONObject.NULL));
            URL url=new URL(BuildValues.ENDPOINT);
            Network network=params!=null&&Build.VERSION.SDK_INT>=28?params.getNetwork():null;
            HttpsURLConnection c=(HttpsURLConnection)(network==null?url.openConnection():network.openConnection(url));
            connection=c;
            long deadline=SystemClock.elapsedRealtime()+12000;
            ScheduledFuture<?> timer=deadlines.schedule(c::disconnect,12,TimeUnit.SECONDS);
            try{
                c.setRequestMethod("POST");c.setDoOutput(true);c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);c.setConnectTimeout(3500);c.setReadTimeout(6000);
                c.setRequestProperty("Content-Type","application/json");
                c.setFixedLengthStreamingMode(body.length);
                if(!current())throw new IOException();
                try(OutputStream stream=c.getOutputStream()){
                    if(!current())throw new IOException();
                    stream.write(body);
                }
                checkResponse(c.getResponseCode());
                try(InputStream in=c.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream()){
                    byte[] buffer=new byte[4096];
                    for(;;){
                        int n=in.read(buffer);
                        if(!current()||SystemClock.elapsedRealtime()>=deadline)throw new IOException();
                        if(n<0)break;
                        if(n>65536-data.size())throw new IOException();
                        data.write(buffer,0,n);
                    }
                    return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data.toByteArray())).toString();
                }
            }finally{connection=null;timer.cancel(false);c.disconnect();}
        }
    }

    private static long post(Context c,long batch,Poll request){
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        NotificationChannel channel=new NotificationChannel(CHANNEL,"События сервисов",NotificationManager.IMPORTANCE_DEFAULT);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        synchronized(LOCK){
            if(!request.current())return 0;
            nm.createNotificationChannel(channel);
        }
        if(!"allowed".equals(permission(c)))return 0;
        Intent intent=new Intent(c,MainActivity.class).setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(BuildValues.LINK_SCHEME+"://events/"+batch))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open=PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notice=new Notification.Builder(c,CHANNEL)
                .setSmallIcon(c.getResources().getIdentifier("service_event","drawable",c.getPackageName()))
                .setContentTitle("События сервисов").setContentText("Откройте сводку для просмотра изменений.")
                .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open)
                .setCategory(Notification.CATEGORY_STATUS).setAutoCancel(true).build();
        String tag="service-event-"+batch;
        synchronized(LOCK){
            if(!request.current())return 0;
            nm.notify(tag,NOTICE,notice);
        }
        for(int i=0;i<15;++i){
            for(StatusBarNotification active:nm.getActiveNotifications()){
                if(active.getId()==NOTICE&&tag.equals(active.getTag()))return active.getPostTime()/1000;
            }
            SystemClock.sleep(100);
        }
        return 0;
    }
}
