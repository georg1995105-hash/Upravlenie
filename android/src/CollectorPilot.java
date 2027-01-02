package pro.veor.upravlenie;

import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.JsonReader;
import android.util.JsonToken;
import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import org.json.JSONObject;

/** Fixed collector pilot consent only. No path, host choice, key or executable command. */
final class CollectorPilot {
    static final String PENDING="collector.pilot.pending.v1", CLOSED="collector.pilot.closed.v1";
    static final String OFFER="collectorPilotOffer", EXECUTE="collectorPilotExecute", STATUS="collectorPilotStatus";
    static final String ACTION="SWITCH_ONE_REVIEWED_COLLECTOR";
    private CollectorPilot(){}
    static long now(){return System.currentTimeMillis()/1000;}
    static void need(boolean yes)throws IOException{if(!yes)throw new IOException("invalid collector pilot evidence");}
    static boolean reserved(String op){return op!=null&&op.toLowerCase(java.util.Locale.ROOT).contains("collectorpilot");}
    static boolean hex(String s,int n){return s!=null&&s.length()==n&&s.matches("[a-f0-9]+");}
    private static String text(JSONObject v,String name,String pattern)throws Exception{
        Object x=v.get(name);need(x instanceof String&&((String)x).matches(pattern));return (String)x;
    }
    private static String hash(JSONObject v,String name)throws Exception{return text(v,name,"[a-f0-9]{64}");}
    private static long integer(JSONObject v,String name)throws Exception{
        Object x=v.get(name);need(x instanceof Integer||x instanceof Long);
        long n=((Number)x).longValue();need(n>0&&n<=253402300799L);return n;
    }
    private static String epoch(JSONObject v)throws Exception{
        String x=text(v,"ownerEpoch","owner-epoch-[1-9][0-9]{0,18}");
        need(Long.parseLong(x.substring("owner-epoch-".length()))>0);return x;
    }
    private static JSONObject parse(String raw,String... keys)throws Exception{
        need(raw!=null&&raw.length()>0&&raw.length()<=4096);
        HashSet<String> remaining=new HashSet<>(java.util.Arrays.asList(keys));
        JSONObject out=new JSONObject();
        try(JsonReader r=new JsonReader(new StringReader(raw))){
            r.setLenient(false);r.beginObject();
            while(r.hasNext()){
                String name=r.nextName();need(remaining.remove(name));
                switch(r.peek()){
                    case STRING:out.put(name,r.nextString());break;
                    case BOOLEAN:out.put(name,r.nextBoolean());break;
                    case NULL:r.nextNull();out.put(name,JSONObject.NULL);break;
                    case NUMBER:String n=r.nextString();need(n.matches("[1-9][0-9]{0,11}"));out.put(name,Long.parseLong(n));break;
                    default:throw new IOException("invalid collector pilot scalar");
                }
            }
            r.endObject();need(remaining.isEmpty()&&r.peek()==JsonToken.END_DOCUMENT);
        }
        return out;
    }
    private static String digest(String... fields)throws Exception{
        MessageDigest sha=MessageDigest.getInstance("SHA-256");
        for(String v:fields){sha.update(v.getBytes(StandardCharsets.US_ASCII));sha.update((byte)0);}
        StringBuilder out=new StringBuilder();for(byte b:sha.digest())out.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        return out.toString();
    }
    static final class Card {
        final String id,hash,ownerEpoch,authority,revision,artifact,previous,snapshot,target,action,state,receipt,binding;
        final long until,resultAt,wall,tick;
        Card(String raw)throws Exception{
            wall=System.currentTimeMillis();tick=SystemClock.elapsedRealtime();
            JSONObject v=parse(raw,"operationId","planHash","ownerEpoch","authority","sourceRevision",
                "artifactSha256","previousSha256","snapshot","target","confirmAction","until","state",
                "resultAt","pilotReceiptSha256","currentHealth","continueAllowed");
            id=hash(v,"operationId");hash=hash(v,"planHash");ownerEpoch=epoch(v);authority=hash(v,"authority");
            revision=text(v,"sourceRevision","[a-f0-9]{40}");artifact=hash(v,"artifactSha256");
            previous=hash(v,"previousSha256");snapshot=hash(v,"snapshot");target=hash(v,"target");
            action=text(v,"confirmAction",ACTION);need(!artifact.equals(previous));
            until=integer(v,"until");
            state=text(v,"state","OFFERED|APPROVED|STARTED|PILOT_VERIFIED|ROLLED_BACK|NOT_SWITCHED|HOLD");
            resultAt=v.isNull("resultAt")?0:integer(v,"resultAt");
            receipt=v.isNull("pilotReceiptSha256")?"":hash(v,"pilotReceiptSha256");
            need(v.isNull("currentHealth")&&Boolean.FALSE.equals(v.get("continueAllowed")));
            if(terminal())need(!receipt.isEmpty());
            else if(!"HOLD".equals(state))need(receipt.isEmpty()&&resultAt==0);
            else if(receipt.isEmpty())need(resultAt==0);
            // The server plan hash is authoritative; this local digest prevents
            // accepting a changed presentation under the same retained identity.
            binding=digest(id,hash,ownerEpoch,authority,revision,artifact,previous,snapshot,target,action);
        }
        boolean offered(){return "OFFERED".equals(state);}
        boolean terminal(){return "PILOT_VERIFIED".equals(state)||"ROLLED_BACK".equals(state)||"NOT_SWITCHED".equals(state);}
        boolean fresh(){
            long elapsed=SystemClock.elapsedRealtime()-tick,delta=System.currentTimeMillis()-wall;
            return offered()&&elapsed>=0&&delta>=0&&Math.abs(elapsed-delta)<=2000&&
                until>wall/1000&&until-wall/1000<=240&&wall+Math.max(elapsed,delta)<until*1000;
        }
        JSONObject confirmation()throws Exception{
            need(fresh());return new Link(this).query().put("authority",authority).put("sourceRevision",revision)
                .put("artifactSha256",artifact).put("confirmAction",action);
        }
    }
    /** Retained readback identity only. Cannot reconstruct consent or execute. */
    static final class Link {
        final String id,hash,ownerEpoch,binding;
        final long maxUntil;
        Link(Card c){this(c.id,c.hash,c.ownerEpoch,c.binding,c.until);}
        private Link(String id,String hash,String ownerEpoch,String binding,long maxUntil){
            this.id=id;this.hash=hash;this.ownerEpoch=ownerEpoch;this.binding=binding;this.maxUntil=maxUntil;
        }
        static Link load(SharedPreferences prefs)throws Exception{
            if(!prefs.contains(PENDING))return null;
            JSONObject v=parse(prefs.getString(PENDING,""),"operationId","planHash","ownerEpoch","binding","maxUntil");
            return new Link(hash(v,"operationId"),hash(v,"planHash"),epoch(v),hash(v,"binding"),integer(v,"maxUntil"));
        }
        JSONObject query()throws Exception{return new JSONObject().put("operationId",id).put("planHash",hash).put("ownerEpoch",ownerEpoch);}
        boolean matches(Link other){return other!=null&&id.equals(other.id)&&hash.equals(other.hash)&&ownerEpoch.equals(other.ownerEpoch)&&
            binding.equals(other.binding)&&maxUntil==other.maxUntil;}
        boolean matches(Card c){return c!=null&&id.equals(c.id)&&hash.equals(c.hash)&&ownerEpoch.equals(c.ownerEpoch)&&
            binding.equals(c.binding)&&c.until<=maxUntil;}
        static boolean closed(SharedPreferences prefs,String id)throws Exception{
            String prior=prefs.getString(CLOSED,"");
            need(prior.isEmpty()||hex(prior,64));return prior.equals(id);
        }
        boolean saveNew(SharedPreferences prefs)throws Exception{
            synchronized(OperationHistory.class){
                if(load(prefs)!=null||closed(prefs,id))return false;
                return prefs.edit().putString(PENDING,query().put("binding",binding).put("maxUntil",maxUntil).toString()).commit()
                    &&matches(load(prefs));
            }
        }
        boolean close(SharedPreferences prefs,Card result)throws Exception{
            synchronized(OperationHistory.class){
                if(!matches(load(prefs))||!matches(result)||!result.terminal()||result.receipt.isEmpty())return false;
                return prefs.edit().putString(CLOSED,id).remove(PENDING).commit()&&load(prefs)==null&&closed(prefs,id);
            }
        }
    }
    /** Exact native token; the WebView cannot choose an operation ID or payload. */
    static final class Call {
        final String op,payload;
        final Card card;final Link link;
        private Call(String op,JSONObject body,Card card,Link link)throws Exception{
            this.op=op;this.card=card;this.link=link;
            payload=new JSONObject().put("op",op).put("method","POST").put("body",body).toString();
        }
        static Call offer()throws Exception{return new Call(OFFER,new JSONObject(),null,null);}
        static Call approve(Card card,Link link)throws Exception{
            need(card!=null&&link!=null&&link.matches(card));return new Call(EXECUTE,card.confirmation(),card,link);
        }
        static Call status(Link link)throws Exception{need(link!=null);return new Call(STATUS,link.query(),null,link);}
        boolean matches(JSONObject raw){return payload.equals(raw.toString());}
        void guard(SharedPreferences prefs,boolean mutationsClear)throws Exception{
            Link saved=Link.load(prefs);
            if(OFFER.equals(op)){need(mutationsClear&&saved==null);return;}
            need(link!=null&&link.matches(saved));
            if(EXECUTE.equals(op))need(mutationsClear&&card!=null&&card.fresh()&&link.matches(card)&&!Link.closed(prefs,link.id));
            else need(STATUS.equals(op));
        }
    }
}
