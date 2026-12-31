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
    private final ExecutorService queue=new ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<Runnable>(RequestQueuePolicy.CAPACITY),new ThreadPoolExecutor.AbortPolicy());
    private volatile long requestEpoch=0;
    // Accessed only by the existing single worker. Never carried across operations.
    private RequestQueuePolicy.Ticket executionTicket;
    private static final class NotSent extends IOException {}
    private void guardBeforeSend() throws NotSent {
        if(executionTicket!=null&&!executionTicket.canStart(SystemClock.elapsedRealtime(),requestEpoch,unlocked))
            throw new NotSent();
    }
    private static String localError(String code,String text){
        return "{\"code\":"+JSONObject.quote(code)+",\"error\":"+JSONObject.quote(text)+"}";
    }
    private WebView web;
    private String pending="";
    private volatile boolean unlocked=false;
    private long background=0;
    private boolean verifying=false;
    // Ephemeral UI state only. Never persist an authentication result.
    private boolean resumed,credentialInFlight,grantOnResume,manualRetry;
    private long grantAt,generation;
    private CancellationSignal challenge;
    private LinearLayout curtain;
    private TextView curtainStatus;
    private Button retryAuth,securitySettings;
    private int normalTop,normalBottom,protectedTop;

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
        web.setVisibility(View.INVISIBLE);
        root.addView(web);makeCurtain(root);palette(prefs().getString("theme","taiga"));
    }
    private void show(){
        if(!resumed||isFinishing()||isDestroyed())return;
        unlocked=true;manualRetry=false;background=0;
        curtain.setVisibility(View.GONE);web.setVisibility(View.VISIBLE);
        getWindow().setStatusBarColor(normalTop);getWindow().setNavigationBarColor(normalBottom);
        if(web.getUrl()==null)web.loadUrl(HOME+pending);
        else if(!pending.isEmpty())web.evaluateJavascript("location.hash="+JSONObject.quote(pending),null);
        pending="";
    }
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);readLink(i);if(unlocked)show();}
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    private void makeCurtain(FrameLayout root){
        // The translucent element is above a solid, app-owned surface, never above account data.
        curtain=new LinearLayout(this);curtain.setOrientation(LinearLayout.VERTICAL);
        curtain.setGravity(Gravity.CENTER);curtain.setPadding(dp(20),dp(20),dp(20),dp(20));
        LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER);card.setPadding(dp(20),dp(14),dp(20),dp(14));
        android.graphics.drawable.GradientDrawable plate=new android.graphics.drawable.GradientDrawable();
        plate.setCornerRadius(dp(22));plate.setColor(0x18ffffff);plate.setStroke(dp(1),0x38ffffff);
        card.setBackground(plate);
        curtainStatus=new TextView(this);curtainStatus.setText("Вход защищён");curtainStatus.setTextSize(17);
        curtainStatus.setGravity(Gravity.CENTER);curtainStatus.setTextColor(0xfff6f7fa);card.addView(curtainStatus);
        retryAuth=new Button(this);retryAuth.setText("Разблокировать");retryAuth.setAllCaps(false);
        retryAuth.setVisibility(View.GONE);retryAuth.setOnClickListener(v->{manualRetry=false;beginUnlock();});card.addView(retryAuth);
        securitySettings=new Button(this);securitySettings.setText("Настроить защиту экрана");securitySettings.setAllCaps(false);
        securitySettings.setVisibility(View.GONE);securitySettings.setOnClickListener(v->{
            manualRetry=false;
            try{startActivity(new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS));}
            catch(ActivityNotFoundException e){lockedMessage("Откройте настройки безопасности Android.",false);}
        });card.addView(securitySettings);
        curtain.addView(card,new LinearLayout.LayoutParams(-2,-2));
        root.addView(curtain,new FrameLayout.LayoutParams(-1,-1));
    }
    private void maskContent(){
        web.setVisibility(View.INVISIBLE);curtain.setVisibility(View.VISIBLE);
        getWindow().setStatusBarColor(protectedTop);getWindow().setNavigationBarColor(normalBottom);
    }
    private void lockedMessage(String message,boolean configure){
        manualRetry=true;maskContent();
        curtainStatus.setText(message);retryAuth.setVisibility(View.VISIBLE);
        securitySettings.setVisibility(configure?View.VISIBLE:View.GONE);
    }
    private boolean hasCredential(){
        KeyguardManager km=getSystemService(KeyguardManager.class);
        return km!=null&&km.isDeviceSecure();
    }
    private void clearChallenge(){
        generation++;verifying=false;credentialInFlight=false;grantOnResume=false;
        CancellationSignal cancel=challenge;challenge=null;if(cancel!=null)cancel.cancel();
    }
    private void accepted(long id){
        if(!verifying||id!=generation||isFinishing()||isDestroyed())return;
        verifying=false;credentialInFlight=false;challenge=null;manualRetry=false;
        if(!hasCredential()){grantOnResume=false;return;}
        // Android may deliver a credential result just before onStart/onResume. Keep it only
        // for the immediate return; no WebView is exposed while paused, and onStop clears it.
        if(resumed)show();else{grantOnResume=true;grantAt=SystemClock.elapsedRealtime();}
    }
    private void refused(long id){
        if(!verifying||id!=generation||isFinishing()||isDestroyed())return;
        verifying=false;credentialInFlight=false;challenge=null;grantOnResume=false;
        lockedMessage("Вход не подтверждён",false);
    }
    @android.annotation.TargetApi(30)
    private void systemPrompt(long id){
        android.hardware.biometrics.BiometricManager bm=getSystemService(android.hardware.biometrics.BiometricManager.class);
        int strong=android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG;
        int code=android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        int modes=code;if(bm!=null&&bm.canAuthenticate(strong)==android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS)modes|=strong;
        android.hardware.biometrics.BiometricPrompt prompt=new android.hardware.biometrics.BiometricPrompt.Builder(this)
            .setTitle("Подтвердите вход").setAllowedAuthenticators(modes).build();
        challenge=new CancellationSignal();
        prompt.authenticate(challenge,getMainExecutor(),new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback(){
            @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult result){
                int type=result.getAuthenticationType();
                if(type==android.hardware.biometrics.BiometricPrompt.AUTHENTICATION_RESULT_TYPE_DEVICE_CREDENTIAL||
                   type==android.hardware.biometrics.BiometricPrompt.AUTHENTICATION_RESULT_TYPE_BIOMETRIC)accepted(id);
                else refused(id);
            }
            @Override public void onAuthenticationError(int code,CharSequence ignored){refused(id);}
            // A non-matching fingerprint is not a terminal result: Android keeps the same prompt.
        });
    }
    private void beginUnlock(){
        if(!resumed||verifying||unlocked||isFinishing()||isDestroyed())return;
        maskContent();background=0;
        if(!hasCredential()){lockedMessage("Сначала настройте код блокировки телефона.",true);return;}
        curtainStatus.setText("Вход защищён");retryAuth.setVisibility(View.GONE);securitySettings.setVisibility(View.GONE);
        long id=++generation;verifying=true;
        try{
            if(Build.VERSION.SDK_INT>=30){systemPrompt(id);return;}
            Intent auth=getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("Подтвердите вход",null);
            if(auth!=null){credentialInFlight=true;startActivityForResult(auth,42);return;}
        }catch(RuntimeException ignored){}
        refused(id);
    }
    @Override protected void onResume(){
        super.onResume();resumed=true;
        if(BuildValues.ONLINE)PaymentCalendar.refresh(this);
        boolean protect=prefs().getBoolean("lock",true);
        if(Build.VERSION.SDK_INT>=33)setRecentsScreenshotEnabled(!protect);
        if(!protect){clearChallenge();show();return;}
        if(!hasCredential()){unlocked=false;background=0;clearChallenge();lockedMessage("Сначала настройте код блокировки телефона.",true);return;}
        long now=SystemClock.elapsedRealtime();
        if(grantOnResume){grantOnResume=false;if(now-grantAt<5000){show();return;}}
        if(verifying)return;
        if(unlocked||(background!=0&&now-background<=60000)){show();return;}
        if(!manualRetry)beginUnlock();
    }
    @Override protected void onPause(){resumed=false;if(prefs().getBoolean("lock",true))maskContent();super.onPause();}
    @Override protected void onActivityResult(int r,int result,Intent i){
        super.onActivityResult(r,result,i);
        if(r==42&&credentialInFlight){if(result==RESULT_OK)accepted(generation);else refused(generation);}
    }
    @Override protected void onStop(){
        super.onStop();grantOnResume=false;
        // Only a previously unlocked screen earns a grace interval. Failed/cancelled prompts cannot reset it.
        background=unlocked?SystemClock.elapsedRealtime():0;
        unlocked=false;requestEpoch++;maskContent();
    }
    @Override public void onBackPressed(){if(!unlocked){finish();return;}web.evaluateJavascript("window.goBack && window.goBack()",v->{if(!"true".equals(v))finish();});}
    @Override protected void onDestroy(){clearChallenge();requestEpoch++;queue.shutdownNow();web.removeJavascriptInterface("Device");web.destroy();super.onDestroy();}
    private static String base(byte[] data){return Base64.encodeToString(data,Base64.NO_WRAP);}
    private Object execute(String request) throws Exception{
        guardBeforeSend();
        if(!BuildValues.ONLINE) return new JSONObject().put("error",OFFLINE);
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
            guardBeforeSend();
            try(OutputStream out=c.getOutputStream()){out.write(body);}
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
        normalTop=top;normalBottom=c;
        if(curtain!=null){
            int shade=Color.rgb((Color.red(top)+3*Color.red(c))/4,(Color.green(top)+3*Color.green(c))/4,(Color.blue(top)+3*Color.blue(c))/4);
            protectedTop=shade;
            curtain.setBackground(new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TL_BR,new int[]{shade,c}));
        }
        getWindow().setStatusBarColor(unlocked?top:protectedTop);getWindow().setNavigationBarColor(c);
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
        boolean saved=calendarRows!=null && PaymentCalendar.allowed(this) && PaymentCalendar.save(this,calendarRows,true);
        calendarResult(saved?"":"Не удалось включить напоминания. Проверьте доступ к уведомлениям.");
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
                if("slot".equals(kind)||body.has("alias")||body.has("due")) {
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
            return BuildValues.ONLINE && PaymentCalendar.enabled(MainActivity.this);
        }
        @JavascriptInterface public String paymentsStatus(){
            return BuildValues.ONLINE && unlocked ? PaymentCalendar.status(MainActivity.this) : "{}";
        }
        @JavascriptInterface public void paymentsOpenSettings(){
            runOnUiThread(()->{
                if(!unlocked || !BuildValues.ONLINE || isDestroyed())return;
                try {
                    startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName()));
                } catch(android.content.ActivityNotFoundException ignored) {
                    startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                        .setData(android.net.Uri.parse("package:"+getPackageName())));
                }
            });
        }
        @JavascriptInterface public void payments(boolean enable){
            runOnUiThread(()->changeCalendar(enable));
        }
        @JavascriptInterface public boolean locked(){return prefs().getBoolean("lock",true);}
        @JavascriptInterface public void lock(boolean value){
            if(!unlocked)return;
            prefs().edit().putBoolean("lock",value).apply();
            if(Build.VERSION.SDK_INT>=33)runOnUiThread(()->setRecentsScreenshotEnabled(!value));
        }
        @JavascriptInterface public String homeNodeViewPrefs(){
            return unlocked ? prefs().getString("home.nodes.view.v1","{}") : "{}";
        }
        @JavascriptInterface public boolean saveHomeNodeViewPrefs(String payload){
            if(!unlocked || payload==null || payload.length()>262144) return false;
            try{
                JSONObject input=new JSONObject(payload);
                String mode=input.getString("mode");
                if(!"cards".equals(mode) && !"list".equals(mode)) return false;
                JSONArray ids=input.getJSONArray("ids");
                if(ids.length()>4096) return false;
                JSONArray cleaned=new JSONArray();
                java.util.HashSet<String> seen=new java.util.HashSet<>();
                for(int i=0;i<ids.length();i++){
                    Object value=ids.get(i);
                    if(!(value instanceof String)) return false;
                    String id=(String)value;
                    if(id.isEmpty() || id.length()>128 || !id.matches("[A-Za-z0-9._:-]+")) return false;
                    if(seen.add(id)) cleaned.put(id);
                }
                String next=new JSONObject().put("mode",mode).put("ids",cleaned).toString();
                return prefs().edit().putString("home.nodes.view.v1",next).commit();
            }catch(JSONException | RuntimeException e){return false;}
        }
        // Only a nonsecret, exact owner registry operation identity. Commit the
        // nonce before sending a write; never store the signed packet, key or proof.
        private JSONObject checkedControlPending(String payload) throws JSONException {
            if(payload==null || payload.length()>4096 || payload.isEmpty())return null;
            JSONObject input=new JSONObject(payload);
            if(input.length()!=12 || !(input.opt("schema") instanceof Integer) || input.getInt("schema")!=1 ||
                !(input.opt("port") instanceof Integer))return null;
            String[] strings={"operation","confirmAction","planHash","nonce","alias","address","rosterRevision","enrollmentId","serverId","outcome"};
            for(String key:strings)if(!(input.opt(key) instanceof String))return null;
            String op=input.getString("operation"),confirm=input.getString("confirmAction");
            String plan=input.getString("planHash"),nonce=input.getString("nonce"),alias=input.getString("alias"),ip=input.getString("address");
            String revision=input.getString("rosterRevision"),enrollment=input.getString("enrollmentId"),server=input.getString("serverId"),outcome=input.getString("outcome");
            int port=input.getInt("port");
            if(!plan.matches("[a-f0-9]{64}") || !revision.matches("[a-f0-9]{64}") || !nonce.matches("[a-f0-9]{32}") ||
                ip.isEmpty() || !ip.matches("[0-9A-Fa-f:.]{1,46}") || port<1 || port>65535 ||
                alias.isEmpty() || alias.length()>160 || !alias.equals(alias.trim()))return null;
            for(int i=0;i<alias.length();i++)if(Character.isISOControl(alias.charAt(i)))return null;
            if("add".equals(op)){
                if(!"REGISTER_CONTROL_SERVER".equals(confirm) || !alias.matches("[a-z0-9][a-z0-9-]{0,62}") ||
                    !enrollment.matches("[a-f0-9]{32}") || !server.isEmpty())return null;
            }else if("detach".equals(op)){
                if(!"DETACH_CONTROL_REGISTRATION_ONLY".equals(confirm) || !server.matches("[a-f0-9]{64}") || !enrollment.isEmpty())return null;
            }else return null;
            if(!"UNKNOWN".equals(outcome) && !"HOLD".equals(outcome) && !"COMMITTED".equals(outcome) && !"ROLLED_BACK".equals(outcome))return null;
            JSONObject result=new JSONObject().put("schema",1).put("port",port);
            for(String key:strings)result.put(key,input.getString(key));
            return result;
        }
        @JavascriptInterface public synchronized String controlRegistryPending(){
            if(!unlocked)return "";
            try{return prefs().getString("control.registry.pending.v1","");}
            catch(RuntimeException failure){return "!";}
        }
        @JavascriptInterface public synchronized boolean saveControlRegistryPending(String payload){
            if(!unlocked)return false;
            try{
                JSONObject next=checkedControlPending(payload);
                if(next==null)return false;
                String saved=prefs().getString("control.registry.pending.v1","");
                if(!saved.isEmpty()){
                    JSONObject prior=checkedControlPending(saved);
                    if(prior==null)return false;
                    java.util.Iterator<String> keys=prior.keys();
                    while(keys.hasNext()){
                        String key=keys.next();
                        if(!"outcome".equals(key) && !prior.get(key).equals(next.get(key)))return false;
                    }
                    String before=prior.getString("outcome"),after=next.getString("outcome");
                    if(("COMMITTED".equals(before)||"ROLLED_BACK".equals(before))&&!before.equals(after))return false;
                    if("HOLD".equals(before)&&"UNKNOWN".equals(after))return false;
                }else if(!"UNKNOWN".equals(next.getString("outcome")))return false;
                return prefs().edit().putString("control.registry.pending.v1",next.toString()).commit();
            }catch(JSONException | RuntimeException failure){return false;}
        }
        @JavascriptInterface public synchronized boolean clearControlRegistryPending(String planHash,String nonce){
            if(!unlocked || planHash==null || nonce==null || !planHash.matches("[a-f0-9]{64}") || !nonce.matches("[a-f0-9]{32}"))return false;
            try{
                JSONObject prior=checkedControlPending(prefs().getString("control.registry.pending.v1",""));
                if(prior==null || !planHash.equals(prior.getString("planHash")) || !nonce.equals(prior.getString("nonce")))return false;
                String outcome=prior.getString("outcome");
                if(!"COMMITTED".equals(outcome) && !"ROLLED_BACK".equals(outcome))return false;
                return prefs().edit().remove("control.registry.pending.v1").commit();
            }catch(JSONException | RuntimeException failure){return false;}
        }

        // Local owner annotation only: never an authorization, a host identity
        // change, a network lookup or a stored credential.
        private boolean validControlCountryCode(String code){
            return code!=null && code.matches("[A-Z]{2}") &&
                java.util.Arrays.asList(java.util.Locale.getISOCountries()).contains(code);
        }
        private JSONObject checkedControlCountryTags() throws JSONException {
            String raw=prefs().getString("control.registry.country.v1","{}");
            if(raw==null || raw.length()>20000)return null;
            JSONObject tags=new JSONObject(raw);
            if(tags.length()>256)return null;
            java.util.Iterator<String> keys=tags.keys();
            while(keys.hasNext()){
                String id=keys.next();Object code=tags.opt(id);
                if(!id.matches("[a-f0-9]{64}") || !(code instanceof String) || !validControlCountryCode((String)code))return null;
            }
            return tags;
        }
        @JavascriptInterface public synchronized String controlCountryTags(){
            if(!unlocked)return "";
            try{
                JSONObject tags=checkedControlCountryTags();
                if(tags==null)return "!";
                return new JSONObject().put("tags",tags).put("countries",
                    new JSONArray(java.util.Arrays.asList(java.util.Locale.getISOCountries()))).toString();
            }catch(JSONException | RuntimeException failure){return "!";}
        }
        @JavascriptInterface public synchronized boolean saveControlCountryTag(String id,String code){
            if(!unlocked || id==null || !id.matches("[a-f0-9]{64}") || code==null ||
                (!code.isEmpty()&&!validControlCountryCode(code)))return false;
            try{
                JSONObject tags=checkedControlCountryTags();
                if(tags==null)return false;
                if(code.isEmpty())tags.remove(id);
                else{
                    if(!tags.has(id)&&tags.length()>=256)return false;
                    tags.put(id,code);
                }
                return prefs().edit().putString("control.registry.country.v1",tags.toString()).commit();
            }catch(JSONException | RuntimeException failure){return false;}
        }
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
            final RequestQueuePolicy.Ticket ticket=RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),RequestQueuePolicy.DEFAULT_MS,requestEpoch,true);
            try{queue.execute(()->{
                executionTicket=ticket;
                try{
                    guardBeforeSend();
                    JSONObject pkg=(JSONObject)execute("{\"op\":\"package\",\"method\":\"GET\",\"body\":null}");
                    byte[] data=Base64.decode(pkg.getString("apk"),Base64.DEFAULT);
                    StringBuilder hash=new StringBuilder();
                    for(byte b:MessageDigest.getInstance("SHA-256").digest(data))hash.append(String.format("%02x",b&255));
                    if(!hash.toString().equals(pkg.getString("sha")))throw new IOException();
                    File file=new File(getCacheDir(),"update.apk");
                    try(FileOutputStream f=new FileOutputStream(file)){f.write(data);}
                    android.content.pm.PackageManager pm=getPackageManager();
                    android.content.pm.PackageInfo self=pm.getPackageInfo(getPackageName(),64);
                    android.content.pm.PackageInfo next=pm.getPackageArchiveInfo(file.getPath(),64);
                    if(next==null||!self.packageName.equals(next.packageName)||next.versionCode<=self.versionCode||next.versionCode!=pkg.getInt("code")||next.signatures==null||next.signatures.length!=1||!java.util.Arrays.equals(self.signatures,next.signatures))throw new IOException();
                    runOnUiThread(()->{
                        if(!unlocked)return;
                        try{
                            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(ApkProvider.URI,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                            progress("Подтвердите установку в Android.");
                        }catch(Exception e){progress("Не удалось открыть установщик.");}
                    });
                }catch(Exception e){progress("Не удалось проверить обновление.");}finally{executionTicket=null;}
            });}catch(RejectedExecutionException e){progress("Очередь занята. Загрузка не начата.");}
        }

        private void answer(int id,String reply) {
            final String safe=JSONObject.quote(reply);
            runOnUiThread(()->{if(!isDestroyed()&&web!=null)web.evaluateJavascript("window.answer("+id+","+safe+")",null);});
        }
        @JavascriptInterface public void request(int id,String value){
            final String raw;
            final RequestQueuePolicy.Ticket ticket;
            try{
                if(value==null||value.length()>30000)throw new NotSent();
                JSONObject msg=new JSONObject(value);
                long timeout=msg.optLong("_queueTimeoutMs",RequestQueuePolicy.DEFAULT_MS);
                msg.remove("_queueTimeoutMs"); // local scheduling metadata is never signed or sent to the server
                String method=msg.optString("method","GET");
                if(!method.matches("GET|POST|PUT|PATCH|DELETE"))throw new NotSent();
                raw=msg.toString();
                ticket=RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),timeout,requestEpoch,"GET".equals(method));
            }catch(Exception e){answer(id,localError("NOT_SENT","Запрос не отправлен: неверные параметры."));return;}
            try{
                queue.execute(()->{
                    String reply;
                    executionTicket=ticket;
                    try{
                        guardBeforeSend();
                        Object response=execute(raw);
                        reply=response.toString();
                        syncCalendar(raw,response);
                    }catch(NotSent e){
                        reply=localError("NOT_SENT","Запрос не отправлен: истекло ожидание очереди или экран закрыт.");
                    }catch(Exception e){
                        reply=ticket.read?localError("READ_FAILED","Нет ответа от сервера."):
                              localError("WRITE_UNKNOWN","Результат записи не подтверждён.");
                    }finally{executionTicket=null;}
                    answer(id,reply);
                });
            }catch(RejectedExecutionException e){answer(id,localError("NOT_SENT","Очередь занята. Запрос не отправлен."));}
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
