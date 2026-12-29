package pro.veor.upravlenie;
import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.security.keystore.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public final class MainActivity extends Activity {
    private static final String HOME="https://appassets.androidplatform.net/index.html";
    private static final String ENDPOINT=BuildValues.ENDPOINT;
    private static final String OFFLINE="Сервер не настроен: это автономная сборка.";
    private static final String ALIAS="owner-v1";
    private final ExecutorService queue=Executors.newSingleThreadExecutor();
    private WebView web;
    private String pending="";
    private volatile boolean unlocked=false;
    private long background=0;
    private boolean verifying=false;

    private void readLink(Intent i){
        Uri u=i.getData();
        if(u!=null && BuildValues.LINK_SCHEME.equals(u.getScheme()) && "node".equals(u.getHost()) &&
           u.getPath()!=null && u.getPath().matches("/[a-f0-9-]{36}")) pending="#node"+u.getPath();
        else if(u!=null && BuildValues.LINK_SCHEME.equals(u.getScheme()) && "expenses".equals(u.getHost()))pending="#expenses";
    }
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        if(BuildValues.ONLINE)PaymentCalendar.migrate(this);

        readLink(getIntent());
        if(Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(16,17,26));
        if(Build.VERSION.SDK_INT>=30)root.setOnApplyWindowInsetsListener((v,insets)->{
            android.graphics.Insets a=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(a.left,a.top,a.right,a.bottom);return insets;
        });
        setContentView(root);
        web=new WebView(this);
        web.setBackgroundColor(Color.rgb(16,17,26));
        WebSettings settings=web.getSettings();
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(false);
        settings.setBlockNetworkLoads(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req){
                Uri u=req.getUrl();
                String file=u.getPath();
                if("https".equals(u.getScheme()) && "appassets.androidplatform.net".equals(u.getAuthority()) &&
                   ("/index.html".equals(file)||"/app.css".equals(file)||"/app.js".equals(file))){
                    try{
                        String mime=file.endsWith("html")?"text/html":file.endsWith("css")?"text/css":"application/javascript";
                        return new WebResourceResponse(mime,"UTF-8",getAssets().open(file.substring(1)));
                    }catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","utf-8",null);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){
                String url=req.getUrl().toString();
                if(url.equals(HOME)||url.startsWith(HOME+"#"))return false;
                if(BuildValues.ONLINE && req.isForMainFrame() && req.hasGesture() && "https".equals(req.getUrl().getScheme())){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,req.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE));}
                    catch(ActivityNotFoundException e){Toast.makeText(MainActivity.this,"Браузер не найден",Toast.LENGTH_SHORT).show();}
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(),"Device");
        root.addView(web);palette(prefs().getString("theme","taiga"));
    }
    private void show(){
        unlocked=true;web.setVisibility(View.VISIBLE);
        if(web.getUrl()==null)web.loadUrl(HOME+pending);
        else if(!pending.isEmpty())web.evaluateJavascript("location.hash="+JSONObject.quote(pending),null);
        pending="";
    }
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);readLink(i);if(unlocked)show();}
    @Override protected void onResume(){
        super.onResume();
        if(BuildValues.ONLINE)PaymentCalendar.refresh(this);
        if(verifying)return;
        if(!unlocked && (background==0 || SystemClock.elapsedRealtime()-background>60000)){
            KeyguardManager km=getSystemService(KeyguardManager.class);
            if(prefs().getBoolean("lock",true)&&km.isDeviceSecure()){
                Intent auth=km.createConfirmDeviceCredentialIntent("Управление","Подтвердите вход в приложение");
                if(auth!=null){verifying=true;startActivityForResult(auth,42);return;}
            }
        }
        show();
    }
    @Override protected void onActivityResult(int r,int result,Intent i){
        super.onActivityResult(r,result,i);
        if(r==42){verifying=false;if(result==RESULT_OK)show();else {verifying=true;finish();}}
    }
    @Override protected void onStop(){super.onStop();unlocked=false;background=SystemClock.elapsedRealtime();web.setVisibility(View.INVISIBLE);}
    @Override public void onBackPressed(){web.evaluateJavascript("window.goBack && window.goBack()",v->{if(!"true".equals(v))finish();});}
    @Override protected void onDestroy(){queue.shutdownNow();web.removeJavascriptInterface("Device");web.destroy();super.onDestroy();}
    private static String base(byte[] data){return Base64.encodeToString(data,Base64.NO_WRAP);}
    private HttpsURLConnection signedRequest(String request) throws Exception{
        if(!BuildValues.ONLINE) throw new IOException(OFFLINE);
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(!ks.containsAlias(ALIAS)){
            KeyPairGenerator gen=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore");
            gen.initialize(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_SIGN).setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).build());
            gen.generateKeyPair();
        }
        JSONObject msg=new JSONObject(request);
        msg.put("nonce",UUID.randomUUID().toString()).put("ts",System.currentTimeMillis()/1000);
        byte[] raw=msg.toString().getBytes(StandardCharsets.UTF_8);
        Signature sig=Signature.getInstance("SHA256withECDSA");
        sig.initSign((PrivateKey)ks.getKey(ALIAS,null));sig.update(raw);
        JSONObject packet=new JSONObject().put("key",base(ks.getCertificate(ALIAS).getPublicKey().getEncoded())).put("message",base(raw)).put("signature",base(sig.sign()));
        byte[] body=packet.toString().getBytes(StandardCharsets.UTF_8);
        HttpsURLConnection c=(HttpsURLConnection)new URL(ENDPOINT).openConnection();
        c.setRequestMethod("POST");c.setDoOutput(true);c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(8000);c.setReadTimeout(20000);
        c.setRequestProperty("Content-Type","application/json");
        c.setFixedLengthStreamingMode(body.length);
        try{
            try(OutputStream out=c.getOutputStream()){out.write(body);}
            return c;
        }catch(Exception e){c.disconnect();throw e;}
    }
    private Object execute(String request) throws Exception{
        if(!BuildValues.ONLINE) return new JSONObject().put("error",OFFLINE);
        JSONObject op=new JSONObject(request);
        if("version".equals(op.optString("op"))&&"GET".equals(op.optString("method"))&&op.isNull("body")){
            op.put("op","version-v2");request=op.toString();
        }
        HttpsURLConnection c=signedRequest(request);
        try{
            int code=c.getResponseCode();
            try(InputStream in=code>=400?c.getErrorStream():c.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream()){
                byte[] buf=new byte[4096];int n;
                while((n=in.read(buf))!=-1){data.write(buf,0,n);if(data.size()>2000000)throw new IOException();}
                return new JSONTokener(data.toString("UTF-8")).nextValue();
            }
        }finally{c.disconnect();}
    }
    private SharedPreferences prefs(){return getSharedPreferences("settings",MODE_PRIVATE);}
    private void palette(String v){
        int c=Color.parseColor(v.equals("tide")?"#0f1a33":v.equals("iris")?"#211921":v.equals("stone")?"#15181f":"#0e1e25");
        int top=Color.parseColor(v.equals("tide")?"#0f4388":v.equals("iris")?"#603215":v.equals("stone")?"#273546":"#08462e");
        int centre=Color.parseColor(v.equals("tide")?"#0e2a57":v.equals("iris")?"#3a231b":v.equals("stone")?"#19202a":"#092f27");
        web.setBackgroundColor(Color.TRANSPARENT);((View)web.getParent()).setBackground(new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TL_BR,new int[]{top,centre,c}));
        getWindow().setStatusBarColor(top);getWindow().setNavigationBarColor(c);
    }
    private void progress(String s){runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.updateProgress?.("+JSONObject.quote(s)+")",null);});}
    private static final int NOTICE_PERMISSION=43;
    private volatile String calendarRows;
    private boolean requestingNotices;

    private void calendarResult(String message) {
        if(!isDestroyed()) web.evaluateJavascript("window.paymentResult?.("+JSONObject.quote(message)+")",null);
    }
    private void changeCalendar(boolean enable) {
        if(!unlocked || isDestroyed() || requestingNotices)return;
        if(!BuildValues.ONLINE){calendarResult(OFFLINE);return;}
        if(!enable) {
            PaymentCalendar.disable(this);
            calendarResult("");
            return;
        }
        if(calendarRows==null){calendarResult("Откройте «Расходы» заново для обновления дат.");return;}
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                !=android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestingNotices=true;
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},NOTICE_PERMISSION);
            return;
        }
        enableCalendar();
    }
    private void enableCalendar() {
        if(calendarRows!=null && PaymentCalendar.allowed(this)) PaymentCalendar.save(this,calendarRows,true);
        calendarResult(PaymentCalendar.enabled(this)?"":"Напоминания выключены. Проверьте доступ к уведомлениям.");
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code!=NOTICE_PERMISSION || !requestingNotices)return;
        requestingNotices=false;
        if(grants.length>0 && grants[0]==android.content.pm.PackageManager.PERMISSION_GRANTED)enableCalendar();
        else calendarResult("Напоминания остаются выключенными.");
    }
    private void syncCalendar(String raw,Object response) {
        if(!BuildValues.ONLINE || !(response instanceof JSONObject))return;
        JSONObject data=(JSONObject)response;
        if(data.has("error"))return;
        try {
            JSONObject req=new JSONObject(raw);
            String op=req.getString("op");
            String method=req.getString("method");
            if("GET".equals(method) && "expenses".equals(op)) {
                calendarRows=PaymentCalendar.project(data);
                if(calendarRows!=null) PaymentCalendar.save(this,calendarRows,false);
            } else if("PUT".equals(method) && ("expenseRow".equals(op)||"expenseSlot".equals(op))
                    && data.optBoolean("ok")) {
                JSONObject body=req.getJSONObject("body");
                String kind="expenseSlot".equals(op)?"slot":body.getString("kind");
                // Invalidate a stale date before the UI fetches the saved budget.
                if("slot".equals(kind)||body.has("alias")) {
                    calendarRows=null;
                    PaymentCalendar.invalidate(this,kind+":"+body.getString("id"));
                }
            } else if("GET".equals(method) && "nodes".equals(op) && !data.optBoolean("demo")) {
                PaymentCalendar.reconcileNodes(this,data.getJSONArray("nodes"));
            }
        } catch(Exception failure) {
            android.util.Log.w("PaymentCalendar","Could not refresh payment dates");
        }
    }
    public final class Bridge{
        @JavascriptInterface public int preferredSshPort(){return BuildValues.SSH_PORT;}
        @JavascriptInterface public boolean isReservedSshPort(int port){return BuildValues.isReservedSshPort(port);}
        @JavascriptInterface public boolean paymentsEnabled(){
            return BuildValues.ONLINE && PaymentCalendar.enabled(MainActivity.this) && PaymentCalendar.allowed(MainActivity.this);
        }
        @JavascriptInterface public void payments(boolean enable){
            runOnUiThread(()->changeCalendar(enable));
        }
        @JavascriptInterface public boolean locked(){return prefs().getBoolean("lock",true);}
        @JavascriptInterface public void lock(boolean value){prefs().edit().putBoolean("lock",value).apply();}
        @JavascriptInterface public String theme(){return prefs().getString("theme","taiga");}
        @JavascriptInterface public void paint(String value){
            prefs().edit().putString("theme",value).apply();
            runOnUiThread(()->palette(value));
        }
        @JavascriptInterface public String version(){
            try{
                android.content.pm.PackageInfo p=getPackageManager().getPackageInfo(getPackageName(),0);
                return new JSONObject().put("code",p.versionCode).put("name",p.versionName).toString();
            }catch(Exception e){return "{}";}
        }
        @JavascriptInterface public void upgrade(){
            if(!unlocked)return;
            if(!BuildValues.ONLINE){progress(OFFLINE);return;}
            if(!getPackageManager().canRequestPackageInstalls()){
                runOnUiThread(()->{
                    progress("Разрешите установку и нажмите «Скачать и установить» ещё раз.");
                    try{startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getPackageName())));}
                    catch(Exception ignored){}
                });return;
            }
            queue.execute(()->{
                try{
                    JSONObject pkg=(JSONObject)execute("{\"op\":\"version-v2\",\"method\":\"GET\",\"body\":null}");
                    long size=pkg.getLong("size");
                    String sha=pkg.getString("sha"),name=pkg.getString("name");
                    int expectedCode=pkg.getInt("code");
                    if(!VerifiedApkStream.size(size)||!VerifiedApkStream.identity(sha)||
                       !name.matches("[0-9]+(?:[.][0-9]+){1,4}")||
                       !VerifiedApkStream.space(getCacheDir().getUsableSpace(),size))throw new IOException();
                    android.content.pm.PackageManager pm=getPackageManager();
                    android.content.pm.PackageInfo self=pm.getPackageInfo(getPackageName(),64);
                    if(expectedCode<=self.versionCode)throw new IOException();
                    JSONObject exact=new JSONObject().put("code",expectedCode).put("name",name).put("sha",sha).put("size",size);
                    JSONObject request=new JSONObject().put("op","package-v2").put("method","GET").put("body",exact);
                    File temp=File.createTempFile("update-",".part.apk",getCacheDir());
                    File file=new File(getCacheDir(),"update.apk");
                    try{
                        HttpsURLConnection download=signedRequest(request.toString());
                        try{
                            if(download.getResponseCode()!=200||
                               !"application/vnd.android.package-archive".equals(download.getContentType())||
                               download.getContentLengthLong()!=size)throw new IOException();
                            final long started=System.nanoTime();
                            try(InputStream in=download.getInputStream();FileOutputStream out=new FileOutputStream(temp)){
                                VerifiedApkStream.copy(in,out,size,sha,()->unlocked&&!Thread.currentThread().isInterrupted()&&System.nanoTime()-started<3600_000_000_000L);
                                out.flush();out.getFD().sync();
                            }
                        }finally{download.disconnect();}
                        android.content.pm.PackageInfo next=pm.getPackageArchiveInfo(temp.getPath(),64);
                        if(next==null||!self.packageName.equals(next.packageName)||next.versionCode<=self.versionCode||
                           next.versionCode!=expectedCode||!name.equals(next.versionName)||next.signatures==null||
                           next.signatures.length!=1||!java.util.Arrays.equals(self.signatures,next.signatures)||!unlocked)throw new IOException();
                        java.nio.file.Files.move(temp.toPath(),file.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                    }finally{temp.delete();}
                    runOnUiThread(()->{
                        if(!unlocked)return;
                        try{
                            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(ApkProvider.URI,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                            progress("Подтвердите установку в Android.");
                        }catch(Exception e){progress("Не удалось открыть установщик.");}
                    });
                }catch(Exception e){progress("Не удалось проверить обновление.");}
            });
        }

        @JavascriptInterface public void request(int id,String value){
            if(value==null||value.length()>30000)return;
            queue.execute(()->{
                String reply;
                try{
                    if(!unlocked)throw new IOException();
                    Object response=execute(value);
                    reply=response.toString();
                    syncCalendar(value,response);
                }
                catch(Exception e){reply="{\"error\":\"Нет ответа от сервера. Проверьте соединение и повторите запрос.\"}";}
                final String safe=JSONObject.quote(reply);
                runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.answer("+id+","+safe+")",null);});
            });
        }
        @JavascriptInterface public void copy(String value){
            if(unlocked)runOnUiThread(()->{
                ClipData clip=ClipData.newPlainText("VPN",value);
                if(Build.VERSION.SDK_INT>=33){PersistableBundle data=new PersistableBundle();data.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE,true);clip.getDescription().setExtras(data);}
                getSystemService(ClipboardManager.class).setPrimaryClip(clip);
            });
        }
    }
}
