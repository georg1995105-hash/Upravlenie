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
                KeyStore roots=KeyStore.getInstance("BKS");
                roots.load(null,null);
                try(InputStream f=getAssets().open("ca.pem")) {
                    roots.setCertificateEntry("lab",java.security.cert.CertificateFactory.getInstance("X.509").generateCertificate(f));
                }
                TrustManagerFactory t=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());t.init(roots);
                KeyStore k=KeyStore.getInstance("PKCS12");
                try(InputStream f=getAssets().open("client.p12")) { k.load(f,"lab-only".toCharArray()); }
                KeyManagerFactory m=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());m.init(k,"lab-only".toCharArray());
                SSLContext ssl=SSLContext.getInstance("TLS");ssl.init(m.getKeyManagers(),t.getTrustManagers(),null);
                IndependentObservation.Peer p=new IndependentObservation.Peer(URI.create("https://localhost:18443"),ssl.getSocketFactory());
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
                record(state+" "+delivery+" "+notices+" "+post+" "+privateVersion+" "+IndependentNotice.view(this).getLong("id"));
            } catch(Exception e){try{record("UNAVAILABLE "+e.getClass().getName()+" cause="+(e.getCause()==null?"none":e.getCause().getClass().getSimpleName()));}catch(Exception ignored){}}
            finally{new android.os.Handler(getMainLooper()).post(()->jobFinished(job,false));}
        });
        return true;
    }
    void record(String value)throws Exception {
        java.io.File tmp=new java.io.File(getFilesDir(),"result.tmp"),dst=new java.io.File(getFilesDir(),"result");try(FileOutputStream s=new FileOutputStream(tmp)){s.write(value.getBytes("UTF-8"));}if(!tmp.renameTo(dst))throw new IOException();
    }
}
