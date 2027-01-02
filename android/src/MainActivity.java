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
    static final String ALIAS="owner-v1";
    private volatile long eventAccess;
    private volatile String eventTarget="";
    private static final int EVENT_PERMISSION=44;
    private final ExecutorService queue=new ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<Runnable>(RequestQueuePolicy.CAPACITY),new ThreadPoolExecutor.AbortPolicy());
    // An optional read must never hold up the owner's serial action queue.
    // No pending work is kept here. A second simultaneous read is refused.
    private final ExecutorService summaryReader=new ThreadPoolExecutor(0,1,15L,TimeUnit.SECONDS,
            new SynchronousQueue<Runnable>(),new ThreadPoolExecutor.AbortPolicy());
    // A socket timeout applies to one read only. The existing one-slot owner
    // reader watches passport and native collector discovery/status connections.
    private final ScheduledThreadPoolExecutor passportWatch=new ScheduledThreadPoolExecutor(1);
    private volatile HttpsURLConnection passportConnection;
    private volatile long requestEpoch=0;
    // Only the main thread publishes a usable bridge generation. A single
    // volatile capture cannot see a future epoch during a closed→open transition.
    private volatile long publishedBridgeEpoch=EntryVisibilityPolicy.CLOSED_BRIDGE_EPOCH;
    private void closeBridgeGate(){
        repair.clearEvidence();roles.clearShowing();collector.clearPresentation();
        if(EntryVisibilityPolicy.bridgePublished(publishedBridgeEpoch)){
            publishedBridgeEpoch=EntryVisibilityPolicy.CLOSED_BRIDGE_EPOCH;requestEpoch++;
            final HttpsURLConnection pending=passportConnection;
            if(pending!=null)try{passportWatch.execute(pending::disconnect);}
            catch(RejectedExecutionException ignored){} // already tearing down
        }
    }
    private void openBridgeGate(){
        if(!EntryVisibilityPolicy.bridgePublished(publishedBridgeEpoch)){
            requestEpoch++;publishedBridgeEpoch=requestEpoch;
        }
    }
    private boolean bridgeAllowed(long epoch){
        long current=requestEpoch;
        boolean owner=unlocked;
        long published=publishedBridgeEpoch; // final volatile observation of the gate
        return EntryVisibilityPolicy.bridgeAllowed(epoch,current,published,owner);
    }
    private boolean bridgeAllowedOnMain(long epoch){
        return bridgeAllowed(epoch)&&presentationReady();
    }
    // Each worker owns its own guard and clears it even on a failed request.
    private final ThreadLocal<RequestQueuePolicy.Ticket> executionTicket=new ThreadLocal<>();
    private static final class NotSent extends IOException {}
    private void guardBeforeSend() throws NotSent {
        ServiceRepair.Plan plan=repairDispatch.get();
        if(plan!=null){
            try{
                if(!plan.fresh()||!repair.registryClear()||!new ServiceRepair.Link(plan).matches(ServiceRepair.Link.load(prefs())))throw new NotSent();
            }catch(Exception e){throw new NotSent();}
        }
        RoleApproval.Call role=roleDispatch.get();
        if(role!=null){try{role.guard(prefs(),roles.mutationsClear());}catch(Exception e){throw new NotSent();}}
        CollectorPilot.Call pilot=collectorDispatch.get();
        if(pilot!=null){try{pilot.guard(prefs(),collector.mutationsClear());}catch(Exception e){throw new NotSent();}}
        RequestQueuePolicy.Ticket ticket=executionTicket.get();
        if(ticket==null||!ticket.canStart(SystemClock.elapsedRealtime(),requestEpoch,bridgeAllowed(ticket.epoch)))
            throw new NotSent();
    }
    /** One exact read-only topology family; variants are never signed or queued. */
    private static boolean checkTopologyRead(JSONObject msg)throws NotSent{
        String op=msg.optString("op");
        if(!op.toLowerCase(java.util.Locale.ROOT).contains("networktopology"))return false;
        if(!"networkTopology".equals(op)||!(msg.opt("op") instanceof String)||
                !"GET".equals(msg.opt("method"))||msg.length()!=3||msg.opt("body")!=JSONObject.NULL)
            throw new NotSent();
        return true;
    }
    private long guardPassportRead() throws IOException {
        RequestQueuePolicy.Ticket ticket=executionTicket.get();
        long left=ticket==null?0:ticket.passportRemaining(SystemClock.elapsedRealtime(),
                requestEpoch,bridgeAllowed(ticket.epoch));
        if(left<=0)throw new IOException();
        return left;
    }
    private static String localError(String code,String text){
        return "{\"code\":"+JSONObject.quote(code)+",\"error\":"+JSONObject.quote(text)+"}";
    }
    private WebView web;
    private String pending="";
    private volatile boolean unlocked=false;
    private long softFocusLostAt=0;
    private int legacyRequestCode=-1;
    private long legacyRequestGeneration=-1;
    private final Handler entryHandler=new Handler(Looper.getMainLooper());
    private final Runnable softFocusExpiry=()->expireSoftFocus();
    private long background=0;
    private boolean verifying=false;
    // Ephemeral UI state only. Never persist an authentication result.
    private boolean resumed,credentialInFlight,grantOnResume,manualRetry;
    // A resumed activity can still be a live Overview preview. On API29+ the
    // top-resumed owner is a distinct lifecycle signal; window focus can change
    // earlier (including while an app-owned popup is open).
    private boolean topResumed=Build.VERSION.SDK_INT<29,windowFocused;
    private long grantAt,generation;
    private CancellationSignal challenge;
    private LinearLayout curtain,curtainCard;
    private TextView curtainStatus;
    private Button retryAuth,securitySettings;
    private int normalTop,normalBottom,protectedTop;

    private void readLink(Intent i){
        Uri u=i.getData();
        if(u!=null&&BuildValues.LINK_SCHEME.equals(u.getScheme())&&"observer".equals(u.getHost())&&
                u.getPath()!=null&&u.getPath().matches("/[1-9][0-9]{0,11}")){
            eventTarget="observer-"+u.getPath().substring(1);pending="#diagnostics/events";return;
        }
        if(u!=null&&BuildValues.LINK_SCHEME.equals(u.getScheme())&&"events".equals(u.getHost())&&
                u.getPath()!=null&&u.getPath().matches("/[1-9][0-9]{0,15}")){
            // Navigation only. Opening a link never marks an item as read.
            eventTarget=u.getPath().substring(1);
            pending="#diagnostics/events";return;
        }
        if(u!=null && BuildValues.LINK_SCHEME.equals(u.getScheme()) && "node".equals(u.getHost()) &&
           u.getPath()!=null && u.getPath().matches("/[a-f0-9-]{36}")) pending="#node"+u.getPath();
        else if(u!=null && BuildValues.LINK_SCHEME.equals(u.getScheme()) && "expenses".equals(u.getHost()))pending="#expenses";
    }
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        applyProtectionFlags(prefs().getBoolean("lock",true));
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
        web.setAlpha(0f);web.setVisibility(View.INVISIBLE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        root.addView(web);makeCurtain(root);palette(prefs().getString("theme","taiga"));
    }
    private boolean presentationReady(){
        return web!=null&&curtain!=null&&!isFinishing()&&!isDestroyed()&&
            EntryVisibilityPolicy.ready(Build.VERSION.SDK_INT,resumed,topResumed,windowFocused);
    }
    private void applyProtectionFlags(boolean protect){
        // Android13+ has a separate Recents snapshot control; normal screenshots
        // in the actual focused app remain available. Older releases require the
        // secure-window flag for reliable exclusion of a protected task snapshot.
        if(Build.VERSION.SDK_INT>=33){
            setRecentsScreenshotEnabled(!protect);
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }else if(EntryVisibilityPolicy.useLegacySecure(Build.VERSION.SDK_INT,protect)){
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }
    private void show(){
        // A real credential callback is not permission to draw into an unfocused
        // task/Overview surface. Deferred grants are processed on owner return.
        if(!presentationReady())return;
        unlocked=true;manualRetry=false;background=0;grantOnResume=false;clearSoftFocusLoss();
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        web.setVisibility(View.VISIBLE);web.setAlpha(1f);curtain.setVisibility(View.GONE);
        getWindow().setStatusBarColor(normalTop);getWindow().setNavigationBarColor(normalBottom);
        openBridgeGate();
        if(repair.showing!=null||roles.showing!=null||collector.showing!=null)web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        repair.resumedOwner();roles.resumedOwner();collector.resumedOwner();
        if(web.getUrl()!=null)notifyEntryLockChanged();
        if(web.getUrl()==null)web.loadUrl(HOME+pending);
        else if(!pending.isEmpty())web.evaluateJavascript("location.hash="+JSONObject.quote(pending),null);
        pending="";
    }
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);repair.abandon();roles.abandon();collector.abandon();readLink(i);if(unlocked)updatePresentation();}
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    private void makeCurtain(FrameLayout root){
        // All translucent decoration sits ABOVE the opaque theme-owned cover,
        // never above the WebView/account data. This is not a biometric dialog.
        curtain=new LinearLayout(this);curtain.setOrientation(LinearLayout.VERTICAL);
        curtain.setGravity(Gravity.CENTER);curtain.setPadding(dp(20),dp(20),dp(20),dp(20));
        // A visual-only cover must consume taps rather than forward them to a
        // transparent WebView under an app-owned native popup.
        curtain.setClickable(true);
        curtain.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        curtainCard=new LinearLayout(this);curtainCard.setOrientation(LinearLayout.VERTICAL);
        curtainCard.setGravity(Gravity.CENTER);curtainCard.setPadding(dp(20),dp(18),dp(20),dp(18));
        curtainCard.setMinimumWidth(dp(208));curtainCard.setElevation(dp(6));
        android.graphics.drawable.GradientDrawable plate=new android.graphics.drawable.GradientDrawable();
        plate.setCornerRadius(dp(26));plate.setColor(0x20ffffff);plate.setStroke(dp(1),0x30ffffff);
        curtainCard.setBackground(plate);
        curtainStatus=new TextView(this);curtainStatus.setText("Вход защищён");curtainStatus.setTextSize(17);
        curtainStatus.setTypeface(android.graphics.Typeface.create("sans-serif-medium",android.graphics.Typeface.NORMAL));
        curtainStatus.setGravity(Gravity.CENTER);curtainStatus.setTextColor(0xfff6f7fa);curtainStatus.setMaxWidth(dp(288));
        curtainCard.addView(curtainStatus,new LinearLayout.LayoutParams(-1,-2));
        retryAuth=new Button(this);retryAuth.setText("Разблокировать");retryAuth.setAllCaps(false);
        retryAuth.setMinHeight(dp(48));retryAuth.setTextColor(0xfff6f7fa);
        retryAuth.setVisibility(View.GONE);retryAuth.setOnClickListener(v->{manualRetry=false;beginUnlock();});
        LinearLayout.LayoutParams retryParams=new LinearLayout.LayoutParams(-1,-2);retryParams.topMargin=dp(12);
        curtainCard.addView(retryAuth,retryParams);
        securitySettings=new Button(this);securitySettings.setText("Настроить защиту экрана");securitySettings.setAllCaps(false);
        securitySettings.setMinHeight(dp(48));securitySettings.setTextColor(0xfff6f7fa);
        securitySettings.setVisibility(View.GONE);securitySettings.setOnClickListener(v->{
            manualRetry=false;
            try{startActivity(new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS));}
            catch(ActivityNotFoundException e){lockedMessage("Откройте настройки безопасности Android.",false);}
        });
        LinearLayout.LayoutParams securityParams=new LinearLayout.LayoutParams(-1,-2);securityParams.topMargin=dp(6);
        curtainCard.addView(securitySettings,securityParams);
        curtain.addView(curtainCard,new LinearLayout.LayoutParams(-2,-2));
        root.addView(curtain,new FrameLayout.LayoutParams(-1,-1));
    }
    private void refreshCurtainCard(){
        if(curtainCard==null)return;
        // A native challenge is the existing in-flight SystemUI prompt; only
        // suppress our duplicate decorative card, never the opaque cover.
        // On refusal/cancel/error the existing lifecycle clears challenge and
        // coverContent restores the real retry/setup UI. No auth-state writes.
        boolean nativePrompt=verifying&&challenge!=null;
        curtainCard.setVisibility(nativePrompt?View.INVISIBLE:View.VISIBLE);
        curtainCard.setImportantForAccessibility(nativePrompt?View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS:View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }
    private void coverContent(boolean hard){
        if(web==null||curtain==null||isDestroyed())return;
        closeBridgeGate();
        // Alpha + an opaque native curtain cover the live Overview surface as
        // soon as focus is lost. For an app-owned popup, leave its WebView anchor
        // attached (soft cover), but hide account accessibility descendants.
        web.setAlpha(0f);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        if(hard){web.clearFocus();web.setVisibility(View.INVISIBLE);}
        curtain.setVisibility(View.VISIBLE);refreshCurtainCard();
        getWindow().setStatusBarColor(protectedTop);getWindow().setNavigationBarColor(normalBottom);
    }
    private void maskContent(){coverContent(true);}
    private void clearSoftFocusLoss(){
        softFocusLostAt=0;entryHandler.removeCallbacks(softFocusExpiry);
    }
    private void beginSoftFocusLoss(){
        if(softFocusLostAt!=0)return;
        softFocusLostAt=EntryVisibilityPolicy.firstLoss(0,SystemClock.elapsedRealtime());
        entryHandler.postDelayed(softFocusExpiry,EntryVisibilityPolicy.GRACE_MS+1);
    }
    private void expireSoftFocus(){
        if(softFocusLostAt==0||!unlocked||isDestroyed()||isFinishing())return;
        if(!prefs().getBoolean("lock",true)){clearSoftFocusLoss();return;}
        long now=SystemClock.elapsedRealtime();
        if(EntryVisibilityPolicy.softExpired(softFocusLostAt,now)){
            suspendOwnerSession();updatePresentation();
        }else entryHandler.postDelayed(softFocusExpiry,Math.max(1L,EntryVisibilityPolicy.GRACE_MS+1-(now-softFocusLostAt)));
    }
    private void suspendOwnerSession(){
        closeBridgeGate();
        // Preserve the first soft or hard loss, not a later duplicate callback.
        background=EntryVisibilityPolicy.backgroundAfterLoss(background,unlocked,
                EntryVisibilityPolicy.lossTime(softFocusLostAt,SystemClock.elapsedRealtime()));
        clearSoftFocusLoss();
        if(unlocked){unlocked=false;requestEpoch++;}
        maskContent();
    }
    private void notifyEntryLockChanged(){
        if(web!=null&&!isDestroyed()&&presentationReady()&&unlocked)
            web.evaluateJavascript("window.dispatchEvent(new Event('entryLockChanged'))",null);
    }
    private void updatePresentation(){
        if(web==null||curtain==null||isDestroyed()||isFinishing())return;
        boolean protect=prefs().getBoolean("lock",true);
        boolean ready=presentationReady();
        if(!ready)closeBridgeGate();
        if(protect&&EntryVisibilityPolicy.ownerLost(Build.VERSION.SDK_INT,resumed,topResumed)){
            suspendOwnerSession();
        }else if(EntryVisibilityPolicy.mask(protect,Build.VERSION.SDK_INT,resumed,topResumed,windowFocused)){
            // Native public-label select/IME keeps its owner anchor only for
            // the same bounded interval. A sensitive roster picker is app-owned.
            if(unlocked)beginSoftFocusLoss();
            coverContent(!unlocked);
        }
        if(!ready)return;
        if(repair.challengePlan!=null||collector.challengeCard!=null){maskContent();return;}
        if(!protect){
            clearSoftFocusLoss();
            if(verifying||credentialInFlight||grantOnResume)clearChallenge();
            show();return;
        }
        if(EntryVisibilityPolicy.softExpired(softFocusLostAt,SystemClock.elapsedRealtime()))
            suspendOwnerSession();
        else clearSoftFocusLoss();
        long now=SystemClock.elapsedRealtime();
        if(grantOnResume&&!EntryVisibilityPolicy.freshGrant(true,grantAt,now))grantOnResume=false;
        EntryVisibilityPolicy.Next next=EntryVisibilityPolicy.next(true,true,hasCredential(),verifying,unlocked,
                manualRetry,background,grantOnResume,grantAt,now);
        switch(next){
            case SHOW:show();return;
            case CONFIGURE:
                if(unlocked)requestEpoch++;
                unlocked=false;background=0;clearChallenge();
                lockedMessage("Сначала настройте код блокировки телефона.",true);return;
            case AUTHENTICATE:beginUnlock();return;
            default:maskContent();
        }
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
        generation++;verifying=false;credentialInFlight=false;grantOnResume=false;clearLegacyRequest();
        CancellationSignal cancel=challenge;challenge=null;if(cancel!=null)cancel.cancel();
    }
    private void accepted(long id){
        if(!verifying||id!=generation||isFinishing()||isDestroyed())return;
        verifying=false;credentialInFlight=false;challenge=null;manualRetry=false;clearLegacyRequest();
        if(!hasCredential()){grantOnResume=false;updatePresentation();return;}
        // Only a SUCCESS from this current generation creates an ephemeral,
        // short-lived grant. Native prompt focus loss does not cancel it or
        // expose content. The actual owner return consumes it once.
        grantOnResume=true;grantAt=SystemClock.elapsedRealtime();
        updatePresentation();
    }
    private void refused(long id){
        if(!verifying||id!=generation||isFinishing()||isDestroyed())return;
        verifying=false;credentialInFlight=false;challenge=null;grantOnResume=false;clearLegacyRequest();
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
        refreshCurtainCard();
    }
    private void clearLegacyRequest(){legacyRequestCode=-1;legacyRequestGeneration=-1;}
    private int reserveLegacyRequest(){
        // Request codes are never reused in this installation, including after
        // process death/Activity recreation. A failed reservation stays closed.
        int last=prefs().getInt("entry.legacy.request.last",EntryVisibilityPolicy.LEGACY_FIRST-1);
        int next=EntryVisibilityPolicy.nextLegacyRequestCode(last);
        if(next<0||!prefs().edit().putInt("entry.legacy.request.last",next).commit())return -1;
        return next;
    }
    private void beginUnlock(){
        if(!presentationReady()||verifying||unlocked)return;
        maskContent();background=0;
        if(!hasCredential()){lockedMessage("Сначала настройте код блокировки телефона.",true);return;}
        curtainStatus.setText("Вход защищён");retryAuth.setVisibility(View.GONE);securitySettings.setVisibility(View.GONE);
        long id=++generation;verifying=true;
        try{
            if(Build.VERSION.SDK_INT>=30){systemPrompt(id);return;}
            Intent auth=getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("Подтвердите вход",null);
            if(auth!=null){
                int code=reserveLegacyRequest();
                if(code>=0){legacyRequestCode=code;legacyRequestGeneration=id;credentialInFlight=true;
                    startActivityForResult(auth,code);return;}
            }
        }catch(RuntimeException ignored){}
        refused(id);
    }
    @Override protected void onResume(){
        super.onResume();resumed=true;windowFocused=hasWindowFocus();
        if(Build.VERSION.SDK_INT<29)topResumed=true;
        if(BuildValues.ONLINE)PaymentCalendar.refresh(this);
        applyProtectionFlags(prefs().getBoolean("lock",true));
        updatePresentation();
    }
    @Override public void onWindowFocusChanged(boolean hasFocus){
        super.onWindowFocusChanged(hasFocus);
        windowFocused=hasFocus;
        updatePresentation();
    }
    @android.annotation.TargetApi(29)
    @Override public void onTopResumedActivityChanged(boolean isTopResumedActivity){
        super.onTopResumedActivityChanged(isTopResumedActivity);
        topResumed=isTopResumedActivity;
        updatePresentation();
    }
    @Override protected void onPause(){
        resumed=false;windowFocused=false;
        updatePresentation();
        super.onPause();
    }
    @Override protected void onActivityResult(int r,int result,Intent i){
        super.onActivityResult(r,result,i);
        if(repair.result(r,result)||roles.result(r,result)||collector.result(r,result))return;
        if(EntryVisibilityPolicy.legacyResultMatches(verifying,credentialInFlight,
                r,legacyRequestCode,legacyRequestGeneration,generation)){
            long id=legacyRequestGeneration;clearLegacyRequest();
            if(result==RESULT_OK)accepted(id);else refused(id);
        }
    }
    @Override protected void onStop(){
        super.onStop();resumed=false;windowFocused=false;
        if(Build.VERSION.SDK_INT>=29)topResumed=false;
        // A successful current native callback may arrive around the pause/stop
        // transition. Keep only its brief ephemeral grant; never manufacture one
        // from lifecycle state, and never extend a background grace timestamp.
        if(grantOnResume&&!EntryVisibilityPolicy.freshGrant(true,grantAt,SystemClock.elapsedRealtime()))grantOnResume=false;
        closeBridgeGate();
        background=EntryVisibilityPolicy.backgroundAfterLoss(background,unlocked,
                EntryVisibilityPolicy.lossTime(softFocusLostAt,SystemClock.elapsedRealtime()));
        clearSoftFocusLoss();unlocked=false;requestEpoch++;maskContent();
    }
    @Override public void onBackPressed(){if(collector.showing!=null){collector.dismiss("Допуск обновления отменён.");return;}if(roles.showing!=null){roles.dismiss("Допуск роли отменён.");return;}if(repair.showing!=null){repair.dismiss("Запуск отменён.");return;}if(!unlocked){finish();return;}web.evaluateJavascript("window.goBack && window.goBack()",v->{if(!"true".equals(v))finish();});}
    @Override protected void onDestroy(){repair.abandon();roles.abandon();collector.abandon();closeBridgeGate();clearSoftFocusLoss();clearChallenge();requestEpoch++;queue.shutdownNow();summaryReader.shutdownNow();passportWatch.shutdown();web.removeJavascriptInterface("Device");web.destroy();super.onDestroy();}
    private static String base(byte[] data){return Base64.encodeToString(data,Base64.NO_WRAP);}
    private Object execute(String request) throws Exception{
        guardBeforeSend();
        if(!BuildValues.ONLINE) return new JSONObject().put("error",OFFLINE);
        JSONObject msg=new JSONObject(request);
        boolean topology=checkTopologyRead(msg);
        boolean nativeRole=RoleApproval.reserved(msg.optString("op"));
        if(nativeRole&&(roleDispatch.get()==null||!roleDispatch.get().matches(msg)))throw new NotSent();
        boolean nativeCollector=CollectorPilot.reserved(msg.optString("op"));
        if(nativeCollector&&(collectorDispatch.get()==null||!collectorDispatch.get().matches(msg)))throw new NotSent();
        boolean nativeObserver=IndependentEnrollment.reserved(msg.optString("op"));
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(nativeObserver&&(!IndependentEnrollment.exact(msg.optString("op"))||!Boolean.TRUE.equals(observerEnrollmentDispatch.get())||!ks.isKeyEntry(ALIAS)))throw new NotSent();
        if(!ks.containsAlias(ALIAS)){
            if(nativeRole||nativeCollector||topology)throw new NotSent();
            KeyPairGenerator gen=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore");
            gen.initialize(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_SIGN).setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).build());
            gen.generateKeyPair();
        }
        byte[] body=signedPacket(ks,msg);
        HttpsURLConnection c=(HttpsURLConnection)new URL(ENDPOINT).openConnection();
        c.setRequestMethod("POST");c.setDoOutput(true);c.setInstanceFollowRedirects(false);
        boolean passport="serverPassports".equals(msg.optString("op")) || "serviceRepairAvailability".equals(msg.optString("op"));
        // Only the two authenticated, read-only collector operations share the
        // existing absolute optional-reader budget/watch. Execute is a write.
        boolean boundedRead=passport||topology||nativeCollector&&(CollectorPilot.OFFER.equals(msg.optString("op"))||
                CollectorPilot.STATUS.equals(msg.optString("op")));
        boolean summary=passport || topology || "healthSummary".equals(msg.optString("op")) || "recoveryCatalog".equals(msg.optString("op")) || "paymentReview".equals(msg.optString("op"));
        boolean nativeRepair=ServiceRepair.reserved(msg.optString("op"))||nativeRole||nativeCollector;
        if(ServiceRepair.EXECUTE.equals(msg.optString("op"))&&repairDispatch.get()==null)throw new NotSent();
        c.setConnectTimeout(summary?3500:nativeObserver||nativeCollector?5000:8000);c.setReadTimeout(summary?6000:nativeObserver||nativeCollector?10000:20000);
        c.setRequestProperty("Content-Type","application/json");
        c.setFixedLengthStreamingMode(body.length);
        ScheduledFuture<?> deadline=null;
        try{
            if(boundedRead){
                passportConnection=c;
                deadline=passportWatch.schedule(c::disconnect,guardPassportRead(),TimeUnit.MILLISECONDS);
            }
            guardBeforeSend();
            checkArchive(msg);
            try(OutputStream out=c.getOutputStream()){
                guardBeforeSend();
                checkArchive(msg);
                if(boundedRead)guardPassportRead();
                out.write(body);
            }
            if(boundedRead)guardPassportRead();
            int code=c.getResponseCode();
            if(boundedRead)guardPassportRead();
            try(InputStream in=code>=400?c.getErrorStream():c.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream()){
                byte[] buf=new byte[4096];int n;
                int limit=nativeObserver?16384:nativeRepair?4096:passport?131072:summary?65536:2000000;
                for(;;){
                    if(boundedRead)guardPassportRead();
                    n=in.read(buf);
                    if(boundedRead)guardPassportRead();
                    if(n==-1)break;
                    if(n>limit-data.size())throw new IOException();
                    data.write(buf,0,n);
                }
                if(boundedRead)guardPassportRead();
                if((summary||nativeRepair||nativeObserver) && (code!=200||!bridgeAllowed(executionTicket.get().epoch)))throw new IOException();
                // Preserve the complete document for the strict parser in the broker.
                if(passport||nativeRepair)return StandardCharsets.UTF_8.newDecoder()
                    .decode(java.nio.ByteBuffer.wrap(data.toByteArray())).toString();
                if(topology){
                    JSONTokener parsed=new JSONTokener(StandardCharsets.UTF_8.newDecoder()
                            .decode(java.nio.ByteBuffer.wrap(data.toByteArray())).toString());
                    Object value=parsed.nextValue();
                    if(!(value instanceof JSONObject)||parsed.nextClean()!=0)throw new IOException();
                    return value;
                }
                return new JSONTokener(data.toString("UTF-8")).nextValue();
            }
        }finally{
            if(boundedRead){
                passportConnection=null;
                if(deadline!=null)deadline.cancel(false);
            }
            c.disconnect();
        }
    }
    static byte[] signedPacket(KeyStore ks,JSONObject msg)throws Exception{
        msg.put("nonce",UUID.randomUUID().toString()).put("ts",System.currentTimeMillis()/1000);
        byte[] raw=msg.toString().getBytes(StandardCharsets.UTF_8);
        Signature sig=Signature.getInstance("SHA256withECDSA");
        sig.initSign((PrivateKey)ks.getKey(ALIAS,null));sig.update(raw);
        JSONObject packet=new JSONObject().put("key",base(ks.getCertificate(ALIAS).getPublicKey().getEncoded())).put("message",base(raw)).put("signature",base(sig.sign()));
        return packet.toString().getBytes(StandardCharsets.UTF_8);
    }
    private SharedPreferences prefs(){return getSharedPreferences("settings",MODE_PRIVATE);}
    private static int blendVisualColor(int a,int b,float weight){
        return Color.rgb(Math.round(Color.red(a)*weight+Color.red(b)*(1f-weight)),
            Math.round(Color.green(a)*weight+Color.green(b)*(1f-weight)),
            Math.round(Color.blue(a)*weight+Color.blue(b)*(1f-weight)));
    }
    private static int visualTint(int color,int alpha){
        return Color.argb(alpha,Color.red(color),Color.green(color),Color.blue(color));
    }
    private android.graphics.drawable.Drawable protectedBackdrop(int top,int centre,int bottom){
        // Base is unconditionally opaque. The soft light is a separate alpha
        // layer over that SAFE base; it does not sample/blur the hidden WebView.
        android.graphics.drawable.GradientDrawable base=new android.graphics.drawable.GradientDrawable(
            android.graphics.drawable.GradientDrawable.Orientation.TL_BR,
            new int[]{protectedTop,blendVisualColor(centre,bottom,0.76f),bottom});
        int light=blendVisualColor(top,Color.WHITE,0.72f);
        android.graphics.drawable.GradientDrawable glow=new android.graphics.drawable.GradientDrawable(
            android.graphics.drawable.GradientDrawable.Orientation.TL_BR,new int[]{visualTint(light,36),Color.TRANSPARENT});
        glow.setGradientType(android.graphics.drawable.GradientDrawable.RADIAL_GRADIENT);
        glow.setGradientCenter(0.18f,0.08f);
        android.util.DisplayMetrics metrics=getResources().getDisplayMetrics();
        glow.setGradientRadius(Math.max((float)dp(240),Math.min(metrics.widthPixels,metrics.heightPixels)*0.82f));
        return new android.graphics.drawable.LayerDrawable(new android.graphics.drawable.Drawable[]{base,glow});
    }
    private void palette(String v){
        int c=Color.parseColor(v.equals("tide")?"#0f1a33":v.equals("iris")?"#211921":v.equals("stone")?"#15181f":"#0e1e25");
        int top=Color.parseColor(v.equals("tide")?"#0f4388":v.equals("iris")?"#603215":v.equals("stone")?"#273546":"#08462e");
        int centre=Color.parseColor(v.equals("tide")?"#0e2a57":v.equals("iris")?"#3a231b":v.equals("stone")?"#19202a":"#092f27");
        web.setBackgroundColor(Color.TRANSPARENT);((View)web.getParent()).setBackground(new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TL_BR,new int[]{top,centre,c}));
        normalTop=top;normalBottom=c;
        if(curtain!=null){
            protectedTop=blendVisualColor(top,c,0.52f);
            curtain.setBackground(protectedBackdrop(top,centre,c));
            if(curtainCard!=null){
                int highlight=blendVisualColor(top,Color.WHITE,0.72f);
                android.graphics.drawable.GradientDrawable glass=new android.graphics.drawable.GradientDrawable(
                    android.graphics.drawable.GradientDrawable.Orientation.TL_BR,
                    new int[]{visualTint(highlight,42),visualTint(blendVisualColor(centre,Color.WHITE,0.88f),22)});
                glass.setCornerRadius(dp(26));
                glass.setStroke(dp(1),visualTint(blendVisualColor(top,Color.WHITE,0.55f),49));
                curtainCard.setBackground(glass);
            }
            if(retryAuth!=null)retryAuth.setBackgroundTintList(android.content.res.ColorStateList.valueOf(blendVisualColor(top,c,0.80f)));
            if(securitySettings!=null)securitySettings.setBackgroundTintList(android.content.res.ColorStateList.valueOf(blendVisualColor(centre,c,0.80f)));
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
        if(code==EVENT_PERMISSION){notifyEntryLockChanged();return;}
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
    private final ThreadLocal<ArchiveFence.Grant> archiveDispatch=new ThreadLocal<>();
    private void checkArchive(JSONObject msg) throws NotSent {
        if("vpsArchiveEnrollment".equals(msg.optString("op")) &&
                !archives().current(archiveDispatch.get(),msg.optJSONObject("body")))throw new NotSent();
    }
    private ArchiveFence archives(){return new ArchiveFence(getNoBackupFilesDir());}
    private final RepairFlow repair=new RepairFlow();
    private final RoleFlow roles=new RoleFlow();
    private final CollectorFlow collector=new CollectorFlow();
    private interface RepairResponse { void accept(String text); }

    /**
     * Fresh, single-use intent. Only this native state machine owns the executable
     * request. The WebView can ask to inspect one row or refresh a stored status.
     */
    private final class RepairFlow {
        private ServiceRepair.Evidence evidence;
        private ServiceRepair.Plan showing,challengePlan,approved;
        private int credentialCode=-1;
        private long approvalTime;
        private ScrollView sheet;
        private volatile boolean busy;
        private volatile String notice="";
        private final Runnable expire=()->{
            if(showing!=null){
                if(showing.fresh())tick();
                else dismiss("Срок плана истёк. Проверьте остановку ещё раз.");
            }
        };
        private void tick(){entryHandler.postDelayed(expire,500);}
        private boolean onServers(){return (HOME+"#servers").equals(web.getUrl());}
        private void changed(){
            if(bridgeAllowedOnMain(publishedBridgeEpoch))
                web.evaluateJavascript("window.dispatchEvent(new Event('repairStateChanged'))",null);
        }
        private void finished(String message){busy=false;notice=message;changed();}
        private void clearEvidence(){
            evidence=null;
            if(showing!=null)dismiss("Подтверждение закрыто. Сверьте остановку повторно.");
        }
        private void abandon(){
            clearEvidence();approved=null;challengePlan=null;credentialCode=-1;
        }
        private void observed(String text){
            evidence=null;
            if(!onServers()||busy||showing!=null||challengePlan!=null||approved!=null)return;
            try{evidence=new ServiceRepair.Evidence(text);}catch(Exception ignored){}
        }
        private String visibleState(){
            try{
                ServiceRepair.Link saved=ServiceRepair.Link.load(prefs());
                JSONObject view=new JSONObject().put("busy",busy).put("notice",notice);
                if(saved!=null)view.put("ref",saved.id.substring(0,12)).put("status",saved.status).put("at",saved.at);
                return view.toString();
            }catch(Exception e){return "!";}
        }
        private boolean registryClear(){
            return prefs().getString(OperationHistory.REGISTRY,"").isEmpty()&&!roles.blocksOtherMutations()&&!collector.blocksOtherMutations();
        }
        private void prepare(String row,String revision,long passport){
            if(busy||showing!=null||challengePlan!=null||approved!=null||!onServers())return;
            final ServiceRepair.Evidence proof=evidence;
            evidence=null;
            try{
                if(!hasCredential()){finished("Для запуска требуется системная защита телефона.");return;}
                if(!registryClear()||ServiceRepair.Link.load(prefs())!=null){
                    finished("Сначала сверьте незавершённое действие.");return;
                }
                if(proof==null||!proof.fresh()||!proof.row.equals(row)||!proof.revision.equals(revision)||proof.passport!=passport){
                    finished("Нет свежей проверки для этой ноды.");return;
                }
                busy=true;notice="Запрашиваем план запуска…";changed();
                post(ServiceRepair.PREPARE,proof.request(),null,raw->{
                    try{
                        ServiceRepair.Plan plan=new ServiceRepair.Plan(raw,proof);
                        if(!onServers()||!registryClear()||ServiceRepair.Link.load(prefs())!=null)
                            throw new IOException();
                        present(plan);
                    }catch(Exception e){finished("План запуска не подтверждён. Служба не запускалась.");}
                });
            }catch(Exception e){finished("Не удалось проверить сохранённые действия.");}
        }
        private TextView line(LinearLayout content,String text,int size){
            TextView label=new TextView(MainActivity.this);
            label.setText(text);label.setTextSize(size);label.setTextColor(0xffeff2fa);
            label.setPadding(0,dp(8),0,dp(8));
            content.addView(label,new LinearLayout.LayoutParams(-1,-2));return label;
        }
        private Button action(LinearLayout content,String text){
            Button button=new Button(MainActivity.this);
            button.setText(text);button.setAllCaps(false);button.setMinHeight(dp(52));
            button.setFilterTouchesWhenObscured(true);
            content.addView(button,new LinearLayout.LayoutParams(-1,-2));return button;
        }
        private void present(ServiceRepair.Plan plan){
            showing=plan;busy=false;notice="";
            FrameLayout root=(FrameLayout)web.getParent();
            sheet=new ScrollView(MainActivity.this);
            sheet.setFillViewport(true);sheet.setBackgroundColor(protectedTop);
            sheet.setClickable(true);sheet.setFilterTouchesWhenObscured(true);
            LinearLayout content=new LinearLayout(MainActivity.this);
            content.setOrientation(LinearLayout.VERTICAL);content.setGravity(Gravity.CENTER_VERTICAL);
            content.setPadding(dp(24),dp(28),dp(24),dp(28));
            line(content,"Подтверждение запуска",23);
            line(content,"Роль · VPN на тестовой ноде",17);
            line(content,"ID объекта · "+plan.evidence.row,14).setTypeface(android.graphics.Typeface.MONOSPACE);
            line(content,"Один запуск остановленной службы. При восстановлении через эту ноду снова может пойти трафик. Автоповтора нет.",16);
            line(content,"Сеть, DNS, другие ноды и аренда не меняются. Автоматический откат не гарантирован.",15);
            String until=android.text.format.DateFormat.format("HH:mm:ss",plan.deadline()*1000).toString();
            line(content,"План "+plan.hash.substring(0,12)+" · до "+until,14);
            action(content,"Подтвердить в Android").setOnClickListener(v->authenticate(plan));
            action(content,"Отмена").setOnClickListener(v->dismiss("Запуск отменён."));
            sheet.addView(content,new ScrollView.LayoutParams(-1,-2));
            web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            root.addView(sheet,root.indexOfChild(curtain),new FrameLayout.LayoutParams(-1,-1));
            sheet.requestFocus();tick();
        }
        private void dismiss(String message){
            showing=null;entryHandler.removeCallbacks(expire);
            if(sheet!=null&&sheet.getParent()!=null)((ViewGroup)sheet.getParent()).removeView(sheet);
            sheet=null;
            if(bridgeAllowedOnMain(publishedBridgeEpoch))web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            finished(message);
        }
        private void authenticate(ServiceRepair.Plan plan){
            if(showing!=plan||!plan.fresh()||!bridgeAllowedOnMain(publishedBridgeEpoch)||!onServers()){
                dismiss("План больше не действует.");return;
            }
            try{
                if(!hasCredential()||!registryClear()||ServiceRepair.Link.load(prefs())!=null)throw new IOException();
                Intent auth=getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent(
                    "Подтвердите запуск VPN","Нода "+plan.evidence.row.substring(0,12)+" · план "+plan.hash.substring(0,12));
                if(auth==null)throw new IOException();
                int code=reserveLegacyRequest();
                if(code<0)throw new IOException();
                dismiss("");
                credentialCode=code;challengePlan=plan;
                maskContent();
                startActivityForResult(auth,code);
            }catch(Exception e){
                challengePlan=null;credentialCode=-1;
                dismiss("Системное подтверждение недоступно.");updatePresentation();
            }
        }
        private boolean result(int code,int outcome){
            if(challengePlan==null||credentialCode!=code)return false;
            ServiceRepair.Plan plan=challengePlan;
            challengePlan=null;credentialCode=-1;
            if(outcome==RESULT_OK&&plan.fresh()&&hasCredential()&&onServers()&&!isFinishing()&&!isDestroyed()){
                approved=plan;approvalTime=SystemClock.elapsedRealtime();
                grantOnResume=true;grantAt=approvalTime;
            }else notice="Запуск не подтверждён. Повтор не выполнялся.";
            updatePresentation();
            return true;
        }
        private void resumedOwner(){
            ServiceRepair.Plan plan=approved;
            if(plan==null)return;
            try{
                final ServiceRepair.Link link;
                final JSONObject body;
                synchronized(OperationHistory.class){
                    if(approved!=plan)throw new IOException();
                    approved=null;
                    if(busy||!onServers()||!pending.isEmpty()||!hasCredential()||!registryClear()||
                       !EntryVisibilityPolicy.freshGrant(true,approvalTime,SystemClock.elapsedRealtime())||!plan.fresh())
                        throw new IOException();
                    link=new ServiceRepair.Link(plan);
                    body=plan.execution();
                    if(!link.save(prefs(),true))throw new IOException();
                }
                busy=true;notice="Запуск подтверждён. Проверяем результат…";changed();
                post(ServiceRepair.EXECUTE,body,plan,raw->received(link,raw,ServiceRepair.EXECUTE));
            }catch(Exception e){finished("Запрос запуска не отправлен. Проверьте состояние операции.");}
        }
        private void refresh(){
            if(busy||showing!=null||challengePlan!=null||approved!=null)return;
            try{
                ServiceRepair.Link saved=ServiceRepair.Link.load(prefs());
                if(saved==null){changed();return;}
                busy=true;notice="Уточняем результат без повторного запуска…";changed();
                query(saved,ServiceRepair.STATUS);
            }catch(Exception e){finished("Сохранённая ссылка не подтверждена. Запуск заблокирован.");}
        }
        private void query(ServiceRepair.Link link,String op)throws Exception{
            post(op,link.query(),null,raw->received(link,raw,op));
        }
        private void received(ServiceRepair.Link sent,String raw,String op){
            try{
                ServiceRepair.Link next=null;
                try{next=sent.result(raw);}catch(Exception failed){
                    if(ServiceRepair.EXECUTE.equals(op)){query(sent,ServiceRepair.STATUS);return;}
                    if(ServiceRepair.STATUS.equals(op)){query(sent,ServiceRepair.RECOVER);return;}
                }
                if(next==null||!next.save(prefs(),false))throw new IOException();
                if(ServiceRepair.terminal(next.status)){
                    finished("COMMITTED".equals(next.status)?"CONTROL подтвердил восстановление VPN.":
                             "ROLLED_BACK".equals(next.status)?"CONTROL подтвердил возврат службы.":"CONTROL отклонил запуск.");
                    return;
                }
                if(!"HOLD".equals(next.status)&&!ServiceRepair.RECOVER.equals(op)){
                    query(next,ServiceRepair.EXECUTE.equals(op)?ServiceRepair.STATUS:ServiceRepair.RECOVER);
                    return;
                }
                finished("Результат ещё не подтверждён. Новый запуск заблокирован.");
            }catch(Exception e){finished("Нет подтверждения результата. Проверьте состояние без повторного запуска.");}
        }
        private void post(String op,JSONObject body,ServiceRepair.Plan plan,RepairResponse callback)throws Exception{
            final long epoch=publishedBridgeEpoch;
            if(!bridgeAllowedOnMain(epoch))throw new IOException();
            final String payload=new JSONObject().put("op",op).put("method","POST").put("body",body).toString();
            final RequestQueuePolicy.Ticket ticket=RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),
                    RequestQueuePolicy.DEFAULT_MS,epoch,false);
            queue.execute(()->{
                String data=null;
                executionTicket.set(ticket);
                if(plan!=null)repairDispatch.set(plan);
                try{
                    guardBeforeSend();
                    data=execute(payload).toString();
                }catch(Exception ignored){}finally{repairDispatch.remove();executionTicket.remove();}
                final String reply=data;
                runOnUiThread(()->{
                    if(!bridgeAllowedOnMain(epoch)){
                        finished(plan!=null||!ServiceRepair.PREPARE.equals(op)?
                            "Сверьте состояние после входа. Повторного запуска не будет.":"Подтверждение закрыто.");
                    }else callback.accept(reply);
                });
            });
        }
    }

    private final class RoleFlow {
        private volatile RoleApproval.Card showing,challengeCard,approved;
        private volatile RoleApproval.Status last;
        private int credentialCode=-1;
        private long approvalTime;
        private ScrollView sheet;
        private volatile boolean busy;
        private volatile String notice="";
        private final Runnable expire=()->{
            if(showing!=null){
                if(showing.fresh())tick();
                else dismiss("Срок допуска роли истёк. Действия не отправлены.");
            }
        };
        private void tick(){entryHandler.postDelayed(expire,500);}
        private boolean onTarget(String prep){
            return RoleApproval.preparation(prep)&&!"new".equals(prep)&&(HOME+"#servers/"+prep).equals(web.getUrl());
        }
        private boolean onServersPage(){
            String url=web.getUrl(),prefix=HOME+"#servers/";
            return (HOME+"#servers").equals(url)||url!=null&&url.startsWith(prefix)&&RoleApproval.preparation(url.substring(prefix.length()));
        }
        private boolean blocksOtherMutations(){
            return busy||showing!=null||challengeCard!=null||approved!=null||prefs().contains(RoleApproval.PENDING);
        }
        private boolean mutationsClear(){
            try{
                return prefs().getString(OperationHistory.REGISTRY,"").isEmpty()&&!collector.blocksOtherMutations()&&!repair.busy
                    &&repair.showing==null&&repair.challengePlan==null&&repair.approved==null
                    &&ServiceRepair.Link.load(prefs())==null;
            }catch(Exception e){return false;}
        }
        private void changed(){
            if(bridgeAllowedOnMain(publishedBridgeEpoch))
                web.evaluateJavascript("window.dispatchEvent(new Event('roleApprovalChanged'))",null);
        }
        private void finished(String text){busy=false;notice=text;changed();}
        private void clearShowing(){
            if(showing!=null)dismiss("Подтверждение роли закрыто. Действие не отправлено.");
        }
        private void abandon(){clearShowing();challengeCard=null;approved=null;credentialCode=-1;}
        private String visibleState(){
            try{
                RoleApproval.Link saved=RoleApproval.Link.load(prefs());
                JSONObject view=new JSONObject().put("busy",busy).put("notice",notice).put("pending",saved!=null);
                if(saved!=null){
                    view.put("ref",saved.id.substring(0,12));
                    RoleApproval.Status result=last;
                    if(result!=null&&saved.matches(result.link))
                        view.put("approvalStatus",result.approval).put("operationStatus",result.operation)
                            .put("verified",result.verified());
                    else view.put("operationStatus","UNRESOLVED").put("verified",false);
                }
                return view.toString();
            }catch(Exception e){return "!";}
        }
        private void inspect(String prep){
            if(busy||showing!=null||challengeCard!=null||approved!=null||!onTarget(prep))return;
            try{
                if(!hasCredential()||!mutationsClear()||RoleApproval.Link.load(prefs())!=null){
                    finished("Сначала сверьте незавершённое действие и системную защиту.");return;
                }
                busy=true;last=null;notice="Запрашиваем отдельный допуск роли…";changed();
                post(RoleApproval.Call.offer(prep),raw->{
                    try{
                        RoleApproval.Card card=new RoleApproval.Card(raw,prep);
                        if(!onTarget(prep)||!mutationsClear()||RoleApproval.Link.load(prefs())!=null)throw new IOException();
                        if(card.offered())present(card);
                        else{
                            RoleApproval.Link link=new RoleApproval.Link(card);
                            synchronized(OperationHistory.class){
                                if(!onTarget(prep)||!mutationsClear()||RoleApproval.Link.load(prefs())!=null||
                                   !link.saveNew(prefs()))throw new IOException();
                            }
                            // Already accepted consent is not a new confirmation.
                            query(link);
                        }
                    }catch(Exception ignored){finished("Допуск роли недоступен. Подготовка VPS не изменена.");}
                });
            }catch(Exception ignored){finished("Не удалось получить отдельный допуск роли.");}
        }
        private void present(RoleApproval.Card card){
            showing=card;busy=false;notice="";
            FrameLayout root=(FrameLayout)web.getParent();
            sheet=new ScrollView(MainActivity.this);
            sheet.setFillViewport(true);sheet.setBackgroundColor(protectedTop);
            sheet.setClickable(true);sheet.setFilterTouchesWhenObscured(true);
            LinearLayout content=new LinearLayout(MainActivity.this);
            content.setOrientation(LinearLayout.VERTICAL);content.setGravity(Gravity.CENTER_VERTICAL);
            content.setPadding(dp(24),dp(28),dp(24),dp(28));
            boolean install="install".equals(card.intent);
            repair.line(content,install?"Допуск установки роли":"Допуск отвязки роли",23);
            repair.line(content,"Пассивный MONITOR · "+card.host,17);
            repair.line(content,"Отпечаток хоста\n"+card.fingerprint,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"Ревизия источника\n"+card.revision,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"SHA-256 источника\n"+card.source,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,install?"Установка, регистрация и проверка этой роли. Это отдельное согласие, не подготовка VPS.":"Отзыв допуска, остановка и отвязка только этой роли. VPS у хостера не удаляется.",16);
            repair.line(content,"Согласие не подтверждает результат операции. Повтор записи автоматически не выполняется.",15);
            String until=android.text.format.DateFormat.format("HH:mm:ss",card.expires*1000).toString();
            repair.line(content,"План "+card.hash+"\nДо "+until,13);
            repair.action(content,"Подтвердить в Android").setOnClickListener(v->authenticate(card));
            repair.action(content,"Отмена").setOnClickListener(v->dismiss("Допуск роли отменён."));
            sheet.addView(content,new ScrollView.LayoutParams(-1,-2));
            web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            root.addView(sheet,root.indexOfChild(curtain),new FrameLayout.LayoutParams(-1,-1));
            sheet.requestFocus();tick();
        }
        private void dismiss(String text){
            showing=null;entryHandler.removeCallbacks(expire);
            if(sheet!=null&&sheet.getParent()!=null)((ViewGroup)sheet.getParent()).removeView(sheet);
            sheet=null;
            if(bridgeAllowedOnMain(publishedBridgeEpoch)&&repair.showing==null)
                web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            finished(text);
        }
        private void authenticate(RoleApproval.Card card){
            if(showing!=card||!card.fresh()||!bridgeAllowedOnMain(publishedBridgeEpoch)||!onTarget(card.prep)){
                dismiss("План роли больше не действует.");return;
            }
            try{
                if(!hasCredential()||!mutationsClear()||RoleApproval.Link.load(prefs())!=null)throw new IOException();
                Intent auth=getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent(
                    "Подтвердите допуск роли",card.host+" · план "+card.hash.substring(0,12));
                if(auth==null)throw new IOException();
                int code=reserveLegacyRequest();if(code<0)throw new IOException();
                dismiss("");credentialCode=code;challengeCard=card;
                maskContent();startActivityForResult(auth,code);
            }catch(Exception e){
                challengeCard=null;credentialCode=-1;dismiss("Системное подтверждение недоступно.");updatePresentation();
            }
        }
        private boolean result(int code,int outcome){
            if(challengeCard==null||credentialCode!=code)return false;
            RoleApproval.Card card=challengeCard;challengeCard=null;credentialCode=-1;
            if(outcome==RESULT_OK&&card.fresh()&&hasCredential()&&onTarget(card.prep)&&!isFinishing()&&!isDestroyed()){
                approved=card;approvalTime=SystemClock.elapsedRealtime();grantOnResume=true;grantAt=approvalTime;
            }else notice="Допуск роли не подтверждён. Повтор не выполнялся.";
            updatePresentation();return true;
        }
        private void resumedOwner(){
            RoleApproval.Card card=approved;if(card==null)return;
            try{
                final RoleApproval.Link link;
                final RoleApproval.Call call;
                synchronized(OperationHistory.class){
                    if(approved!=card)throw new IOException();
                    approved=null;
                    if(busy||!onTarget(card.prep)||!pending.isEmpty()||!hasCredential()||!mutationsClear()||
                       !EntryVisibilityPolicy.freshGrant(true,approvalTime,SystemClock.elapsedRealtime())||!card.fresh())
                        throw new IOException();
                    link=new RoleApproval.Link(card);
                    call=RoleApproval.Call.approve(card,link);
                    if(!link.saveNew(prefs()))throw new IOException();
                }
                busy=true;notice="Согласие отправляется. Результат ещё не подтверждён…";changed();
                post(call,raw->{
                    // Even an accepted consent response isn't role completion.
                    try{
                        if(card.approvedReply(new RoleApproval.Card(raw,card.prep)))
                            notice="Согласие принято. Сверяем историческую квитанцию…";
                    }catch(Exception ignored){}
                    try{query(link);}catch(Exception e){finished("Сверьте тот же план. Повторной отправки не будет.");}
                });
            }catch(Exception e){finished("Допуск роли не отправлен. Сверьте сохранённое состояние.");}
        }
        private void refresh(){
            if(busy||showing!=null||challengeCard!=null||approved!=null||!onServersPage())return;
            try{
                RoleApproval.Link link=RoleApproval.Link.load(prefs());
                if(link==null){changed();return;}
                query(link);
            }catch(Exception e){finished("Сохранённая ссылка роли не подтверждена. Новые действия заблокированы.");}
        }
        private void query(RoleApproval.Link link)throws Exception{
            busy=true;notice="Сверяем состояние по прежнему плану…";changed();
            post(RoleApproval.Call.status(link),raw->{
                try{
                    RoleApproval.Status status=new RoleApproval.Status(raw,link);
                    if(!link.matches(RoleApproval.Link.load(prefs())))throw new IOException();
                    last=status;
                    finished(status.verified()?"Историческая квитанция CONTROL подтверждена. Это не проверка текущего здоровья.":
                        "HOLD".equals(status.operation)?"Операция удержана. Повтор записи заблокирован.":
                        "APPROVED".equals(status.approval)?"Согласие принято. Результат роли ещё не подтверждён.":
                        "Итог роли недоступен. Новый запуск не выполняется.");
                }catch(Exception e){finished("Статус роли недоступен. Сохранён прежний идентификатор; повтора не будет.");}
            });
        }
        private void closeVerified(){
            if(busy||!onServersPage())return;
            try{
                RoleApproval.Link link=RoleApproval.Link.load(prefs());
                if(link==null||!link.clearVerified(prefs(),last))throw new IOException();
                last=null;finished("Проверка подтверждённой операции завершена.");
            }catch(Exception e){finished("Нет точной подтверждённой квитанции. Сохранённая ссылка остаётся.");}
        }
        private void post(RoleApproval.Call call,RepairResponse callback)throws Exception{
            final long epoch=publishedBridgeEpoch;
            if(!bridgeAllowedOnMain(epoch))throw new IOException();
            final RequestQueuePolicy.Ticket ticket=RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),
                    RequestQueuePolicy.DEFAULT_MS,epoch,false);
            queue.execute(()->{
                String data=null;executionTicket.set(ticket);roleDispatch.set(call);
                try{guardBeforeSend();data=execute(call.payload).toString();}
                catch(Exception ignored){}finally{roleDispatch.remove();executionTicket.remove();}
                final String reply=data;
                runOnUiThread(()->{
                    if(!bridgeAllowedOnMain(epoch))finished("Сверьте состояние после входа. Повторной отправки не будет.");
                    else callback.accept(reply);
                });
            });
        }
    }

    private final class CollectorFlow {
        private volatile CollectorPilot.Card offer,showing,challengeCard,approved,last;
        private volatile long offerEpoch=-1L;
        private int credentialCode=-1;
        private long approvalTime;
        private boolean discoveryAttempted;
        private volatile boolean admitting;
        private ScrollView sheet;
        private volatile boolean busy;
        private volatile String notice="";
        private final Runnable expire=()->{
            if(showing!=null){
                if(showing.fresh())tick();
                else dismiss("Срок допуска обновления истёк.");
            }
        };
        private final Runnable expireOffer=()->{
            CollectorPilot.Card card=offer;
            if(card!=null&&!card.fresh()){offer=null;offerEpoch=-1;changed();}
        };
        private void tick(){entryHandler.postDelayed(expire,500);}
        private boolean onTarget(){return (HOME+"#servers").equals(web.getUrl());}
        private boolean blocksOtherMutations(){
            return admitting||showing!=null||challengeCard!=null||approved!=null||prefs().contains(CollectorPilot.PENDING);
        }
        private boolean mutationsClear(){
            try{
                return prefs().getString(OperationHistory.REGISTRY,"").isEmpty()&&archives().pending().isEmpty()&&
                    !roles.blocksOtherMutations()&&!repair.busy&&repair.showing==null&&repair.challengePlan==null&&
                    repair.approved==null&&ServiceRepair.Link.load(prefs())==null;
            }catch(Exception e){return false;}
        }
        private void changed(){
            if(bridgeAllowedOnMain(publishedBridgeEpoch))
                web.evaluateJavascript("window.dispatchEvent(new Event('collectorPilotChanged'))",null);
        }
        private void finished(String text){busy=false;notice=text;changed();}
        private void clearPresentation(){
            offer=null;offerEpoch=-1;last=null;entryHandler.removeCallbacks(expireOffer);
            if(showing!=null)dismiss("Подтверждение обновления закрыто.");
        }
        private void abandon(){clearPresentation();challengeCard=null;approved=null;credentialCode=-1;}
        private String visibleState(){
            try{
                CollectorPilot.Link saved=CollectorPilot.Link.load(prefs());
                CollectorPilot.Card available=offer,result=last;
                JSONObject view=new JSONObject().put("pending",saved!=null).put("busy",busy).put("notice",notice)
                    .put("available",saved==null&&available!=null&&offerEpoch==publishedBridgeEpoch&&available.fresh()&&mutationsClear());
                if(saved!=null){
                    view.put("ref",saved.id.substring(0,12));
                    if(saved.matches(result))view.put("state",result.state).put("terminal",result.terminal());
                    else view.put("state","UNRESOLVED").put("terminal",false);
                }
                return view.toString();
            }catch(Exception e){return "!";}
        }
        private void discover(boolean manual){
            if(!onTarget()||busy||showing!=null||challengeCard!=null||approved!=null||(!manual&&discoveryAttempted))return;
            try{
                if(!hasCredential()||!mutationsClear()||CollectorPilot.Link.load(prefs())!=null)return;
                if(offer!=null&&offerEpoch==publishedBridgeEpoch&&offer.fresh())return;
                discoveryAttempted=true;offer=null;last=null;busy=true;notice="";changed();
                final long epoch=publishedBridgeEpoch;
                // The server alone can discover its one staged, admitted plan.
                // This empty body is a read, not a request to create/queue an update.
                post(CollectorPilot.Call.offer(),raw->{
                    try{
                        CollectorPilot.Card card=new CollectorPilot.Card(raw);
                        if(!onTarget()||!mutationsClear()||CollectorPilot.Link.load(prefs())!=null||
                           CollectorPilot.Link.closed(prefs(),card.id))throw new IOException();
                        if(card.offered()){
                            if(!card.fresh())throw new IOException();
                            offer=card;offerEpoch=epoch;
                            entryHandler.removeCallbacks(expireOffer);
                            entryHandler.postDelayed(expireOffer,Math.max(1L,card.until*1000-System.currentTimeMillis()));
                            finished("");
                        }else{
                            // A genuine existing operation is only readback. Never
                            // reinterpret APPROVED/STARTED/HOLD as an offer.
                            admit(card,false);
                            last=card;finished(stateMessage(card));
                        }
                    }catch(Exception ignored){offer=null;finished("");}
                });
            }catch(Exception ignored){offer=null;finished("");}
        }
        private String stateMessage(CollectorPilot.Card c){
            switch(c.state){
                case "PILOT_VERIFIED":return "Историческая квитанция одного пилота подтверждена. Текущее здоровье не проверено.";
                case "ROLLED_BACK":return "Историческая квитанция отката подтверждена.";
                case "NOT_SWITCHED":return "Историческая квитанция: переключение не выполнено.";
                case "APPROVED":return "Согласие принято. Выполнение не подтверждено.";
                case "STARTED":return "Исполнитель зафиксировал начало. Результат ещё не подтверждён.";
                case "HOLD":return "Операция удержана до сверки. Повтора не будет.";
                default:return "Согласие не подтверждено. Повтор записи заблокирован.";
            }
        }
        private void inspect(){
            CollectorPilot.Card card=offer;
            if(card!=null&&(offerEpoch!=publishedBridgeEpoch||!card.fresh())){offer=null;offerEpoch=-1;finished("");return;}
            if(card==null||busy||showing!=null||challengeCard!=null||approved!=null||!onTarget()||!mutationsClear())return;
            try{if(CollectorPilot.Link.load(prefs())!=null||CollectorPilot.Link.closed(prefs(),card.id))return;}
            catch(Exception e){return;}
            showing=card;notice="";
            FrameLayout root=(FrameLayout)web.getParent();
            sheet=new ScrollView(MainActivity.this);sheet.setFillViewport(true);sheet.setBackgroundColor(protectedTop);
            sheet.setClickable(true);sheet.setFilterTouchesWhenObscured(true);
            LinearLayout content=new LinearLayout(MainActivity.this);
            content.setOrientation(LinearLayout.VERTICAL);content.setGravity(Gravity.CENTER_VERTICAL);
            content.setPadding(dp(24),dp(28),dp(24),dp(28));
            repair.line(content,"Пилотное обновление",23);
            repair.line(content,"Один пассивный сборщик CONTROL",17);
            repair.line(content,"Ревизия источника\n"+card.revision,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"Прежний SHA-256\n"+card.previous,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"Новый SHA-256\n"+card.artifact,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"Привязка размещения\n"+card.target,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"Снимок\n"+card.snapshot,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"Допуск\n"+card.authority+"\n"+card.ownerEpoch,13).setTypeface(android.graphics.Typeface.MONOSPACE);
            repair.line(content,"План\n"+card.hash+"\nДо "+android.text.format.DateFormat.format("HH:mm:ss",card.until*1000),13);
            repair.line(content,"Это согласие на одно проверенное переключение. Результат и текущее состояние не подтверждаются согласием. Другие серверы не обновляются автоматически.",16);
            repair.action(content,"Подтвердить в Android").setOnClickListener(v->authenticate(card));
            repair.action(content,"Отмена").setOnClickListener(v->dismiss("Допуск обновления отменён."));
            sheet.addView(content,new ScrollView.LayoutParams(-1,-2));
            web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            root.addView(sheet,root.indexOfChild(curtain),new FrameLayout.LayoutParams(-1,-1));
            sheet.requestFocus();tick();
        }
        private void dismiss(String text){
            showing=null;offer=null;offerEpoch=-1;entryHandler.removeCallbacks(expire);entryHandler.removeCallbacks(expireOffer);
            if(sheet!=null&&sheet.getParent()!=null)((ViewGroup)sheet.getParent()).removeView(sheet);
            sheet=null;
            if(bridgeAllowedOnMain(publishedBridgeEpoch)&&repair.showing==null&&roles.showing==null)
                web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            finished(text);
        }
        private void authenticate(CollectorPilot.Card card){
            if(showing!=card||offer!=card||offerEpoch!=publishedBridgeEpoch||!onTarget()||
               !card.fresh()||!bridgeAllowedOnMain(publishedBridgeEpoch)||!mutationsClear()){
                dismiss("Допуск обновления больше не действует.");return;
            }
            try{
                if(!hasCredential()||CollectorPilot.Link.load(prefs())!=null||CollectorPilot.Link.closed(prefs(),card.id))throw new IOException();
                Intent auth=getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent(
                    "Подтвердите пилотное обновление","Пассивный сборщик · план "+card.hash.substring(0,12));
                if(auth==null)throw new IOException();
                int code=reserveLegacyRequest();if(code<0)throw new IOException();
                dismiss("");credentialCode=code;challengeCard=card;
                maskContent();startActivityForResult(auth,code);
            }catch(Exception e){
                challengeCard=null;credentialCode=-1;dismiss("Системное подтверждение недоступно.");updatePresentation();
            }
        }
        private boolean result(int code,int outcome){
            if(challengeCard==null||credentialCode!=code)return false;
            CollectorPilot.Card card=challengeCard;challengeCard=null;credentialCode=-1;
            if(outcome==RESULT_OK&&card.fresh()&&hasCredential()&&onTarget()&&!isFinishing()&&!isDestroyed()){
                approved=card;approvalTime=SystemClock.elapsedRealtime();grantOnResume=true;grantAt=approvalTime;
            }else notice="Допуск обновления не подтверждён.";
            updatePresentation();return true;
        }
        /** One short local admission transaction, never a network lock.
         * Lock order: OperationHistory.class then ArchiveFence.class (read/arm).
         */
        private CollectorPilot.Call admit(CollectorPilot.Card card,boolean consent)throws Exception{
            synchronized(OperationHistory.class){
                admitting=true;
                try{
                    if(consent){
                        if(approved!=card)throw new IOException();
                        approved=null;
                        if(busy||!pending.isEmpty()||!hasCredential()||
                           !EntryVisibilityPolicy.freshGrant(true,approvalTime,SystemClock.elapsedRealtime())||!card.fresh())
                            throw new IOException();
                    }else if(card.offered())throw new IOException();
                    if(!onTarget()||!bridgeAllowedOnMain(publishedBridgeEpoch)||!mutationsClear()||
                       CollectorPilot.Link.load(prefs())!=null||CollectorPilot.Link.closed(prefs(),card.id))
                        throw new IOException();
                    CollectorPilot.Link link=new CollectorPilot.Link(card);
                    CollectorPilot.Call call=consent?CollectorPilot.Call.approve(card,link):CollectorPilot.Call.status(link);
                    if(!link.saveNew(prefs()))throw new IOException();
                    return call;
                }finally{admitting=false;}
            }
        }
        private void resumedOwner(){
            CollectorPilot.Card card=approved;if(card==null)return;
            try{
                CollectorPilot.Call call=admit(card,true);
                CollectorPilot.Link link=call.link;
                busy=true;notice="Отправляем согласие. Выполнение ещё не подтверждено.";changed();
                post(call,raw->{
                    try{
                        CollectorPilot.Card accepted=new CollectorPilot.Card(raw);
                        if(link.matches(accepted)&&"APPROVED".equals(accepted.state))
                            notice="Согласие принято. Сверяем исторический результат.";
                    }catch(Exception ignored){}
                    try{query(link);}catch(Exception e){finished("Сверьте прежнюю операцию. Повтора записи не будет.");}
                });
            }catch(Exception e){finished("Согласие не подтверждено. Сверьте сохранённое состояние.");}
        }
        private void refresh(){
            if(busy||showing!=null||challengeCard!=null||approved!=null||!onTarget())return;
            try{
                CollectorPilot.Link link=CollectorPilot.Link.load(prefs());
                if(link==null)return;
                query(link);
            }catch(Exception e){finished("Сохранённая ссылка не подтверждена. Повтор заблокирован.");}
        }
        private void query(CollectorPilot.Link link)throws Exception{
            busy=true;notice="Сверяем прежнюю операцию…";changed();
            post(CollectorPilot.Call.status(link),raw->{
                try{
                    CollectorPilot.Card card=new CollectorPilot.Card(raw);
                    if(!link.matches(card)||!link.matches(CollectorPilot.Link.load(prefs())))throw new IOException();
                    last=card;finished(stateMessage(card));
                }catch(Exception e){last=null;finished("Результат недоступен. Сохранён прежний идентификатор; повтора не будет.");}
            });
        }
        private void closeVerified(){
            if(busy||!onTarget())return;
            try{
                CollectorPilot.Link link=CollectorPilot.Link.load(prefs());
                if(link==null||!link.close(prefs(),last))throw new IOException();
                last=null;offer=null;finished("");
            }catch(Exception e){finished("Нет точной подтверждённой квитанции. Сохранённая ссылка остаётся.");}
        }
        private void post(CollectorPilot.Call call,RepairResponse callback)throws Exception{
            final long epoch=publishedBridgeEpoch;
            if(!bridgeAllowedOnMain(epoch))throw new IOException();
            boolean read=!CollectorPilot.EXECUTE.equals(call.op);
            final RequestQueuePolicy.Ticket ticket=RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),
                    read?RequestQueuePolicy.PASSPORT_MS:RequestQueuePolicy.DEFAULT_MS,epoch,read);
            // Discovery and history are optional reads. Keep the existing serial
            // mutation queue clear; the one-slot reader may refuse them safely.
            (read?summaryReader:queue).execute(()->{
                String data=null;executionTicket.set(ticket);collectorDispatch.set(call);
                try{guardBeforeSend();data=execute(call.payload).toString();}
                catch(Exception ignored){}finally{collectorDispatch.remove();executionTicket.remove();}
                final String reply=data;
                runOnUiThread(()->{
                    boolean visible=bridgeAllowedOnMain(epoch);
                    if(!visible||(read&&ticket.passportRemaining(SystemClock.elapsedRealtime(),requestEpoch,visible)<=0))
                        finished("Сверьте состояние после входа. Повторной отправки не будет.");
                    else callback.accept(reply);
                });
            });
        }
    }

    private final ThreadLocal<CollectorPilot.Call> collectorDispatch=new ThreadLocal<>();

    private final ThreadLocal<RoleApproval.Call> roleDispatch=new ThreadLocal<>();

    private final ThreadLocal<ServiceRepair.Plan> repairDispatch=new ThreadLocal<>();

    void closeEvents(long stale){
        if(eventAccess!=stale)return;
        eventAccess=0;eventTarget="";
        runOnUiThread(()->{
            if(eventAccess==0&&web!=null&&!isDestroyed())
                web.evaluateJavascript("window.dispatchEvent(new Event('serviceAccessLost'))",null);
        });
    }
    private void eventSettings(){
        if(requestingNotices)return;
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                !=android.content.pm.PackageManager.PERMISSION_GRANTED&&!prefs().getBoolean("events.prompted",false)){
            prefs().edit().putBoolean("events.prompted",true).apply();
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},EVENT_PERMISSION);
            return;
        }
        try{
            startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName()));
        }catch(ActivityNotFoundException ignored){}
    }
    private final java.util.concurrent.atomic.AtomicBoolean observerEnrollmentBusy=new java.util.concurrent.atomic.AtomicBoolean();
    private final ThreadLocal<Boolean> observerEnrollmentDispatch=new ThreadLocal<>();
    private void startObserverEnrollment(long token){
        final long epoch=publishedBridgeEpoch;
        if(token!=eventAccess||!HealthJob.allowed(token)||!bridgeAllowedOnMain(epoch)||!IndependentEnrollment.available(this))return;
        if(!observerEnrollmentBusy.compareAndSet(false,true))return;
        RequestQueuePolicy.Ticket ticket=RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),120000,epoch,false);
        try{
            queue.execute(()->{
                String status;
                executionTicket.set(ticket);observerEnrollmentDispatch.set(Boolean.TRUE);
                try{
                    IndependentEnrollment.Gate gate=()->{
                        if(token!=eventAccess||!HealthJob.allowed(token))throw new NotSent();
                        guardBeforeSend();
                    };
                    IndependentEnrollment.Result result=IndependentEnrollment.enroll(MainActivity.this,(op,body)->{
                        gate.check();
                        Object reply=execute(new JSONObject().put("op",op).put("method","POST").put("body",body).toString());
                        if(!(reply instanceof JSONObject))throw new IOException();
                        return (JSONObject)reply;
                    },gate);
                    status=result.retired?"Независимый канал подключён.":"Новый канал подключён; отзыв прежнего сертификата не подтверждён.";
                }catch(Exception failure){
                    // The previous working identity is not replaced until authenticated confirmation.
                    status="Подключение не подтверждено. Текущий ключ сохранён.";
                }finally{
                    observerEnrollmentDispatch.remove();executionTicket.remove();observerEnrollmentBusy.set(false);
                }
                final String message=status;
                runOnUiThread(()->{
                    if(!isDestroyed()&&token==eventAccess&&HealthJob.allowed(token)&&bridgeAllowedOnMain(publishedBridgeEpoch)){
                        android.widget.Toast.makeText(MainActivity.this,message,android.widget.Toast.LENGTH_LONG).show();
                        HealthJob.refresh(MainActivity.this,token);
                    }
                });
            });
        }catch(RejectedExecutionException busy){observerEnrollmentBusy.set(false);}
    }
    private void confirmObserverEnrollment(long epoch,long token){
        if(!bridgeAllowedOnMain(epoch)||token!=eventAccess||!HealthJob.allowed(token)||!IndependentEnrollment.available(this)||observerEnrollmentBusy.get())return;
        new AlertDialog.Builder(this).setTitle("Независимые уведомления")
            .setMessage("Создать отдельный ключ только для чтения сигнала SHOP? Текущий рабочий ключ сохранится до проверки нового.")
            .setNegativeButton("Отмена",null).setPositiveButton("Подключить",(dialog,which)->{
                dialog.dismiss();
                if(web!=null)web.postDelayed(()->{if(!isDestroyed())startObserverEnrollment(token);},250);
            }).show();
    }
    public final class Bridge{
        @JavascriptInterface public String serviceEventState(){
            final long epoch=publishedBridgeEpoch;
            long token=eventAccess;
            if(!HealthJob.supported()||!bridgeAllowed(epoch))return "!";
            String state=HealthJob.view(MainActivity.this,token);
            if(!bridgeAllowed(epoch))return "!";
            return HealthJob.allowed(token)?state:"{\"problem\":\"denied\"}";
        }
        @JavascriptInterface public String serviceEventTarget(){
            if(!HealthJob.allowed(eventAccess)||!bridgeAllowed(publishedBridgeEpoch))return "";
            String target=eventTarget;eventTarget="";
            return target;
        }
        @JavascriptInterface public void refreshServiceEvents(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))HealthJob.refresh(MainActivity.this,eventAccess);
        }
        @JavascriptInterface public boolean readServiceEvent(String seq){
            final long token=eventAccess;
            if(!HealthJob.allowed(token)||!bridgeAllowed(publishedBridgeEpoch)||seq==null||!seq.matches("[1-9][0-9]{0,15}"))return false;
            return HealthJob.read(MainActivity.this,token,Long.parseLong(seq));
        }
        @JavascriptInterface public void serviceEventSettings(){
            final long epoch=publishedBridgeEpoch;
            final long token=eventAccess;
            if(HealthJob.allowed(token)&&bridgeAllowed(epoch))runOnUiThread(()->{
                if(HealthJob.allowed(token)&&bridgeAllowedOnMain(epoch))eventSettings();
            });
        }
        @JavascriptInterface public void configureObserver(){
            final long epoch=publishedBridgeEpoch,token=eventAccess;
            if(HealthJob.allowed(token)&&bridgeAllowed(epoch)&&IndependentEnrollment.available(MainActivity.this))
                runOnUiThread(()->confirmObserverEnrollment(epoch,token));
        }
        @JavascriptInterface public String localOperationHistory(){
            return bridgeAllowed(publishedBridgeEpoch)?OperationHistory.read(prefs()):"!";
        }
        @JavascriptInterface public String serviceRepairView(){
            return bridgeAllowed(publishedBridgeEpoch)?repair.visibleState():"!";
        }
        @JavascriptInterface public void inspectRepair(String row,String revision,long passport){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))repair.prepare(row,revision,passport);
            });
        }
        @JavascriptInterface public void reconcileRepair(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))repair.refresh();
            });
        }
        @JavascriptInterface public String collectorPilotView(){
            return bridgeAllowed(publishedBridgeEpoch)?collector.visibleState():"!";
        }
        @JavascriptInterface public void discoverCollector(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))collector.discover(false);
            });
        }
        @JavascriptInterface public void refreshCollectorOffer(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))collector.discover(true);
            });
        }
        @JavascriptInterface public void inspectCollector(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))collector.inspect();
            });
        }
        @JavascriptInterface public void reconcileCollector(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))collector.refresh();
            });
        }
        @JavascriptInterface public void closeCollector(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))collector.closeVerified();
            });
        }
        @JavascriptInterface public String roleApprovalView(){
            return bridgeAllowed(publishedBridgeEpoch)?roles.visibleState():"!";
        }
        @JavascriptInterface public void inspectRole(String preparationId){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))roles.inspect(preparationId);
            });
        }
        @JavascriptInterface public void reconcileRole(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))roles.refresh();
            });
        }
        @JavascriptInterface public void closeVerifiedRole(){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(bridgeAllowedOnMain(epoch))roles.closeVerified();
            });
        }
        @JavascriptInterface public String archivePending(){
            return unlocked?archives().pending():"!";
        }
        @JavascriptInterface public String armArchive(String id,String revision,String proof,String identity,long expiry){
            synchronized(OperationHistory.class){
                if(!bridgeAllowed(publishedBridgeEpoch)||roles.blocksOtherMutations()||collector.blocksOtherMutations())return "!";
                return archives().arm(id,revision,proof,identity,expiry);
            }
        }
        @JavascriptInterface public boolean matchesArchive(String tag,String identity){
            return unlocked && archives().matches(tag,identity);
        }
        @JavascriptInterface public boolean archiveAcknowledged(String tag,String revision){
            return unlocked && archives().acknowledge(tag,revision);
        }
        @JavascriptInterface public boolean finishArchive(String tag,String receipt){
            return unlocked && archives().clear(tag,receipt);
        }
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
            final long epoch=publishedBridgeEpoch;
            if(!bridgeAllowed(epoch))return;
            runOnUiThread(()->{
                if(!bridgeAllowedOnMain(epoch)){notifyEntryLockChanged();return;}
                prefs().edit().putBoolean("lock",value).apply();
                applyProtectionFlags(prefs().getBoolean("lock",true));
                updatePresentation();
                notifyEntryLockChanged();
            });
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
            if(!(input.opt("schema") instanceof Integer)||!(input.opt("port") instanceof Integer))return null;
            int schema=input.getInt("schema");
            if(schema==2){
                Object at=input.opt("preparedAt");
                if(input.length()!=14||!(input.opt("neighbours") instanceof String)||
                    !input.getString("neighbours").matches("[a-f0-9]{64}")||
                    (!(at instanceof Integer)&&!(at instanceof Long))||input.getLong("preparedAt")<=0)return null;
            }else if(schema!=1||input.length()!=12)return null;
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
            JSONObject result=new JSONObject().put("schema",schema).put("port",port);
            if(schema==2)result.put("neighbours",input.getString("neighbours")).put("preparedAt",input.getLong("preparedAt"));
            for(String key:strings)result.put(key,input.getString(key));
            return result;
        }
        @JavascriptInterface public String registryHash(String rows){
            if(!bridgeAllowed(publishedBridgeEpoch)||rows==null||rows.length()>400000)return "";
            try{
                StringBuilder hash=new StringBuilder(64);
                for(byte b:MessageDigest.getInstance("SHA-256").digest(rows.getBytes(StandardCharsets.UTF_8)))
                    hash.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
                return hash.toString();
            }catch(GeneralSecurityException e){return "";}
        }
        @JavascriptInterface public synchronized String controlRegistryPending(){
            if(!unlocked)return "";
            try{return prefs().getString("control.registry.pending.v1","");}
            catch(RuntimeException failure){return "!";}
        }
        @JavascriptInterface public synchronized boolean saveControlRegistryPending(String payload){
            synchronized(OperationHistory.class){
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
                    }else if(roles.blocksOtherMutations()||collector.blocksOtherMutations()||!"UNKNOWN".equals(next.getString("outcome"))||next.getInt("schema")!=2)return false;
                    return prefs().edit().putString("control.registry.pending.v1",next.toString()).commit();
                }catch(JSONException | RuntimeException failure){return false;}
            }
        }
        @JavascriptInterface public synchronized boolean clearControlRegistryPending(String planHash,String nonce){
            if(!bridgeAllowed(publishedBridgeEpoch) || planHash==null || nonce==null || !planHash.matches("[a-f0-9]{64}") || !nonce.matches("[a-f0-9]{32}"))return false;
            try{
                JSONObject prior=checkedControlPending(prefs().getString("control.registry.pending.v1",""));
                if(prior==null || !planHash.equals(prior.getString("planHash")) || !nonce.equals(prior.getString("nonce")))return false;
                String outcome=prior.getString("outcome");
                if(!"COMMITTED".equals(outcome) && !"ROLLED_BACK".equals(outcome))return false;
                return OperationHistory.finish(prefs(),"control.registry.pending.v1",prior.getString("operation"),
                        planHash.substring(0,12),outcome,System.currentTimeMillis()/1000);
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
            final long epoch=publishedBridgeEpoch;
            if(!bridgeAllowed(epoch))return;
            if(!BuildValues.ONLINE){progress(OFFLINE);return;}
            if(!getPackageManager().canRequestPackageInstalls()){
                runOnUiThread(()->{
                    if(!bridgeAllowedOnMain(epoch))return;
                    progress("Разрешите установку и нажмите «Скачать и установить» ещё раз.");
                    try{startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getPackageName())));}
                    catch(Exception ignored){}
                });return;
            }
            final RequestQueuePolicy.Ticket ticket=RequestQueuePolicy.capture(SystemClock.elapsedRealtime(),RequestQueuePolicy.DEFAULT_MS,epoch,true);
            try{queue.execute(()->{
                executionTicket.set(ticket);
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
                        if(!bridgeAllowedOnMain(epoch))return;
                        try{
                            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(ApkProvider.URI,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                            progress("Подтвердите установку в Android.");
                        }catch(Exception e){progress("Не удалось открыть установщик.");}
                    });
                }catch(Exception e){progress("Не удалось проверить обновление.");}finally{executionTicket.remove();}
            });}catch(RejectedExecutionException e){progress("Очередь занята. Загрузка не начата.");}
        }

        private void answer(int id,String reply) {
            final String safe=JSONObject.quote(reply);
            runOnUiThread(()->{if(!isDestroyed()&&web!=null)web.evaluateJavascript("window.answer("+id+","+safe+")",null);});
        }
        /** The worker's response is not authority to draw into a later owner epoch. */
        private void answerReceived(int id,String reply,RequestQueuePolicy.Ticket ticket,
                                    boolean boundedRead,boolean passport,boolean availability,boolean knownNotSent){
            final String safe=JSONObject.quote(reply);
            runOnUiThread(()->{
                if(isDestroyed()||web==null)return;
                RequestQueuePolicy.Delivery disposition=ticket.delivery(SystemClock.elapsedRealtime(),
                        requestEpoch,bridgeAllowedOnMain(ticket.epoch),boundedRead,knownNotSent);
                if(availability&&disposition==RequestQueuePolicy.Delivery.RESPONSE){
                    repair.observed(reply);
                    disposition=ticket.delivery(SystemClock.elapsedRealtime(),
                            requestEpoch,bridgeAllowedOnMain(ticket.epoch),boundedRead,knownNotSent);
                    if(disposition!=RequestQueuePolicy.Delivery.RESPONSE)repair.observed("");
                }else if(availability&&knownNotSent&&bridgeAllowedOnMain(ticket.epoch)){
                    repair.observed("");
                }
                String payload;
                if(disposition==RequestQueuePolicy.Delivery.READ_FAILED)
                    payload=JSONObject.quote(localError("READ_FAILED",passport?"Проверьте паспорт после входа.":
                            "Ответ устарел. Обновите данные после входа."));
                else if(disposition==RequestQueuePolicy.Delivery.WRITE_UNKNOWN)
                    payload=JSONObject.quote(localError("WRITE_UNKNOWN","Результат записи не подтверждён. Сверьте текущее состояние."));
                else payload=safe; // current response, or genuinely local NOT_SENT
                web.evaluateJavascript("window.answer("+id+","+payload+")",null);
            });
        }
        @JavascriptInterface public void request(int id,String value){
            final long epoch=publishedBridgeEpoch;
            final long received=SystemClock.elapsedRealtime();
            if(!bridgeAllowed(epoch)){answer(id,localError("NOT_SENT","Запрос не отправлен: экран закрыт."));return;}
            final ArchiveFence.Grant archiveGrant;
            final String raw;
            final boolean summary,boundedRead,passport,availability;
            final RequestQueuePolicy.Ticket ticket;
            try{
                if(value==null||value.length()>30000)throw new NotSent();
                JSONObject msg=new JSONObject(value);
                long timeout=msg.optLong("_queueTimeoutMs",RequestQueuePolicy.DEFAULT_MS);
                msg.remove("_queueTimeoutMs"); // local scheduling metadata is never signed or sent to the server
                String method=msg.optString("method","GET");
                if(!method.matches("GET|POST|PUT|PATCH|DELETE"))throw new NotSent();
                String operation=msg.optString("op");
                if(!(msg.opt("op") instanceof String)||ServiceRepair.reserved(operation)||RoleApproval.reserved(operation)||CollectorPilot.reserved(operation)||IndependentEnrollment.reserved(operation)||
                        operation.toLowerCase(java.util.Locale.ROOT).contains("healthevents"))throw new NotSent();
                boolean topology=checkTopologyRead(msg);
                availability=ServiceRepair.AVAILABILITY.equals(operation);
                passport="serverPassports".equals(operation) || "serviceRepairAvailability".equals(operation);
                boundedRead=passport||topology;
                summary=boundedRead || "healthSummary".equals(operation) || "recoveryCatalog".equals(operation) || "paymentReview".equals(operation);
                if((operation.startsWith("serviceRepairAvailability") || operation.startsWith("serverPassports") || operation.startsWith("healthSummary") || operation.startsWith("recoveryCatalog") || operation.startsWith("paymentReview")) && (!summary || !"GET".equals(msg.opt("method"))
                        || msg.length()!=3 || msg.opt("body")!=JSONObject.NULL))throw new NotSent();
                if("vpsArchiveEnrollment".equals(operation)){
                    if(!"POST".equals(method) || msg.length()!=3)throw new NotSent();
                    archiveGrant=archives().consume(msg.optJSONObject("body"));
                    if(archiveGrant==null)throw new NotSent();
                }else archiveGrant=null;
                raw=msg.toString();
                if(boundedRead)timeout=Math.min(timeout,RequestQueuePolicy.PASSPORT_MS);
                ticket=RequestQueuePolicy.capture(boundedRead?received:SystemClock.elapsedRealtime(),timeout,epoch,"GET".equals(method));
            }catch(Exception e){answer(id,localError("NOT_SENT","Запрос не отправлен: неверные параметры."));return;}
            if(!bridgeAllowed(epoch)){answer(id,localError("NOT_SENT","Запрос не отправлен: экран закрыт."));return;}
            try{
                (summary?summaryReader:queue).execute(()->{
                    String reply;boolean knownNotSent=false;
                    executionTicket.set(ticket);
                    try{
                        guardBeforeSend();
                        if(archiveGrant!=null){
                            archiveDispatch.set(archiveGrant);
                            checkArchive(new JSONObject(raw));
                        }
                        Object response=execute(raw);
                        if(HealthJob.supported()&&response instanceof JSONObject&&bridgeAllowed(epoch)){
                            JSONObject request=new JSONObject(raw),result=(JSONObject)response;
                            if("login".equals(request.opt("op"))&&"POST".equals(request.opt("method"))&&
                                    result.opt("authorized") instanceof Boolean){
                                if(Boolean.TRUE.equals(result.opt("authorized"))&&!result.has("error"))
                                    eventAccess=HealthJob.login(MainActivity.this);
                                else HealthJob.revoke(MainActivity.this);
                            }
                        }
                        reply=response.toString();
                        if(!summary&&(!ticket.read||bridgeAllowed(epoch)))syncCalendar(raw,response);
                    }catch(NotSent e){
                        knownNotSent=true;
                        reply=localError("NOT_SENT","Запрос не отправлен: истекло ожидание очереди или экран закрыт.");
                    }catch(Exception e){
                        reply=ticket.read?localError("READ_FAILED","Нет ответа от сервера."):
                              localError("WRITE_UNKNOWN","Результат записи не подтверждён.");
                    }finally{archiveDispatch.remove();executionTicket.remove();}
                    answerReceived(id,reply,ticket,boundedRead,passport,availability,knownNotSent);
                });
            }catch(RejectedExecutionException e){answer(id,localError("NOT_SENT","Очередь занята. Запрос не отправлен."));}
        }
        @JavascriptInterface public void copy(String value){
            final long epoch=publishedBridgeEpoch;
            if(bridgeAllowed(epoch))runOnUiThread(()->{
                if(!bridgeAllowedOnMain(epoch))return;
                ClipData clip=ClipData.newPlainText("VPN",value);
                if(Build.VERSION.SDK_INT>=33){PersistableBundle data=new PersistableBundle();data.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE,true);clip.getDescription().setExtras(data);}
                getSystemService(ClipboardManager.class).setPrimaryClip(clip);
            });
        }
    }
}
