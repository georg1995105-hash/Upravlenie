package pro.veor.upravlenie;

import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.JsonReader;
import android.util.JsonToken;
import java.io.IOException;
import java.io.StringReader;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Strict native protocol. No object below is supplied by the WebView. */
final class ServiceRepair {
    static final String PENDING="service.repair.pending.v2";
    static final String AVAILABILITY="serviceRepairAvailability";
    static final String PREPARE="serviceRepairPrepare",EXECUTE="serviceRepairExecute";
    static final String STATUS="serviceRepairStatus",RECOVER="serviceRepairRecover";
    static final String SCENARIO="vpn.start.stopped";
    private ServiceRepair(){}

    static boolean terminal(String status){
        return "COMMITTED".equals(status)||"REJECTED".equals(status)||"ROLLED_BACK".equals(status);
    }
    static boolean known(String s){
        return terminal(s)||"CLAIMED".equals(s)||"VERIFYING".equals(s)||"HOLD".equals(s)||"UNKNOWN".equals(s);
    }
    static boolean reserved(String op){
        return op.toLowerCase(java.util.Locale.ROOT).contains("servicerepair")&&!AVAILABILITY.equals(op);
    }
    static long now(){return System.currentTimeMillis()/1000;}
    static void require(boolean valid)throws IOException{if(!valid)throw new IOException("invalid repair evidence");}
    static String hex(JSONObject raw,String key,int length)throws Exception{
        Object value=raw.get(key);
        require(value instanceof String&&((String)value).length()==length&&((String)value).matches("[a-f0-9]+"));
        return (String)value;
    }
    private static long number(Object value)throws Exception{
        require(value instanceof Integer||value instanceof Long);
        long z=((Number)value).longValue();
        require(z>=1&&z<=253402300799L);
        return z;
    }
    private static Object scalar(JsonReader reader)throws Exception{
        switch(reader.peek()){
            case STRING:return reader.nextString();
            case BOOLEAN:return reader.nextBoolean();
            case NUMBER:
                String digits=reader.nextString();
                require(digits.matches("[1-9][0-9]{0,11}"));
                return Long.parseLong(digits);
            default:throw new IOException("unexpected value");
        }
    }
    // Reject duplicate fields, noncanonical numbers, nested commands and trailing JSON.
    static JSONObject parse(String text,int count)throws Exception{
        require(text!=null&&text.length()<=4096);
        JSONObject result=new JSONObject();
        try(JsonReader in=new JsonReader(new StringReader(text))){
            in.setLenient(false);
            in.beginObject();
            while(in.hasNext()){
                String key=in.nextName();
                require(!result.has(key)&&result.length()<count);
                if("observedAt".equals(key)||"sources".equals(key)){
                    JSONArray a=new JSONArray();
                    in.beginArray();
                    while(in.hasNext()){require(a.length()<2);a.put(scalar(in));}
                    in.endArray();
                    result.put(key,a);
                }else result.put(key,scalar(in));
            }
            in.endObject();
            require(in.peek()==JsonToken.END_DOCUMENT&&result.length()==count);
        }
        return result;
    }

