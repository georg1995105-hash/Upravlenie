package pro.veor.upravlenie;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Private, bounded projections on this device. No account data, keys, plans or request bodies. */
final class OperationHistory {
    private static final String LOG="server.operations.v1";
    static final String REGISTRY="control.registry.pending.v1";
    private OperationHistory(){}

    private static JSONObject entry(String kind,String ref,String status,long at)throws JSONException{
        if(!("add".equals(kind)||"detach".equals(kind)||"vpn".equals(kind))||
           !ref.matches("[a-f0-9]{12}")||!ServiceRepair.terminal(status)||at<=0)throw new JSONException("record");
        return new JSONObject().put("kind",kind).put("ref",ref).put("status",status).put("at",at);
    }

    private static JSONArray records(SharedPreferences prefs)throws JSONException{
        JSONArray stored=new JSONArray(prefs.getString(LOG,"[]")),safe=new JSONArray();
        if(stored.length()>32)throw new JSONException("limit");
        for(int i=0;i<stored.length();i++){
            JSONObject row=stored.getJSONObject(i);
            safe.put(entry(row.getString("kind"),row.getString("ref"),row.getString("status"),row.getLong("at")));
        }
        return safe;
    }

    static synchronized String read(SharedPreferences prefs){
        try{return records(prefs).toString();}catch(Exception e){return "!";}
    }

    static synchronized boolean finish(SharedPreferences prefs,String key,String kind,String ref,String status,long at){
        try{
            JSONArray old=records(prefs),next=new JSONArray().put(entry(kind,ref,status,at));
            for(int i=0;i<Math.min(31,old.length());i++)next.put(old.get(i));
            String saved=prefs.getString(key,"");
            if(saved.isEmpty())return false;
            if(prefs.edit().remove(key).putString(LOG,next.toString()).commit())return true;
            // A failed commit may already have modified the in-memory map.
            prefs.edit().putString(key,saved).putString(LOG,old.toString()).commit();
            return false;
        }catch(Exception e){return false;}
    }
}
