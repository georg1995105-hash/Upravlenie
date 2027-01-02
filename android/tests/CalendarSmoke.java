package pro.veor.upravlenie;
import android.app.*;
import android.content.*;
import android.util.Log;
import org.json.*;
import java.time.*;

// Synthetic, offline, separately signed test application. No release credentials.
public class CalendarSmoke extends Activity {
    private static void check(boolean ok,String name){if(!ok)throw new AssertionError(name);}
    private int count(){
        int n=0;
        for(android.service.notification.StatusBarNotification s:getSystemService(NotificationManager.class).getActiveNotifications())
            if(s.getId()==1 && s.getTag()!=null && s.getTag().startsWith("rental:"))n++;
        return n;
    }
    private boolean reached(int target){
        for(int i=0;i<50;i++){
            if(count()==target)return true;
            android.os.SystemClock.sleep(40);
        }
        return count()==target;
    }
    @Override public void onCreate(android.os.Bundle state){
        super.onCreate(state);
        new Thread(()->test()).start();
    }
    private void test(){
        try {
            if(getIntent().getBooleanExtra("disable",false)){
                PaymentCalendar.disable(this);
                check(reached(0) && !PaymentCalendar.enabled(this),"disable");
                Log.i("CalendarSmoke","PASS disable");
                return;
            }
            LocalDate today=RentalDates.today(Instant.now());
            if(getIntent().getBooleanExtra("schedule",false)){
                PaymentCalendar.disable(this);
                LocalDate dueDate=today.plusDays(4);
                JSONArray slots=new JSONArray().put(new JSONObject().put("id",3).put("name","Closed activity fixture").put("due",dueDate.toString()).put("dueSource","manual"));
                JSONObject data=new JSONObject().put("nodes",new JSONArray()).put("slots",slots).put("services",new JSONArray())
                    .put("review",new JSONObject().put("exclusions",new JSONArray()));
                String projected=PaymentCalendar.project(new JSONObject().put("budget",data));
                check(PaymentCalendar.save(this,projected,true)&&reached(0),"future schedule no early alert");
                JSONObject item=new JSONArray(projected).getJSONObject(0);
                JSONObject status=new JSONObject(PaymentCalendar.status(this));
                check(today.plusDays(1).toString().equals(status.getString("next")),"future D-3 day");
                Log.i("CalendarSmoke","PASS schedule "+item.getString("tag")+" at "+RentalDates.reminderAt(dueDate).toEpochMilli());return;
            }
            if(getIntent().getBooleanExtra("verifyScheduled",false)){
                check(PaymentCalendar.enabled(this)&&reached(1),"notification delivered while activity closed");
                JSONArray rows=new JSONArray(getSharedPreferences("renewal-reminders",MODE_PRIVATE).getString("calendar-v13","[]"));
                check(rows.length()==1&&getSharedPreferences("renewal-reminders",MODE_PRIVATE).contains(rows.getJSONObject(0).getString("tag")),"durable delivery marker");
                PaymentCalendar.refresh(this);check(reached(1),"scheduled notification dedup after restart");
                Log.i("CalendarSmoke","PASS closed activity delivery and durable dedup");return;
            }
            if(getIntent().getBooleanExtra("blocked",false)){
                check(PaymentCalendar.enabled(this)&&!PaymentCalendar.allowed(this),"fixture permission denied");
                JSONArray slots=new JSONArray().put(new JSONObject().put("id",2).put("name","Permission fixture").put("due",today.toString()).put("dueSource","manual"));
                JSONObject data=new JSONObject().put("nodes",new JSONArray()).put("slots",slots).put("services",new JSONArray())
                    .put("review",new JSONObject().put("exclusions",new JSONArray()));
                String projected=PaymentCalendar.project(new JSONObject().put("budget",data));
                check(PaymentCalendar.save(this,projected,false),"retain opt-in and date while blocked");
                String tag=new JSONArray(projected).getJSONObject(0).getString("tag");
                check(!getSharedPreferences("renewal-reminders",MODE_PRIVATE).contains(tag)&&reached(0),"blocked must not mark notified");
                Log.i("CalendarSmoke","PASS blocked date retained, not marked");return;
            }
            if(getIntent().getBooleanExtra("recover",false)){
                check(PaymentCalendar.allowed(this)&&PaymentCalendar.enabled(this),"fixture permission restored");
                PaymentCalendar.refresh(this);check(reached(1),"catch-up on restoration");
                PaymentCalendar.refresh(this);check(reached(1),"restored notification dedup");
                Log.i("CalendarSmoke","PASS permission recovery catch-up once");return;
            }
            String due=today.plusDays(2).toString();
            String named=today.plusDays(2).format(java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy"));
            String uid="12345678-0000-4000-8000-000000000001";
            JSONObject active=new JSONObject().put("id",uid).put("name","Test node").put("due",due).put("payment","active");
            JSONObject paused=new JSONObject(active.toString()).put("payment","paused");
            JSONObject slot=new JSONObject().put("id",1).put("name","Manual").put("due",due).put("url","PRIVATE_URL");
            JSONArray services=new JSONArray();
            for(String s:new String[]{"control","shop","panel"}){
                JSONObject service=new JSONObject().put("id",s).put("alias",s+" "+named);
                if("control".equals(s))service.put("alias","Fixture "+today.plusDays(10).format(java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy"))).put("dueSource","manual").put("due",due);
                services.put(service);
            }
            JSONObject data=new JSONObject().put("nodes",new JSONArray().put(active).put(paused))
                .put("slots",new JSONArray().put(slot)).put("services",services)
                .put("review",new JSONObject().put("exclusions",new JSONArray()));
            JSONObject response=new JSONObject().put("budget",data).put("rates","PRIVATE_RATES");
            String rows=PaymentCalendar.project(response);
            check(new JSONArray(rows).length()==5 && !rows.contains("PRIVATE_"),"projection");
            JSONObject fixture=new JSONObject(response.toString());
            fixture.getJSONObject("budget").getJSONArray("services").getJSONObject(0).put("due",JSONObject.NULL);
            check(new JSONArray(PaymentCalendar.project(fixture)).length()==4,"explicit clear cannot resurrect legacy label");
            check(!PaymentCalendar.enabled(this),"off by default");
            PaymentCalendar.save(this,rows,false);
            check(reached(0) && !PaymentCalendar.enabled(this),"no automatic enable");
            PaymentCalendar.save(this,rows,true);
            check(reached(5),"catch-up count="+count());
            PaymentCalendar.refresh(this);
            check(reached(5),"refresh");
            slot.put("due",today.plusDays(10).toString());
            PaymentCalendar.save(this,PaymentCalendar.project(response),false);
            check(reached(4),"slot moved");
            JSONObject bare=new JSONObject().put("uuid",uid).put("name","Test node")
                .put("expenseDue",due).put("expenseDueSource","manual");
            PaymentCalendar.reconcileNodes(this,new JSONArray().put(bare));
            check(reached(4),"same node date preserves previous complete projection");
            String changed=today.plusDays(1).toString();
            bare.put("expenseDue",changed);
            PaymentCalendar.reconcileNodes(this,new JSONArray().put(bare));
            check(reached(3),"bare nodes read invalidates old date without creating new active payment");
            PaymentCalendar.reconcileNodes(this,new JSONArray().put(bare));
            check(reached(3),"repeated bare read cannot reactivate removed reminder");
            active.put("due",changed).put("dueSource","manual");
            PaymentCalendar.save(this,PaymentCalendar.project(response),false);
            check(reached(4),"complete active expense projection authorizes changed reminder");
            PaymentCalendar.reconcileNodes(this,new JSONArray().put(new JSONObject().put("uuid",uid+"x")));
            check(reached(3),"UUID");
            PaymentCalendar.invalidate(this,"service:shop");
            check(reached(2),"remove shop");
            getSystemService(NotificationManager.class).cancelAll();
            PaymentCalendar.refresh(this);
            check(reached(0),"dismissed stays dismissed");
            Log.i("CalendarSmoke","PASS projected 5, canonical clear, opt-in, catch-up, reschedule, bare nodes negative only, complete expense eligibility, UUID, invalidate, dedup");
        } catch(Throwable t){Log.e("CalendarSmoke","FAIL",t);}
    }
}