    static final class Evidence {
        final String ref,row,revision;
        final long expires,wall,tick,passport,observed;
        Evidence(String raw)throws Exception{
            wall=System.currentTimeMillis();tick=SystemClock.elapsedRealtime();
            JSONObject v=parse(raw,16);
            require(number(v.get("schema"))==1&&AVAILABILITY.equals(v.get("view"))&&SCENARIO.equals(v.get("scenario"))&&
                    "available".equals(v.get("status"))&&"ready".equals(v.get("reason"))&&v.getJSONArray("sources").length()==0&&
                    Boolean.TRUE.equals(v.get("canPrepare"))&&Boolean.FALSE.equals(v.get("execute"))&&Boolean.TRUE.equals(v.get("requiresConfirmation")));
            ref=hex(v,"repairRef",64);row=hex(v,"rowId",64);revision=hex(v,"sourceRevision",64);
            passport=number(v.get("passportAt"));observed=number(v.get("checkedAt"));expires=number(v.get("expiresAt"));
            JSONArray times=v.getJSONArray("observedAt");
            long first=number(times.get(0)),second=number(times.get(1));
            require(passport<=first&&first<second&&second<=observed&&observed<=wall/1000&&expires>wall/1000&&
                    expires<=passport+120&&expires<=first+60);
        }
        boolean fresh(){
            long elapsed=SystemClock.elapsedRealtime()-tick,delta=System.currentTimeMillis()-wall;
            return elapsed>=0&&delta>=0&&Math.abs(elapsed-delta)<=2000&&wall+Math.max(elapsed,delta)<expires*1000;
        }
        JSONObject request()throws JSONException{
            return new JSONObject().put("repairRef",ref).put("rowId",row).put("sourceRevision",revision);
        }
    }
    static final class Plan {
        final Evidence evidence;
        final String id,hash;
        final long issued,expires;
        Plan(String raw,Evidence e)throws Exception{
            JSONObject v=parse(raw,12);
            require(number(v.get("schema"))==2&&SCENARIO.equals(v.get("scenario"))&&"PREPARED".equals(v.get("status"))&&
                    Boolean.TRUE.equals(v.get("requiresConfirmation"))&&Boolean.FALSE.equals(v.get("resubmit"))&&
                    e.row.equals(v.get("rowId"))&&e.ref.equals(v.get("repairRef"))&&e.revision.equals(v.get("sourceRevision")));
            evidence=e;id=hex(v,"operationId",32);hash=hex(v,"planHash",64);
            issued=number(v.get("issuedAt"));expires=number(v.get("expiresAt"));
            require(issued>=e.observed&&expires<=issued+120&&fresh());
        }
        boolean fresh(){long t=now();return evidence.fresh()&&issued<=t&&t<expires;}
        long deadline(){return Math.min(expires,evidence.expires);}
        JSONObject execution()throws JSONException{
            return new JSONObject().put("operationId",id).put("planHash",hash).put("rowId",evidence.row)
                .put("repairRef",evidence.ref).put("confirmAction","START_ONE_STOPPED_TEST_SERVICE");
        }
    }
    /** The only durable reference. This cannot prepare, confirm or re-submit a repair. */
    static final class Link {
        final String id,hash,status;
        final long issued,at;
        Link(Plan plan){
            id=plan.id;hash=plan.hash;issued=plan.issued;status="UNKNOWN";at=issued;
        }
        private Link(String id,String hash,long issued,String status,long at){
            this.id=id;this.hash=hash;this.issued=issued;this.status=status;this.at=at;
        }
        static Link load(SharedPreferences prefs)throws Exception{
            String saved=prefs.getString(PENDING,"");
            if(saved.isEmpty())return null;
            JSONObject v=parse(saved,5);
            String state=v.getString("status");
            long issued=number(v.get("issuedAt")),at=number(v.get("at"));
            require(known(state)&&!terminal(state)&&issued<=at);
            return new Link(hex(v,"operationId",32),hex(v,"planHash",64),issued,state,at);
        }
        JSONObject query()throws JSONException{return new JSONObject().put("operationId",id).put("planHash",hash);}
        Link result(String raw)throws Exception{
            JSONObject v=parse(raw,7);
            String state=v.getString("status");
            long time=number(v.get("at"));
            require(number(v.get("schema"))==2&&SCENARIO.equals(v.get("scenario"))&&Boolean.FALSE.equals(v.get("resubmit"))&&
                    id.equals(v.get("operationId"))&&hash.equals(v.get("planHash"))&&known(state)&&at<=time&&time<=now());
            return new Link(id,hash,issued,state,time);
        }
        boolean matches(Link other){return other!=null&&id.equals(other.id)&&hash.equals(other.hash)&&issued==other.issued;}
        boolean save(SharedPreferences prefs,boolean initial)throws Exception{
            synchronized(OperationHistory.class){
                Link before=load(prefs);
                if(initial?(before!=null||!"UNKNOWN".equals(status)):(!matches(before)||at<before.at))return false;
                if(terminal(status))return OperationHistory.finish(prefs,PENDING,"vpn",id.substring(0,12),status,at);
                String encoded=query().put("status",status).put("issuedAt",issued).put("at",at).toString();
                return prefs.edit().putString(PENDING,encoded).commit()&&matches(load(prefs));
            }
        }
    }
}
