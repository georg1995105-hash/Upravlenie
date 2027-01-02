package pro.veor.upravlenie;

import android.content.SharedPreferences;
import android.util.JsonReader;
import android.util.JsonToken;
import java.io.IOException;
import java.io.StringReader;
import java.util.HashSet;
import org.json.JSONObject;

/** Native-only role consent protocol. Not a grant, role status or install authority. */
final class RoleApproval {
    static final String PENDING="role.approval.pending.v1";
    static final String OFFER="roleOffer", APPROVE="roleApprove", STATUS="roleStatus";
    static final String ROLE="monitor.passive-shadow-status.v1";
    private RoleApproval(){}
    static long now(){return System.currentTimeMillis()/1000;}
    static void need(boolean ok)throws IOException{if(!ok)throw new IOException("invalid role evidence");}
    static boolean reserved(String op){
        if(op==null)return false;
        String s=op.toLowerCase(java.util.Locale.ROOT);
        return s.contains("roleoffer")||s.contains("roleapprove")||s.contains("rolestatus");
    }
    static boolean preparation(String id){return id!=null&&id.matches("[A-Za-z0-9._:-]{1,100}");}
    private static String text(JSONObject v,String name,String pattern)throws Exception{
        Object x=v.get(name);need(x instanceof String&&((String)x).matches(pattern));return (String)x;
    }
    private static long integer(JSONObject v,String name)throws Exception{
        Object x=v.get(name);need(x instanceof Integer||x instanceof Long);
        long n=((Number)x).longValue();need(n>0&&n<=253402300799L);return n;
    }
    private static boolean flag(JSONObject v,String name)throws Exception{
        Object x=v.get(name);need(x instanceof Boolean);return (Boolean)x;
    }
    /** No duplicate/unknown fields, no coercion, no signed-plan data from JS. */
    private static JSONObject parse(String raw,String... keys)throws Exception{
        need(raw!=null&&raw.length()>0&&raw.length()<=4096);
        HashSet<String> remaining=new HashSet<>(java.util.Arrays.asList(keys));
        JSONObject out=new JSONObject();
        try(JsonReader r=new JsonReader(new StringReader(raw))){
            r.setLenient(false);r.beginObject();
            while(r.hasNext()){
                String name=r.nextName();need(remaining.remove(name));
                JsonToken type=r.peek();
                if(type==JsonToken.STRING)out.put(name,r.nextString());
                else if(type==JsonToken.BOOLEAN)out.put(name,r.nextBoolean());
                else if(type==JsonToken.NUMBER){
                    String n=r.nextString();need(n.matches("[1-9][0-9]{0,11}"));out.put(name,Long.parseLong(n));
                }else throw new IOException("invalid role scalar");
            }
            r.endObject();need(remaining.isEmpty()&&r.peek()==JsonToken.END_DOCUMENT);
        }
        return out;
    }
    static final class Card {
        final String id,hash,ref,prep,intent,host,fingerprint,source,revision,action,status;
        final long expires;
        Card(String raw,String requested)throws Exception{
            JSONObject v=parse(raw,"operationId","planHash","roleRef","preparationId","intent","role",
                    "host","fingerprint","sourceSha","sourceRevision","confirmAction","expiresAt",
                    "status","requiresConfirmation");
            id=text(v,"operationId","[a-f0-9]{32}");hash=text(v,"planHash","[a-f0-9]{64}");
            ref=text(v,"roleRef","[a-f0-9]{64}");prep=text(v,"preparationId","[A-Za-z0-9._:-]{1,100}");
            need(preparation(requested)&&prep.equals(requested)&&ROLE.equals(v.get("role")));
            intent=text(v,"intent","install|detach");
            host=text(v,"host","[0-9a-fA-F:.]{3,46}");need(host.contains(".")||host.contains(":"));
            fingerprint=text(v,"fingerprint","[a-f0-9]{64}");
            source=text(v,"sourceSha","[a-f0-9]{64}");revision=text(v,"sourceRevision","[a-f0-9]{40}");
            action=text(v,"confirmAction","install_passive_monitor_role|detach_passive_monitor_role");
            need(action.equals("install".equals(intent)?"install_passive_monitor_role":"detach_passive_monitor_role"));
            status=text(v,"status","OFFERED|APPROVED");
            need(flag(v,"requiresConfirmation")=="OFFERED".equals(status));
            expires=integer(v,"expiresAt");need(fresh());
        }
        boolean offered(){return "OFFERED".equals(status);}
        boolean fresh(){long t=now();return t<expires&&expires-t<=300;}
        boolean approvedReply(Card next){
            return next!=null&&!next.offered()&&id.equals(next.id)&&hash.equals(next.hash)&&ref.equals(next.ref)
                &&prep.equals(next.prep)&&intent.equals(next.intent)&&host.equals(next.host)
                &&fingerprint.equals(next.fingerprint)&&source.equals(next.source)&&revision.equals(next.revision)
                &&action.equals(next.action)&&next.expires<=expires;
        }
        JSONObject confirmation()throws Exception{
            need(offered()&&fresh());
            return new Link(this).query().put("confirmAction",action);
        }
    }
    /** Durable exact readback reference, never a reusable approval. */
    static final class Link {
        final String id,hash,ref,prep;
        Link(Card card){this(card.id,card.hash,card.ref,card.prep);}
        private Link(String id,String hash,String ref,String prep){
            this.id=id;this.hash=hash;this.ref=ref;this.prep=prep;
        }
        static Link load(SharedPreferences prefs)throws Exception{
            if(!prefs.contains(PENDING))return null;
            JSONObject v=parse(prefs.getString(PENDING,""),"operationId","planHash","roleRef","preparationId");
            return new Link(text(v,"operationId","[a-f0-9]{32}"),text(v,"planHash","[a-f0-9]{64}"),
                text(v,"roleRef","[a-f0-9]{64}"),text(v,"preparationId","[A-Za-z0-9._:-]{1,100}"));
        }
        JSONObject query()throws Exception{return new JSONObject().put("operationId",id).put("planHash",hash).put("roleRef",ref);}
        boolean matches(Link other){return other!=null&&id.equals(other.id)&&hash.equals(other.hash)&&ref.equals(other.ref)&&prep.equals(other.prep);}
        boolean saveNew(SharedPreferences prefs)throws Exception{
            synchronized(OperationHistory.class){
                if(load(prefs)!=null)return false;
                return prefs.edit().putString(PENDING,query().put("preparationId",prep).toString()).commit()
                    &&matches(load(prefs));
            }
        }
        boolean clearVerified(SharedPreferences prefs,Status status)throws Exception{
            synchronized(OperationHistory.class){
                if(!matches(load(prefs))||status==null||!matches(status.link)||!status.verified())return false;
                return prefs.edit().remove(PENDING).commit()&&load(prefs)==null;
            }
        }
    }
    static final class Status {
        final Link link;
        final String approval,operation,receipt;
        Status(String raw,Link expected)throws Exception{
            // Exact supported schemas; receipt only accompanies a historical verified chain.
            JSONObject v;
            try{v=parse(raw,"operationId","planHash","roleRef","approvalStatus","operationStatus","historical","resubmit","receiptSha");}
            catch(Exception ignored){v=parse(raw,"operationId","planHash","roleRef","approvalStatus","operationStatus","historical","resubmit");}
            need(expected.id.equals(text(v,"operationId","[a-f0-9]{32}"))&&
                expected.hash.equals(text(v,"planHash","[a-f0-9]{64}"))&&
                expected.ref.equals(text(v,"roleRef","[a-f0-9]{64}"))&&flag(v,"historical")&&!flag(v,"resubmit"));
            approval=text(v,"approvalStatus","OFFERED|APPROVED|EXPIRED");
            operation=text(v,"operationStatus","UNRESOLVED|HOLD|VERIFIED");
            receipt=v.has("receiptSha")?text(v,"receiptSha","[a-f0-9]{64}"):"";
            need(("VERIFIED".equals(operation))==!receipt.isEmpty());
            need(!"VERIFIED".equals(operation)||!"OFFERED".equals(approval));
            link=expected;
        }
        boolean verified(){return "VERIFIED".equals(operation)&&!receipt.isEmpty();}
    }
    /** Sole native call token, no raw command accepted from the WebView. */
    static final class Call {
        final String op,payload;
        final Card card;
        final Link link;
        private Call(String op,JSONObject body,Card card,Link link)throws Exception{
            this.op=op;this.card=card;this.link=link;
            payload=new JSONObject().put("op",op).put("method","POST").put("body",body).toString();
        }
        static Call offer(String prep)throws Exception{
            need(preparation(prep));return new Call(OFFER,new JSONObject().put("preparationId",prep),null,null);
        }
        static Call approve(Card card,Link link)throws Exception{
            need(card!=null&&link!=null&&link.matches(new Link(card)));
            return new Call(APPROVE,card.confirmation(),card,link);
        }
        static Call status(Link link)throws Exception{
            need(link!=null);return new Call(STATUS,link.query(),null,link);
        }
        boolean matches(JSONObject raw){return payload.equals(raw.toString());}
        void guard(SharedPreferences prefs,boolean mutationsClear)throws Exception{
            Link saved=Link.load(prefs);
            if(OFFER.equals(op)){need(mutationsClear&&saved==null);return;}
            need(link!=null&&link.matches(saved));
            if(APPROVE.equals(op))need(mutationsClear&&card!=null&&card.offered()&&card.fresh()&&link.matches(new Link(card)));
            else need(STATUS.equals(op));
        }
    }
}
