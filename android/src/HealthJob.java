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
    private static final AtomicLong generation=new AtomicLong();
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
    static boolean read(Context c,long seq){
        synchronized(LOCK){
            try{
                JSONObject state=load(c);
                if(!HealthEvents.markRead(state,seq))return false;
                save(c,state);
                return true;
            }catch(Exception e){return false;}
        }
    }
    static String view(Context c){
        if(!supported())return "{}";
        try{
            JSONObject state;
            synchronized(LOCK){state=load(c);}
            ActivityManager activity=c.getSystemService(ActivityManager.class);
            PowerManager power=c.getSystemService(PowerManager.class);
            return state.put("permission",permission(c))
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
    private static void schedule(Context c){
        try{
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);
            if(scheduler.getPendingJob(JOB)!=null)return;
            JobInfo.Builder job=new JobInfo.Builder(JOB,new ComponentName(c,HealthJob.class))
                    .setPeriodic(HealthEvents.WINDOW*1000L);
            if(BuildValues.ONLINE)job.setPersisted(true).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
            scheduler.schedule(job.build());
        }catch(RuntimeException ignored){} // The UI reads the actual registration.
    }
    static void revoke(Context c){
        generation.incrementAndGet();
        nextRead=0;
        try{c.getSystemService(JobScheduler.class).cancel(JOB);}catch(RuntimeException ignored){}
    }
    static void refresh(Context c){
        if(supported()&&SystemClock.elapsedRealtime()>=nextRead)new Poll(c,null,null).start();
    }
    @Override public boolean onStartJob(JobParameters params){
        if(!supported()||params.getJobId()!=JOB)return false;
        Poll task=new Poll(this,this,params);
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
        final long epoch=generation.get();
        volatile boolean stopped;
        volatile HttpsURLConnection connection;

        Poll(Context c,HealthJob service,JobParameters params){
            app=c.getApplicationContext();this.service=service;this.params=params;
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
        boolean current(){return !stopped&&epoch==generation.get();}
        @Override public void run(){
            try{
                if(!current())return;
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
                if(params==null)schedule(app);
                if(batch>0){
                    try{
                        long when=post(app,batch);
                        if(when>0)synchronized(LOCK){
                            JSONObject latest=load(app);
                            HealthEvents.confirm(latest,batch,when);
                            save(app,latest);
                        }
                    }catch(Exception ignored){} // No evidence of delivery.
                }
            }catch(HealthEvents.Lost e){fail("lost");}
            catch(Unsupported e){fail("unsupported");if(current())revoke(app);}
            catch(Denied e){fail("denied");if(current())revoke(app);}
            catch(Exception e){
                fail("unavailable");
                // Even if the first signed read loses its connection, retry
                // when the OS can provide a network to the authorized job.
                if(params==null&&current())schedule(app);
            }
            finally{
                if(current())nextRead=SystemClock.elapsedRealtime()+3000L;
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
                int code=c.getResponseCode();
                if(code==401||code==403)throw new Denied();
                if(code==404||code==405||code==501)throw new Unsupported();
                if(code!=200)throw new IOException();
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

    private static long post(Context c,long batch){
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        NotificationChannel channel=new NotificationChannel(CHANNEL,"События сервисов",NotificationManager.IMPORTANCE_DEFAULT);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(channel);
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
        nm.notify(tag,NOTICE,notice);
        for(int i=0;i<15;++i){
            for(StatusBarNotification active:nm.getActiveNotifications()){
                if(active.getId()==NOTICE&&tag.equals(active.getTag()))return active.getPostTime()/1000;
            }
            SystemClock.sleep(100);
        }
        return 0;
    }
}
