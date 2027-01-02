package pro.veor.upravlenie;
import android.app.Activity;
import android.content.*;
import android.os.Bundle;
import java.io.*;
import java.net.*;
import org.json.*;

/** Disposable public-hosted AVD fixture. Transport below is synthetic, not an installed owner RPC. */
public final class EnrollmentLab extends Activity {
    protected void onCreate(Bundle b){super.onCreate(b);test(getIntent());}
    protected void onNewIntent(Intent i){super.onNewIntent(i);test(i);}
    void note(String value){try(FileOutputStream f=openFileOutput("result",MODE_PRIVATE)){f.write(value.getBytes("UTF-8"));}catch(Exception e){throw new IllegalStateException(e);}}
    String identity()throws Exception{
        String alias=IndependentEnrollment.activeAlias(this);
        if(alias==null)return "none";
        java.security.KeyStore ks=IndependentEnrollment.keys();
        if(!ks.isKeyEntry(alias))return "none";
        java.security.PrivateKey key=(java.security.PrivateKey)ks.getKey(alias,null);
        if(key==null||key.getEncoded()!=null||IndependentProfile.approved(this)==null)throw new IOException("not nonexportable enrolled identity");
        return alias+" "+IndependentEnrollment.sha(ks.getCertificate(alias).getEncoded());
    }
    JSONObject synthetic(String op,JSONObject b)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL("http://127.0.0.1:18445/"+op).openConnection();
        c.setRequestMethod("POST");c.setDoOutput(true);c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(2500);c.setReadTimeout(4000);c.setRequestProperty("Content-Type","application/json");
        byte[] raw=b.toString().getBytes("UTF-8");c.setFixedLengthStreamingMode(raw.length);
        try{
            try(OutputStream s=c.getOutputStream()){s.write(raw);}
            if(c.getResponseCode()!=200)throw new IOException("synthetic transport denied");
            try(InputStream in=c.getInputStream();ByteArrayOutputStream o=new ByteArrayOutputStream()){
                byte[] buf=new byte[512];int n;while((n=in.read(buf))!=-1){if(o.size()+n>16000)throw new IOException();o.write(buf,0,n);}return new JSONObject(o.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
    void test(Intent intent){
        String mode=intent.getStringExtra("mode");if(mode==null)return;
        new Thread(()->{
            String before="none";
            try{
                before=identity();
                IndependentEnrollment.Result result=IndependentEnrollment.enroll(this,this::synthetic,()->{});
                String after=identity();
                if(before.equals(after)||after.equals("none")||!result.retired)throw new AssertionError("identity not committed");
                IndependentObservation.read(IndependentProfile.approved(this));
                note("OK "+mode+" "+after+" nonexportable");
            }catch(Exception e){
                try{
                    String after=identity();boolean same=before.equals(after);
                    if(!after.equals("none"))IndependentObservation.read(IndependentProfile.approved(this));
                    note("REJECT "+mode+" preserved="+same+" identity="+after+" reason="+e.getClass().getSimpleName());
                }catch(Exception second){note("ERROR old identity unreadable "+second.getClass().getSimpleName());}
            }catch(Throwable e){note("ERROR "+e.getClass().getSimpleName());}
        }).start();
    }
}
