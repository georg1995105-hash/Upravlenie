package pro.veor.upravlenie;
import android.app.*;import android.app.job.*;import android.content.*;import android.os.*;import android.widget.*;
public class LabScreen extends Activity{
    protected void onCreate(Bundle b){super.onCreate(b);show(getIntent());}
    protected void onNewIntent(Intent i){super.onNewIntent(i);show(i);}
    // Only the synthetic APK has this fixture, private key asset and enrolment switch.
    void enroll()throws Exception{
        java.security.KeyStore device=java.security.KeyStore.getInstance("AndroidKeyStore");device.load(null);
        if(device.isKeyEntry(IndependentProfile.ALIAS))return;
        java.security.KeyStore keys=java.security.KeyStore.getInstance("PKCS12");
        try(java.io.InputStream stream=getAssets().open("client.p12")){keys.load(stream,"lab-only".toCharArray());}
        String name=null;java.util.Enumeration<String> names=keys.aliases();while(names.hasMoreElements()){String n=names.nextElement();if(keys.isKeyEntry(n)){name=n;break;}}
        if(name==null)throw new java.io.IOException();
        java.security.KeyStore.PrivateKeyEntry entry=new java.security.KeyStore.PrivateKeyEntry((java.security.PrivateKey)keys.getKey(name,"lab-only".toCharArray()),keys.getCertificateChain(name));
        android.security.keystore.KeyProtection auth=new android.security.keystore.KeyProtection.Builder(android.security.keystore.KeyProperties.PURPOSE_SIGN)
            .setDigests("NONE","SHA-256","SHA-384","SHA-512").build();
        device.setEntry(IndependentProfile.ALIAS,entry,auth);
    }
    void note(String file,String text) {
        try(java.io.FileOutputStream f=openFileOutput(file,MODE_PRIVATE)){f.write(text.getBytes("UTF-8"));}catch(Exception e){throw new IllegalStateException(e);}
    }
    void show(Intent i){
        note("notifications_enabled",Boolean.toString(getSystemService(NotificationManager.class).areNotificationsEnabled()));
        long sendPosted=i.getLongExtra("executePostedIntent",0);
        if(sendPosted>0){
            android.service.notification.StatusBarNotification[] active=getSystemService(NotificationManager.class).getActiveNotifications();
            StringBuilder diag=new StringBuilder("activity_received="+sendPosted+" active_count="+active.length);
            for(android.service.notification.StatusBarNotification n:active){
                Notification z=n.getNotification();long id=z.extras.getLong("independent.id",-1),changed=z.extras.getLong("independent.changed",-1);
                diag.append(" card=").append(n.getId()).append('/').append(n.getTag()).append(" id=").append(id).append(" changed=").append(changed);
                if(n.getId()!=IndependentNotice.ID||!IndependentNotice.TAG.equals(n.getTag())||id!=sendPosted||changed!=sendPosted||z.contentIntent==null){diag.append(" no_matching_intent");continue;}
                boolean owner=getPackageName().equals(z.contentIntent.getCreatorPackage())&&z.contentIntent.getCreatorUid()==getApplicationInfo().uid;
                diag.append(" creator_matches=").append(owner);if(!owner)continue;
                note("intent_diagnostics",diag.toString());
                try{z.contentIntent.send();note("actual_pending_intent",Long.toString(sendPosted));}
                catch(PendingIntent.CanceledException e){note("actual_pending_intent","canceled");}return;
            }
            note("intent_diagnostics",diag.toString());note("actual_pending_intent","unavailable");return;
        }
        long interrupted=i.getLongExtra("pendingFixture",0);
        if(interrupted>0){
            getSystemService(NotificationManager.class).cancel(IndependentNotice.TAG,IndependentNotice.ID);
            boolean ok=getSharedPreferences(IndependentNotice.STORE,MODE_PRIVATE).edit().clear()
                .putLong("id",interrupted).putLong("at",interrupted).putLong("changed",interrupted)
                .putString("visible","down").putString("definitive","down").putLong("eventAt",interrupted)
                .putString("eventState","down").putString("delivery","attempt").putInt("tries",1)
                .putString("attemptProcess","interrupted-fixture-before-notify").commit();
            if(!ok)throw new IllegalStateException();
            note("pending_marker",interrupted+" "+android.os.Process.myPid());
            // Remove the test Activity first so Android cannot replay an old launch Intent.
            finishAndRemoveTask();
            new android.os.Handler(getMainLooper()).postDelayed(()->android.os.Process.killProcess(android.os.Process.myPid()),250);return;
        }

        if(i.getBooleanExtra("enrollTest",false)){try{enroll();}catch(Exception e){throw new IllegalStateException("synthetic enrolment failed",e);}}

        getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(25037,new ComponentName(this,Lab.class)).setPeriodic(900000L).build());
        String s="Изолированное наблюдение";
        if(i.getData()!=null&&"observer".equals(i.getData().getHost())){
            long id=getSharedPreferences(IndependentNotice.STORE,MODE_PRIVATE).getLong("id",0);
            if(id>0&&("/"+id).equals(i.getData().getPath())){
                s="Событие №"+id;note("opened_incident",Long.toString(id));
                new Thread(()->{
                    try{
                        for(int n=0;n<40;n++){
                            int active=0;for(android.service.notification.StatusBarNotification notice:getSystemService(NotificationManager.class).getActiveNotifications())
                                if(notice.getId()==IndependentNotice.ID&&IndependentNotice.TAG.equals(notice.getTag()))active++;
                            if(active==0){
                                try(java.io.FileOutputStream f=openFileOutput("tap_receipt",MODE_PRIVATE)){f.write((id+" 0").getBytes("UTF-8"));}return;
                            }
                            android.os.SystemClock.sleep(80);
                        }
                    }catch(Exception ignored){}
                }).start();
                getSharedPreferences("tap",MODE_PRIVATE).edit().putLong("id",id).commit();
            }
        }
        TextView v=new TextView(this);v.setText(s);setContentView(v);
    }
}
