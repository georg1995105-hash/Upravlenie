package pro.veor.upravlenie;
import android.app.*;import android.app.job.*;import android.content.*;import android.os.*;import android.widget.*;
public class LabScreen extends Activity{
    protected void onCreate(Bundle b){super.onCreate(b);show(getIntent());}
    protected void onNewIntent(Intent i){super.onNewIntent(i);show(i);}
    void show(Intent i){
        getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(25037,new ComponentName(this,Lab.class)).setPeriodic(900000L).build());
        String s="Изолированное наблюдение";
        if(i.getData()!=null&&"observer".equals(i.getData().getHost())){
            long id=getSharedPreferences(IndependentNotice.STORE,MODE_PRIVATE).getLong("id",0);
            if(id>0&&("/"+id).equals(i.getData().getPath())){
                s="Событие №"+id;
                getSharedPreferences("tap",MODE_PRIVATE).edit().putLong("id",id).commit();
            }
        }
        TextView v=new TextView(this);v.setText(s);setContentView(v);
    }
}
