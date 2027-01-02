package pro.veor.upravlenie;
import java.net.URI;
import java.security.KeyStore;
import java.io.*;
import java.util.concurrent.*;
import javax.net.ssl.*;
import android.app.*;
import android.content.*;
import android.os.*;
import android.widget.TextView;

// Isolated fixture manifest and disposable keystores are generated only on a public hosted runner.
public final class Lab extends android.app.job.JobService {
    private static final ExecutorService work=Executors.newSingleThreadExecutor();
    public boolean onStopJob(android.app.job.JobParameters p){return false;}
    public boolean onStartJob(android.app.job.JobParameters job){
        work.execute(()->{
            try{
                try (java.net.Socket primary=new java.net.Socket()) {
                    try {primary.connect(new java.net.InetSocketAddress("127.0.0.1",18444),300);}
                    catch(java.io.IOException expected){/* The dedicated primary/control fixture is absent. */}
                    if(primary.isConnected())throw new AssertionError("primary unexpectedly reachable");
                }
                IndependentObservation.Peer p=IndependentProfile.approved(this);
                if(p==null){record("NO_PROFILE "+getSystemService(NotificationManager.class).getActiveNotifications().length);return;}
                String body=IndependentObservation.read(p);
                IndependentNotice.apply(this,body,System.currentTimeMillis()/1000);
                String state=getSharedPreferences(IndependentNotice.STORE,MODE_PRIVATE).getString("visible","unknown");
                String delivery="";
                for(int check=0;check<18;check++){
                    delivery=IndependentNotice.view(this).optString("delivery","none");
                    if(!"attempt".equals(delivery))break;android.os.SystemClock.sleep(80);
                }
                long post=0; int notices=0; boolean privateVersion=false;
                for(android.service.notification.StatusBarNotification n:getSystemService(NotificationManager.class).getActiveNotifications()){
                    if(n.getId()==IndependentNotice.ID && IndependentNotice.TAG.equals(n.getTag())){
                        notices++;post=n.getPostTime();Notification z=n.getNotification();
                        privateVersion=z.visibility==Notification.VISIBILITY_PRIVATE && z.publicVersion!=null &&
                            "Откройте приложение".contentEquals(z.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT,""));
                    }
                }
                record(state+" "+delivery+" "+notices+" "+post+" "+privateVersion+" "+IndependentNotice.view(this).getLong("id")+" "+getSharedPreferences(IndependentNotice.STORE,MODE_PRIVATE).getInt("tries",0)+" "+android.os.Process.myPid());
            } catch(Exception e){try{StringBuilder why=new StringBuilder();for(Throwable a=e;a!=null&&why.length()<420;a=a.getCause())why.append(a.getClass().getSimpleName()).append(":").append(a.getMessage()).append(" | ");record("UNAVAILABLE "+why);}catch(Exception ignored){}}
            finally{new android.os.Handler(getMainLooper()).post(()->jobFinished(job,false));}
        });
        return true;
    }
    void record(String value)throws Exception {
        java.io.File tmp=new java.io.File(getFilesDir(),"result.tmp"),dst=new java.io.File(getFilesDir(),"result");try(FileOutputStream s=new FileOutputStream(tmp)){s.write(value.getBytes("UTF-8"));}if(!tmp.renameTo(dst))throw new IOException();
    }
}
