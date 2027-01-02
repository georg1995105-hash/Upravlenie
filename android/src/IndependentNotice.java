package pro.veor.upravlenie;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.Build;

/** Caller performs transport outside the grant lock, then checks the grant inside the lock
 * before applying a result. Independent samples never join CONTROL's numbered event feed. */
final class IndependentNotice {
    static final String STORE="isolated-observer-v1", TAG="independent-observer", CHANNEL="service-events-v1";
    static final int ID=24039;
    private static final String PROCESS=java.util.UUID.randomUUID().toString();
    private IndependentNotice(){}
    static synchronized org.json.JSONObject view(Context c)throws Exception {
        SharedPreferences p=c.getSharedPreferences(STORE,Context.MODE_PRIVATE);
        reconcile(c,p);
        return new org.json.JSONObject().put("at",p.getLong("at",0)).put("id",p.getLong("id",0))
            .put("changed",p.getLong("changed",0)).put("visible",p.getString("visible","unknown"))
            .put("postedAt",p.getLong("postedAt",0)).put("delivery",p.getString("delivery","none"));
    }
    private static void reconcile(Context c,SharedPreferences p) {
        if(!"attempt".equals(p.getString("delivery","none")))return;
        long id=p.getLong("id",0),changed=p.getLong("eventAt",0);
        if(id<=0||changed<=0)return;
        for(android.service.notification.StatusBarNotification n:c.getSystemService(NotificationManager.class).getActiveNotifications()){
            android.os.Bundle extra=n.getNotification().extras;
            if(n.getId()==ID&&TAG.equals(n.getTag())&&extra.getLong("independent.id",-1)==id&&extra.getLong("independent.changed",-1)==changed){
                p.edit().putString("delivery","posted").putLong("postedAt",n.getPostTime()/1000).commit();return;
            }
        }
    }
    static synchronized void clear(Context c) {
        c.getSharedPreferences(STORE,Context.MODE_PRIVATE).edit().clear().commit();
        c.getSystemService(NotificationManager.class).cancel(TAG,ID);
    }
    static synchronized void apply(Context c,String body,long now)throws Exception{
        SharedPreferences p=c.getSharedPreferences(STORE,Context.MODE_PRIVATE);
        IndependentObservation.Result r=IndependentObservation.accept(body,now,p.getLong("at",0),p.getString("definitive","unknown"),p.getLong("id",0),p.getLong("changed",0));
        SharedPreferences.Editor edit=p.edit().putLong("at",r.at).putString("visible",r.visible).putString("definitive",r.definitive).putLong("id",r.id).putLong("changed",r.changed);
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        NotificationChannel channel=new NotificationChannel(CHANNEL,"События сервисов",NotificationManager.IMPORTANCE_DEFAULT);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(channel);
        boolean allowed=(Build.VERSION.SDK_INT<33 || c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED)
                && nm.areNotificationsEnabled() && nm.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
        reconcile(c,p);
        boolean resume=r.event==IndependentObservation.NONE && "attempt".equals(p.getString("delivery","none"))
            && !PROCESS.equals(p.getString("attemptProcess",PROCESS)) && p.getInt("tries",0)==1 && allowed
            && r.id==p.getLong("id",0) && r.changed==p.getLong("eventAt",0)
            && r.visible.equals(p.getString("eventState","")) && now-r.changed>=0 && now-r.changed<=900;
        if(r.event!=IndependentObservation.NONE || resume){
            edit.putString("delivery",allowed?"attempt":"blocked").putLong("eventAt",r.changed).putString("eventState",r.visible)
                .putString("attemptProcess",PROCESS).putInt("tries",resume?2:1).remove("postedAt");
        }else if(r.changed!=p.getLong("changed",0)||r.id!=p.getLong("id",0)){
            edit.putString("delivery","history").remove("postedAt").remove("eventAt").remove("attemptProcess");
        }
        if(!edit.commit())throw new java.io.IOException("observer journal unavailable");
        if(!allowed||(r.event==IndependentObservation.NONE&&!resume))return;
        Notification.Builder b=new Notification.Builder(c,CHANNEL).setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Независимая проверка").setContentText(IndependentObservation.label(r.visible))
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(new Notification.Builder(c,CHANNEL).setSmallIcon(android.R.drawable.stat_notify_sync).setContentTitle("Управление").setContentText("Откройте приложение").build()).setOnlyAlertOnce(resume || r.event==IndependentObservation.RESTORED).setAutoCancel(true);
        Intent open=c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if(open!=null){open.setData(android.net.Uri.parse(BuildValues.LINK_SCHEME+"://observer/"+r.id));b.setContentIntent(PendingIntent.getActivity(c,ID,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT));}
        android.os.Bundle identity=new android.os.Bundle();identity.putLong("independent.id",r.id);identity.putLong("independent.changed",r.changed);b.addExtras(identity);
        nm.notify(TAG,ID,b.build());
        reconcile(c,p); // OS may publish asynchronously; view reconciles again without retrying notify().
    }
}
