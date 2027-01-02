package pro.veor.upravlenie;

import android.Manifest;
import android.app.*;
import android.app.job.JobScheduler;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import org.json.*;

/** One local alarm. No network, owner credentials, WebView or server writes. */
public final class PaymentCalendar extends BroadcastReceiver {
    private static final String CHANNEL="rental-expiry", ENABLED="opt-in-v13", ROWS="calendar-v13";
    private static final int NOTICE=1;
    private static final String UUID="[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
    private static final String[] MONTH={"января","февраля","марта","апреля","мая","июня",
        "июля","августа","сентября","октября","ноября","декабря"};

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("renewal-reminders",Context.MODE_PRIVATE);
    }
    static boolean enabled(Context c) { return prefs(c).getBoolean(ENABLED,false); }
    static boolean allowed(Context c) {
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        NotificationChannel ch=nm.getNotificationChannel(CHANNEL);
        return (Build.VERSION.SDK_INT<33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            ==PackageManager.PERMISSION_GRANTED) && nm.areNotificationsEnabled()
            && (ch==null || ch.getImportance()!=NotificationManager.IMPORTANCE_NONE);
    }
    static void migrate(Context c) {
        JobScheduler scheduler=c.getSystemService(JobScheduler.class);
        scheduler.cancel(24031);
        scheduler.cancel(24032);
        c.getSharedPreferences("settings",Context.MODE_PRIVATE).edit()
            .remove("rental-authenticated").remove("rental-asked").apply();
    }
    private static PendingIntent alarm(Context c) {
        return PendingIntent.getBroadcast(c,13,new Intent(c,PaymentCalendar.class)
            .setAction(BuildValues.APP_ID+".PAYMENT"),PendingIntent.FLAG_IMMUTABLE);
    }
    static synchronized void disable(Context c) {
        prefs(c).edit().putBoolean(ENABLED,false).remove(ROWS).commit();
        c.getSystemService(AlarmManager.class).cancel(alarm(c));
        dismissObsolete(c,Collections.emptySet());
    }
    static synchronized boolean save(Context c, String rows, boolean optIn) {
        if (!enabled(c) && (!optIn || !allowed(c))) return false;
        if(!prefs(c).edit().putBoolean(ENABLED,true).putString(ROWS,rows).commit()) {
            suspend(c);return false;
        }
        refresh(c);
        return true;
    }
    @Override public void onReceive(Context c,Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) migrate(c);
        refresh(c);
    }
    private static void dismissObsolete(Context c,Set<String> valid) {
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        for (StatusBarNotification n:nm.getActiveNotifications()) {
            String tag=n.getTag();
            if(n.getId()==NOTICE && tag!=null && tag.startsWith("rental:") && !valid.contains(tag))
                nm.cancel(tag,NOTICE);
        }
    }
    private static void suspend(Context c) {
        c.getSystemService(AlarmManager.class).cancel(alarm(c));
        dismissObsolete(c,Collections.emptySet());
    }
    static synchronized void refresh(Context c) {
        if (!enabled(c)) return;
        if (!allowed(c)) { suspend(c); return; }
        try {
            SharedPreferences p=prefs(c);
            Instant now=Instant.now();
            LocalDate today=RentalDates.today(now);
            JSONArray rows=new JSONArray(p.getString(ROWS,"[]"));
            Set<String> valid=new HashSet<>();
            Instant next=null;
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);
                LocalDate due=LocalDate.parse(row.getString("date"));
                if (due.isBefore(today)) continue;
                String tag=row.getString("tag");
                valid.add(tag);
                if (p.contains(tag)) continue;
                if (RentalDates.shouldAlert(due,now)) {
                    if (!notifyPayment(c,row,due)) { suspend(c); return; }
                    if (!p.edit().putLong(tag,today.toEpochDay()).commit())
                        android.util.Log.w("PaymentCalendar","Could not persist notification marker");
                } else {
                    Instant at=RentalDates.reminderAt(due);
                    if (at.isAfter(now) && (next==null || at.isBefore(next))) next=at;
                }
            }
            dismissObsolete(c,valid);
            SharedPreferences.Editor cleanup=p.edit();
            for(Map.Entry<String,?> entry:p.getAll().entrySet())
                if(entry.getKey().startsWith("rental:") && entry.getValue() instanceof Long
                    && (Long)entry.getValue()<today.minusDays(31).toEpochDay()) cleanup.remove(entry.getKey());
            cleanup.apply();
            AlarmManager manager=c.getSystemService(AlarmManager.class);
            if(next==null) manager.cancel(alarm(c));
            else manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next.toEpochMilli(),alarm(c));
        } catch (JSONException | RuntimeException failure) {
            android.util.Log.w("PaymentCalendar","Local calendar unavailable");
            suspend(c);
        }
    }
    static synchronized String status(Context c) {
        try {
            boolean on=enabled(c), permitted=allowed(c);
            JSONObject out=new JSONObject().put("enabled",on).put("allowed",permitted);
            if(!on)return out.toString();
            SharedPreferences p=prefs(c);
            Instant now=Instant.now(), next=null;
            LocalDate today=RentalDates.today(now);
            JSONArray rows=new JSONArray(p.getString(ROWS,"[]"));
            boolean catchup=false;
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);
                LocalDate due=LocalDate.parse(row.getString("date"));
                if(due.isBefore(today)||p.contains(row.getString("tag")))continue;
                Instant at=RentalDates.reminderAt(due);
                if(!at.isAfter(now))catchup=true;
                else if(next==null||at.isBefore(next))next=at;
            }
            out.put("catchup",catchup);
            if(catchup)out.put("next",today.toString());
            else if(next!=null)out.put("next",RentalDates.today(next).toString());
            return out.toString();
        } catch(JSONException|RuntimeException failure) {return "{}";}
    }
    private static boolean notifyPayment(Context c,JSONObject item,LocalDate due) throws JSONException {
        if(!allowed(c))return false;
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        NotificationChannel ch=new NotificationChannel(CHANNEL,"Сроки оплаты",NotificationManager.IMPORTANCE_DEFAULT);
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
        if(!allowed(c))return false;
        Intent open=new Intent(c,MainActivity.class).setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse(item.getString("path"))).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap=PendingIntent.getActivity(c,0,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notice=new Notification.Builder(c,CHANNEL)
            .setSmallIcon(c.getResources().getIdentifier("rental_reminder","drawable",c.getPackageName()))
            .setContentTitle("Пора продлить: "+item.getString("title"))
            .setContentText("Срок оплаты истекает "+due.getDayOfMonth()+" "+MONTH[due.getMonthValue()-1]+".")
            .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(tap)
            .setAutoCancel(true).setOnlyAlertOnce(true).build();
        nm.notify(item.getString("tag"),NOTICE,notice);
        return allowed(c);
    }

    static synchronized void invalidate(Context c,String key) throws JSONException {
        if (!enabled(c)) return;
        JSONArray rows=new JSONArray(prefs(c).getString(ROWS,"[]"));
        for(int i=rows.length()-1;i>=0;i--)
            if(key.equals(rows.getJSONObject(i).getString("key"))) rows.remove(i);
        save(c,rows.toString(),false);
    }
    // /nodes provides identity and a civil date, not expense payment eligibility.
    // It may invalidate prior evidence (missing UUID or changed date), but
    // only a complete authenticated /expenses budget may create or re-date
    // a reminder. Keep identical previously verified evidence for offline use.
    static synchronized void reconcileNodes(Context c,JSONArray nodes) throws Exception {
        if(!enabled(c))return;
        String old=prefs(c).getString(ROWS,"[]");
        JSONArray rows=new JSONArray(old);
        Map<String,JSONObject> byId=new HashMap<>();
        for(int i=0;i<nodes.length();i++){
            JSONObject node=nodes.getJSONObject(i);
            byId.put("node:"+node.getString("uuid"),node);
        }
        JSONArray result=new JSONArray();
        for(int i=0;i<rows.length();i++){
            JSONObject existing=rows.getJSONObject(i);
            String key=existing.getString("key");
            if(!key.startsWith("node:")){ result.put(existing); continue; }
            JSONObject node=byId.get(key);
            if(node==null) continue;
            if(existing.optBoolean("canonical") && !node.has("expenseDueSource")) {
                result.put(existing);continue; // Older/rolled-back backend cannot override a saved explicit date.
            }
            LocalDate observed = node.has("expenseDueSource")
                ? RentalDates.canonicalDue(text(node,"expenseDue"))
                : RentalDates.nodeDue(text(node,"alias"),text(node,"name"),text(node,"due"));
            if(observed==null || !observed.toString().equals(existing.getString("date"))) continue;
            // Do not turn a bare node into an active payment. Even a matching
            // date preserves only the previous full budget projection.
            result.put(existing);
        }
        if(!old.equals(result.toString()))save(c,result.toString(),false);
    }
    static String project(JSONObject snapshot) throws Exception {
        if(snapshot.has("error") || snapshot.optBoolean("demo",false)) return null;
        JSONObject budget=snapshot.getJSONObject("budget");
        LocalDate today=RentalDates.today(Instant.now());
        JSONArray rows=new JSONArray();
        if (budget.getJSONObject("review").getJSONArray("exclusions").length()==0)
            collect(rows,budget.getJSONArray("nodes"),"node",today);
        collect(rows,budget.getJSONArray("services"),"service",today);
        collect(rows,budget.getJSONArray("slots"),"slot",today);
        return rows.toString();
    }
    private static void collect(JSONArray out, JSONArray candidates, String kind, LocalDate today) throws Exception {
        for (int i=0;i<candidates.length();i++) {
            JSONObject row = candidates.optJSONObject(i);
            if (row == null) continue;
            String id, path = BuildValues.LINK_SCHEME+"://expenses";
            if ("node".equals(kind)) {
                id = text(row,"id");
                if (!id.matches(UUID) || !"active".equals(text(row,"payment"))) continue;
                path = BuildValues.LINK_SCHEME+"://node/"+id;
            } else if ("slot".equals(kind)) {
                Object raw = row.opt("id");
                if (!(raw instanceof Integer) || (int)raw < 1 || (int)raw > 3) continue;
                id = raw.toString();
            } else {
                id = text(row,"id");
                if (!"panel".equals(id) && !"shop".equals(id) && !"control".equals(id)) continue;
            }
            String alias = text(row,"alias");
            String label = alias.isEmpty() ? text(row,"name") : alias;
            if (label.isEmpty()) continue;
            boolean canonical = row.has("dueSource");
            LocalDate date = canonical ? RentalDates.canonicalDue(text(row,"due"))
                : "node".equals(kind) ? RentalDates.nodeDue(alias,text(row,"name"),text(row,"due"))
                : RentalDates.due(label,text(row,"due"));
            if (date == null || date.isBefore(today)) continue;
            String title = RentalDates.title(label);
            if (title.length() > 84) title = title.substring(0,84);
            String key = kind+":"+id+":"+date;
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
            StringBuilder tag = new StringBuilder("rental:");
            for (byte b : digest) tag.append(Character.forDigit((b & 255) >> 4,16)).append(Character.forDigit(b & 15,16));
            out.put(new JSONObject().put("tag",tag.toString()).put("title",title)
                .put("date",date.toString()).put("path",path).put("key",kind+":"+id).put("canonical",canonical));
        }
    }

    private static String text(JSONObject obj,String key) {
        Object v = obj.opt(key);
        return v instanceof String ? ((String)v).trim() : "";
    }

}
