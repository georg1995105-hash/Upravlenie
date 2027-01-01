package pro.veor.upravlenie;

import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import org.json.JSONObject;

/** One readback obligation, never an executable command. Only the local APK uses this file. */
final class ArchiveFence {
    private static String permit;
    private static boolean uncertain;
    private final File path;
    ArchiveFence(File dir){ path=new File(dir,"enrollment-archive-v1"); }

    private static String hash(String value) throws Exception {
        if(value==null || value.length()>8192)throw new IOException();
        byte[] bytes=MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        StringBuilder out=new StringBuilder(64);
        for(byte b:bytes)out.append(Integer.toHexString((b&255)|256).substring(1));
        return out.toString();
    }
    private static void require(boolean v) throws IOException { if(!v)throw new IOException(); }
    private static void fields(JSONObject x) throws Exception {
        require(x.length()==7);
        for(String k:new String[]{"id","tag","expectedRevision","identity","receipt"}){
            require(x.get(k) instanceof String);
            String v=x.getString(k);
            if("receipt".equals(k) && v.isEmpty())continue;
            require(v.matches(("id".equals(k)||"tag".equals(k))?"[a-f0-9]{32}":"[a-f0-9]{64}"));
        }
        for(String k:new String[]{"attemptedAt","expiresAt"})
            require((x.get(k) instanceof Integer||x.get(k) instanceof Long)&&x.getLong(k)>0&&x.getLong(k)<253402300800L);
        long ttl=x.getLong("expiresAt")-x.getLong("attemptedAt");
        require(ttl>0&&ttl<=120);
    }
    private JSONObject read() throws Exception {
        require(!uncertain);
        if(!path.exists() && !new File(path+".bak").exists()){
            require(!new File(path+".new").exists());
            require(path.getParentFile().isDirectory() && path.getParentFile().canRead());
            return null;
        }
        require(path.length()<=2048 && new File(path+".bak").length()<=2048);
        byte[] raw=new AtomicFile(path).readFully();
        require(raw.length>0&&raw.length<=2048);
        String s=new String(raw,StandardCharsets.UTF_8);
        if("{}".equals(s))return null;
        JSONObject x=new JSONObject(s);
        fields(x);
        require(x.toString().equals(s));
        return x;
    }
    private void save(JSONObject record) throws Exception {
        if(record!=null)fields(record);
        String s=record==null?"{}":record.toString();
        AtomicFile file=new AtomicFile(path);
        FileOutputStream out=null;
        try{
            out=file.startWrite();
            out.write(s.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
            file.finishWrite(out);
            out=null;
            JSONObject verify=read();
            require(s.equals(verify==null?"{}":verify.toString()));
        }catch(Exception e){
            uncertain=true;
            if(out!=null)file.failWrite(out);
            throw e;
        }
    }
    String pending(){
        synchronized(ArchiveFence.class){
            try{JSONObject v=read();return v==null?"":v.toString();}
            catch(Exception e){return "!";}
        }
    }
    String arm(String id,String revision,String proof,String identity,long expiry){
        synchronized(ArchiveFence.class){
            try{
                require(read()==null&&proof!=null&&proof.matches("[0-9a-f]{64}"));
                String tag=UUID.randomUUID().toString().replace("-","");
                long now=System.currentTimeMillis()/1000;
                JSONObject x=new JSONObject().put("tag",tag).put("id",id)
                    .put("expectedRevision",revision).put("identity",hash(identity))
                    .put("attemptedAt",now).put("expiresAt",expiry).put("receipt","");
                save(x);
                permit=hash(tag+proof);
                return x.toString();
            }catch(Exception e){return "!";}
        }
    }
    private static boolean valid(JSONObject x,JSONObject body,String ticket,long now) throws Exception {
        return ticket!=null && x!=null && x.getString("receipt").isEmpty()
            && now>=x.getLong("attemptedAt") && now<x.getLong("expiresAt")
            && body!=null && body.length()==4
            && "ARCHIVE_ENROLLMENT_ONLY".equals(body.opt("confirmAction"))
            && x.getString("id").equals(body.opt("workflowId"))
            && x.getString("expectedRevision").equals(body.opt("expectedRevision"))
            && body.opt("proofHash") instanceof String
            && ticket.equals(hash(x.getString("tag")+body.getString("proofHash")));
    }
    static final class Grant {
        private final String ticket;
        private final long until;
        private Grant(String digest,long deadline){ticket=digest;until=deadline;}
    }
    Grant consume(JSONObject body){
        synchronized(ArchiveFence.class){
            String ticket=permit;
            permit=null;
            try{
                JSONObject x=read();
                long tick=android.os.SystemClock.elapsedRealtime();
                long wall=System.currentTimeMillis();
                if(!valid(x,body,ticket,wall/1000))return null;
                return new Grant(ticket,tick+x.getLong("expiresAt")*1000-wall);
            }catch(Exception e){return null;}
        }
    }
    boolean current(Grant grant,JSONObject body){
        synchronized(ArchiveFence.class){
            try{
                JSONObject x=read();
                return grant!=null && permit==null &&
                    valid(x,body,grant.ticket,System.currentTimeMillis()/1000)
                    && android.os.SystemClock.elapsedRealtime()<grant.until;
            }catch(Exception e){return false;}
        }
    }
    boolean matches(String tag,String identity){
        synchronized(ArchiveFence.class){
            try{ JSONObject x=read();return x!=null && x.getString("tag").equals(tag)
                    && x.getString("identity").equals(hash(identity)); }
            catch(Exception e){return false;}
        }
    }
    boolean acknowledge(String tag,String receipt){
        synchronized(ArchiveFence.class){
            try{
                JSONObject x=read();
                require(x!=null&&x.getString("tag").equals(tag)&&receipt!=null&&receipt.matches("[a-f0-9]{64}"));
                require(permit==null&&x.getString("receipt").isEmpty());
                save(x.put("receipt",receipt));
                return true;
            }catch(Exception e){return false;}
        }
    }
    boolean clear(String tag,String expectedReceipt){
        synchronized(ArchiveFence.class){
            try{
                JSONObject x=read();
                require(x!=null && x.getString("tag").equals(tag) && x.getString("receipt").equals(expectedReceipt));
                permit=null;
                save(null);
                return true;
            }catch(Exception e){return false;}
        }
    }
}
