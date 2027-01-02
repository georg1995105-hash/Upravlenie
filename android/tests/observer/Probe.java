package pro.veor.upravlenie.labprobe;
import android.app.*;
import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.os.*;
import android.view.accessibility.*;
import java.util.ArrayDeque;
/** Independent shell-launched UI test package. Never included in the product. */
public final class Probe extends Instrumentation {
    private String mode;
    public void onCreate(Bundle b){super.onCreate(b);mode=b.getString("mode","open");start();}
    boolean privateText,neutralText,sysWindow;
    boolean inspect(AccessibilityNodeInfo root,boolean click){
        if(root==null || !"com.android.systemui".contentEquals(root.getPackageName()==null?"":root.getPackageName()))return false;
        sysWindow=true;ArrayDeque<AccessibilityNodeInfo> q=new ArrayDeque<>();q.add(root);
        for(int n=0;!q.isEmpty()&&n<450;n++){
            AccessibilityNodeInfo a=q.removeFirst();CharSequence txt=a.getText(),desc=a.getContentDescription();
            String s=(txt==null?"":txt.toString())+" "+(desc==null?"":desc.toString());
            privateText|=s.contains("внешний вход недоступен");neutralText|=s.contains("Откройте приложение");
            if(click && (s.contains("Независимая проверка")||s.contains("внешний вход недоступен"))){
                for(AccessibilityNodeInfo p=a;p!=null;p=p.getParent()){
                    if(!"com.android.systemui".contentEquals(p.getPackageName()==null?"":p.getPackageName()))break;
                    if(p.isClickable() && p.performAction(AccessibilityNodeInfo.ACTION_CLICK))return true;
                }
            }
            for(int j=0;j<a.getChildCount();j++){AccessibilityNodeInfo ch=a.getChild(j);if(ch!=null)q.add(ch);}
        }return false;
    }
    public void onStart(){
        Bundle out=new Bundle();String proof="NO_MATCH";
        try{
            UiAutomation a=getUiAutomation();AccessibilityServiceInfo info=a.getServiceInfo();
            info.flags|=AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS|AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
            a.setServiceInfo(info);boolean click="open".equals(mode);
            if(click&&!a.performGlobalAction(AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS))proof="SYSTEM_ACTION_UNAVAILABLE";
            else {
                long end=SystemClock.elapsedRealtime()+(click?7000:2300);
                while(SystemClock.elapsedRealtime()<end){
                    boolean done=inspect(a.getRootInActiveWindow(),click);
                    if(!done)for(AccessibilityWindowInfo w:a.getWindows())if(inspect(w.getRoot(),click)){done=true;break;}
                    if(done){proof="SYSTEMUI_CLICK";break;}
                    if(!click&&sysWindow&&neutralText&&!privateText){proof="NEUTRAL_CARD_VISIBLE";break;}
                    SystemClock.sleep(200);
                }
            }
        }catch(Exception e){proof="UNAVAILABLE_"+e.getClass().getSimpleName();}
        out.putString("proof",proof);out.putString("system_ui_observed",Boolean.toString(sysWindow));
        out.putString("sensitive_text_visible",Boolean.toString(privateText));out.putString("neutral_card_visible",Boolean.toString(neutralText));
        finish(Activity.RESULT_OK,out);
    }
}
