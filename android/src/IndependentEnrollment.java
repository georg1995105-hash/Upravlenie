package pro.veor.upravlenie;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.*;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.*;
import java.security.spec.ECGenParameterSpec;
import java.util.*;

/** Optional, explicitly requested read-only observer enrollment. No owner key is used here.
 * Only signed resources enable the profile. A native authenticated owner transport supplies the
 * four typed operations; if the route/issuer is absent the existing reader identity is untouched. */
final class IndependentEnrollment {
    static final String SECOND="phantom-independent-observer-reader-v1-next";
    static final String STORE="isolated-observer-enrollment-v1";
    static final String CHALLENGE="observerEnrollmentChallenge", ISSUE="observerEnrollmentIssue",
        CONFIRM="observerEnrollmentConfirm", RETIRE="observerEnrollmentRetire";
    static final String MARKER="OBS-ENROLL-1";
    private IndependentEnrollment(){}
    interface Exchange {JSONObject call(String op,JSONObject body)throws Exception;}
    interface Gate {void check()throws Exception;}
    interface ReadEffect {void run()throws Exception;}
    static final Object IDENTITY_LOCK=new Object();
    private static long readerRevision=1;
    static long revision(){synchronized(IDENTITY_LOCK){return readerRevision;}}
    // No network is performed under this lock. It couples a completed read to the
    // exact active identity at capture; old revoked leaves cannot erase a new incident.
    static boolean applyIfCurrent(IndependentObservation.Peer peer,ReadEffect effect)throws Exception{
        synchronized(IDENTITY_LOCK){
            if(peer==null||peer.readerRevision<=0||peer.readerRevision!=readerRevision)return false;
            effect.run();return true;
        }
    }
    static final class Result {final boolean retired;Result(boolean retired){this.retired=retired;}}
    static boolean reserved(String op){
        return op!=null&&op.toLowerCase(Locale.ROOT).contains("observerenrollment");
    }
    static boolean exact(String op){return CHALLENGE.equals(op)||ISSUE.equals(op)||CONFIRM.equals(op)||RETIRE.equals(op);}
    static String hex(byte[] bytes){StringBuilder s=new StringBuilder();for(byte b:bytes)s.append(String.format(Locale.ROOT,"%02x",b&255));return s.toString();}
    static String sha(byte[] bytes)throws Exception{return hex(MessageDigest.getInstance("SHA-256").digest(bytes));}
    static byte[] ascii(String s){return s.getBytes(StandardCharsets.US_ASCII);}
    static String b64(byte[] b){return Base64.encodeToString(b,Base64.NO_WRAP);}
    static byte[] un64(String s,int max)throws Exception{
        if(s==null||s.length()>((max+2)/3)*4||!s.matches("[A-Za-z0-9+/]+={0,2}"))throw new IOException();
        byte[] b=Base64.decode(s,Base64.DEFAULT);
        if(b.length==0||b.length>max||!b64(b).equals(s))throw new IOException();return b;
    }
    static byte[] raw(Context c,String name,int max)throws Exception{
        int id=c.getResources().getIdentifier(name,"raw",c.getPackageName());if(id==0)throw new IOException();
        try(InputStream s=c.getResources().openRawResource(id);ByteArrayOutputStream o=new ByteArrayOutputStream()){
            byte[] buf=new byte[512];int n;while((n=s.read(buf))!=-1){if(o.size()+n>max)throw new IOException();o.write(buf,0,n);}return o.toByteArray();
        }
    }
    static X509Certificate cert(byte[] der)throws Exception{
        ByteArrayInputStream stream=new ByteArrayInputStream(der);
        X509Certificate c=(X509Certificate)CertificateFactory.getInstance("X.509").generateCertificate(stream);
        if(stream.available()!=0)throw new IOException();return c;
    }
    static void ca(X509Certificate c)throws Exception{
        c.checkValidity();boolean[] bits=c.getKeyUsage();
        if(c.getBasicConstraints()<0 || (bits!=null&&(bits.length<=5||!bits[5])))throw new IOException();
    }
    static final class Profile{
        final URI uri;final String origin,digest;final X509Certificate server,client;
        Profile(String origin,X509Certificate server,X509Certificate client,String packageName)throws Exception{
            URI u=URI.create(origin);String canonical=u.getHost()==null?"":"https://"+u.getHost().toLowerCase(Locale.ROOT)+(u.getPort()==-1?"":":"+u.getPort());
            if(!"https".equals(u.getScheme())||u.getHost()==null||u.getUserInfo()!=null||u.getQuery()!=null||u.getFragment()!=null||
                !("".equals(u.getRawPath())||"/".equals(u.getRawPath()))||
                !(origin.equals(canonical)||origin.equals(canonical+"/"))||u.getPort()==0||u.getPort()>65535)throw new IOException();
            ca(server);ca(client);if(server.equals(client))throw new IOException();this.uri=URI.create(canonical);this.origin=canonical;this.server=server;this.client=client;
            digest=sha(ascii("OBS-ENROLL-PROFILE-1\n"+canonical+"\n"+sha(server.getEncoded())+"\n"+sha(client.getEncoded())+"\n"+packageName+"\n"));
        }
    }
    static Profile profile(Context c)throws Exception{
        if(!MARKER.equals(new String(raw(c,"observer_enrollment",64),StandardCharsets.US_ASCII).trim()))throw new IOException();
        return new Profile(new String(raw(c,"observer_origin",512),StandardCharsets.US_ASCII).trim(),
            cert(raw(c,"observer_trust",16384)),cert(raw(c,"observer_client_ca",16384)),c.getPackageName());
    }
    static boolean available(Context c){try{profile(c);return true;}catch(Exception e){return false;}}
    static SharedPreferences prefs(Context c){return c.getSharedPreferences(STORE,Context.MODE_PRIVATE);}
    static String activeAlias(Context c){
        SharedPreferences p=prefs(c);String selected=p.getString("active",null);
        if(selected==null)return IndependentProfile.ALIAS; // existing independent-reader identity only, not owner-v1
        if(!IndependentProfile.ALIAS.equals(selected)&&!SECOND.equals(selected))return null;
        try{return profile(c).digest.equals(p.getString("profile",""))?selected:null;}
        catch(Exception unavailable){return null;}
    }
    static boolean verifyActive(Context c,String alias,X509Certificate[] chain)throws Exception{
        SharedPreferences p=prefs(c);
        if(p.getString("active",null)==null)return IndependentProfile.ALIAS.equals(alias);
        if(!alias.equals(activeAlias(c))||!sha(chain[0].getEncoded()).equals(p.getString("leaf","")))return false;
        validateChain(profile(c),chain,chain[0].getPublicKey().getEncoded());return true;
    }
    static KeyStore keys()throws Exception{KeyStore k=KeyStore.getInstance("AndroidKeyStore");k.load(null);return k;}
    static X509Certificate[] chain(KeyStore k,String slot)throws Exception{
        java.security.cert.Certificate[] raw=k.getCertificateChain(slot);
        if(raw==null||raw.length<1||raw.length>8)throw new IOException();
        X509Certificate[] out=new X509Certificate[raw.length];for(int i=0;i<raw.length;i++)out[i]=(X509Certificate)raw[i];return out;
    }
    static byte[] sign(PrivateKey k,byte[] bytes)throws Exception{
        if(k==null||k.getEncoded()!=null||!"EC".equalsIgnoreCase(k.getAlgorithm()))throw new IOException();
        Signature s=Signature.getInstance("SHA256withECDSA");s.initSign(k);s.update(bytes);return s.sign();
    }
    static byte[] join(byte[]... parts)throws Exception{
        ByteArrayOutputStream out=new ByteArrayOutputStream();for(byte[] p:parts)out.write(p);return out.toByteArray();
    }
    static byte[] der(int tag,byte[] bytes)throws Exception{
        ByteArrayOutputStream out=new ByteArrayOutputStream();out.write(tag);
        if(bytes.length<128)out.write(bytes.length);else{
            int n=bytes.length,l=0;while(n!=0){l++;n>>>=8;}
            out.write(0x80|l);for(int i=l-1;i>=0;i--)out.write((bytes.length>>>(8*i))&255);
        }out.write(bytes);return out.toByteArray();
    }
    static byte[] csrInfo(byte[] spki)throws Exception{
        // Fixed empty PKCS#10 attributes; no requested SAN/extensions or caller subject.
        byte[] cn=der(0x30,join(der(6,new byte[]{0x55,0x04,0x03}),der(0x0c,ascii("PHANTOM independent observer"))));
        return der(0x30,join(der(2,new byte[]{0}),der(0x30,der(0x31,cn)),spki,der(0xa0,new byte[0])));
    }
    static byte[] csr(PrivateKey key,byte[] spki)throws Exception{
        byte[] info=csrInfo(spki);
        byte[] alg=der(0x30,der(6,new byte[]{0x2a,(byte)0x86,0x48,(byte)0xce,0x3d,0x04,0x03,0x02}));
        return der(0x30,join(info,alg,der(3,join(new byte[]{0},sign(key,info)))));
    }
    static final class Stage{
        final String alias,previous,csrHash;final byte[] spki,csr;
        Stage(String alias,String previous,byte[] spki,byte[] csr)throws Exception{this.alias=alias;this.previous=previous;this.spki=spki;this.csr=csr;this.csrHash=sha(csr);}
    }
    static Stage stage(Context c,Profile p)throws Exception{
        KeyStore k=keys();String active=activeAlias(c);if(active==null)throw new IOException();
        String previous="";
        if(k.isKeyEntry(active)){
            X509Certificate[] old=chain(k,active);
            try{validateChain(p,old,old[0].getPublicKey().getEncoded());previous=sha(old[0].getEncoded());}
            catch(Exception notEnrolled){
                // If a committed profile exists, do not silently replace/bypass it.
                if(prefs(c).getString("active",null)!=null)throw new IOException();
            }
        }
        String slot=IndependentProfile.ALIAS.equals(active)?SECOND:IndependentProfile.ALIAS;
        if(slot.equals(active))throw new IOException();
        // This is the explicitly selected inactive slot only. The current reader remains intact.
        if(k.containsAlias(slot))k.deleteEntry(slot);
        KeyPairGenerator gen=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore");
        gen.initialize(new KeyGenParameterSpec.Builder(slot,KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_NONE,KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA384,KeyProperties.DIGEST_SHA512)
            .build());
        KeyPair pair=gen.generateKeyPair();PrivateKey key=pair.getPrivate();
        byte[] spki=pair.getPublic().getEncoded();return new Stage(slot,previous,spki,csr(key,spki));
    }
    static void validateChain(Profile p,X509Certificate[] chain,byte[] expected)throws Exception{
        if(chain.length<1||chain.length>8||!MessageDigest.isEqual(expected,chain[0].getPublicKey().getEncoded()))throw new IOException();
        X509Certificate leaf=chain[0];boolean[] keyUsage=leaf.getKeyUsage();List<String> eku=leaf.getExtendedKeyUsage();
        if(leaf.getBasicConstraints()>=0||eku==null||eku.size()!=1||!eku.contains("1.3.6.1.5.5.7.3.2")||
            keyUsage==null||keyUsage.length==0||!keyUsage[0])throw new IOException();
        Collection<List<?>> names=leaf.getSubjectAlternativeNames();boolean bound=false;
        if(names!=null)for(List<?> row:names)if(row.size()==2&&Integer.valueOf(6).equals(row.get(0))&&
            ("urn:phantom:observer-profile:"+p.digest).equals(row.get(1)))bound=true;
        if(!bound||names.size()!=1)throw new IOException();
        for(int i=1;i<keyUsage.length;i++)if(keyUsage[i])throw new IOException();
        List<X509Certificate> path=new ArrayList<>(Arrays.asList(chain));
        for(X509Certificate x:path)x.checkValidity();
        if(path.get(path.size()-1).equals(p.client))path.remove(path.size()-1);
        if(path.isEmpty())throw new IOException();
        PKIXParameters params=new PKIXParameters(Collections.singleton(new TrustAnchor(p.client,null)));
        params.setRevocationEnabled(false); // The endpoint's live exact leaf ACL independently checks revocation for every request.
        CertPathValidator.getInstance("PKIX").validate(CertificateFactory.getInstance("X.509").generateCertPath(path),params);
    }
    static X509Certificate[] installChain(Context c,Profile p,Stage st,JSONArray values,String wanted)throws Exception{
        if(values==null||values.length()<1||values.length()>7||!wanted.matches("[a-f0-9]{64}"))throw new IOException();
        ArrayList<X509Certificate> list=new ArrayList<>();
        for(int i=0;i<values.length();i++){
            byte[] bytes=un64(values.getString(i),4096);
            X509Certificate x=cert(bytes);if(!MessageDigest.isEqual(bytes,x.getEncoded()))throw new IOException();list.add(x);
        }
        if(!list.get(list.size()-1).equals(p.client))list.add(p.client);
        X509Certificate[] certs=list.toArray(new X509Certificate[0]);validateChain(p,certs,st.spki);
        if(!wanted.equals(sha(certs[0].getEncoded()))||st.alias.equals(activeAlias(c)))throw new IOException();
        KeyStore k=keys();PrivateKey key=(PrivateKey)k.getKey(st.alias,null);
        if(!MessageDigest.isEqual(k.getCertificate(st.alias).getPublicKey().getEncoded(),st.spki))throw new IOException();
        // AndroidKeyStore replaces only the certificate chain of this existing key entry.
        if(key==null||key.getEncoded()!=null)throw new IOException();
        k.setKeyEntry(st.alias,key,null,certs);
        KeyStore loaded=keys();X509Certificate[] actual=chain(loaded,st.alias);validateChain(p,actual,st.spki);
        if(!wanted.equals(sha(actual[0].getEncoded())))throw new IOException();
        byte[] msg=ascii("OBS-ENROLL-LOCAL-KEY-CHECK-1\n"+wanted+"\n");
        Signature verify=Signature.getInstance("SHA256withECDSA");verify.initVerify(actual[0].getPublicKey());verify.update(msg);
        if(!verify.verify(sign((PrivateKey)loaded.getKey(st.alias,null),msg)))throw new IOException();
        return actual;
    }
    static JSONObject body(String profile,String challenge,String previous)throws Exception{
        return new JSONObject().put("profile",profile).put("challenge",challenge).put("previous",previous);
    }
    static void fields(JSONObject v,String... names)throws Exception{
        if(v==null||v.length()!=names.length)throw new IOException();
        for(String name:names)if(!v.has(name))throw new IOException();
    }
    static String string(JSONObject v,String name,String regex)throws Exception{
        Object x=v.get(name);if(!(x instanceof String)||!((String)x).matches(regex))throw new IOException();return (String)x;
    }
    static long integer(JSONObject v,String key)throws Exception{
        Object x=v.get(key);if(!(x instanceof Integer)&&!(x instanceof Long))throw new IOException();return ((Number)x).longValue();
    }
    static void match(JSONObject v,String key,String expected)throws Exception{
        if(!(v.get(key) instanceof String)||!expected.equals(v.getString(key)))throw new IOException();
    }
    static void same(JSONObject v,Profile p,Stage st,String challenge)throws Exception{
        match(v,"profile",p.digest);match(v,"challenge",challenge);match(v,"previous",st.previous);
    }
    static byte[] proofData(String kind,Profile p,String challenge,String value,String previous){
        return ascii("OBS-ENROLL-"+kind+"-1\n"+p.digest+"\n"+challenge+"\n"+value+"\n"+previous+"\n");
    }
    static String proof(Stage st,String kind,Profile p,String challenge,String value)throws Exception{
        return b64(sign((PrivateKey)keys().getKey(st.alias,null),proofData(kind,p,challenge,value,st.previous)));
    }
    static JSONObject verifiedCall(Exchange transport,Gate gate,String op,JSONObject b)throws Exception{
        gate.check();if(!exact(op))throw new IOException();JSONObject reply=transport.call(op,b);gate.check();return reply;
    }
    static synchronized Result enroll(Context c,Exchange transport,Gate gate)throws Exception{
        gate.check();Profile p=profile(c);Stage st=stage(c,p);gate.check();
        JSONObject challenge=verifiedCall(transport,gate,CHALLENGE,new JSONObject().put("profile",p.digest)
            .put("origin",p.origin).put("csr",b64(st.csr)).put("previous",st.previous));
        fields(challenge,"profile","challenge","previous","csrHash","expires");
        String id=string(challenge,"challenge","[a-f0-9]{32}");same(challenge,p,st,id);match(challenge,"csrHash",st.csrHash);
        long now=System.currentTimeMillis()/1000,until=integer(challenge,"expires");
        if(until<=now||until>now+300)throw new IOException();
        JSONObject issue=verifiedCall(transport,gate,ISSUE,body(p.digest,id,st.previous)
            .put("csr",b64(st.csr)).put("proof",proof(st,"ISSUE",p,id,st.csrHash)));
        fields(issue,"profile","challenge","previous","csrHash","leaf","expires","chain");
        same(issue,p,st,id);match(issue,"csrHash",st.csrHash);
        String leaf=string(issue,"leaf","[a-f0-9]{64}");long expiry=integer(issue,"expires");now=System.currentTimeMillis()/1000;
        if(expiry<=now||expiry>now+90L*86400)throw new IOException();
        gate.check();if(System.currentTimeMillis()/1000>=until)throw new IOException();X509Certificate[] installed=installChain(c,p,st,issue.getJSONArray("chain"),leaf);
        if(installed[0].getNotAfter().getTime()/1000!=expiry)throw new IOException();
        gate.check();if(System.currentTimeMillis()/1000>=until)throw new IOException();
        // Prove the exact new identity and fixed independent route before any active pointer change.
        IndependentObservation.Peer candidate=IndependentProfile.peer(p.uri,p.server,
            (PrivateKey)keys().getKey(st.alias,null),installed,st.alias);
        String wire=IndependentObservation.read(candidate);now=System.currentTimeMillis()/1000;
        IndependentObservation.accept(wire,now,0,"unknown",0,0);if(now>=until)throw new IOException();
        JSONObject confirmed=verifiedCall(transport,gate,CONFIRM,body(p.digest,id,st.previous).put("leaf",leaf)
            .put("proof",proof(st,"CONFIRM",p,id,leaf)));
        fields(confirmed,"profile","challenge","previous","leaf","confirmed");same(confirmed,p,st,id);
        match(confirmed,"leaf",leaf);if(!Boolean.TRUE.equals(confirmed.get("confirmed")))throw new IOException();
        gate.check();if(System.currentTimeMillis()/1000>=until)throw new IOException();activate(c,p,st,leaf); // The old leaf is not retired before this durable local commit.
        boolean retired=st.previous.isEmpty();
        if(!retired)try{
            JSONObject response=verifiedCall(transport,gate,RETIRE,body(p.digest,id,st.previous).put("leaf",leaf)
                .put("proof",proof(st,"RETIRE",p,id,leaf)));
            fields(response,"profile","challenge","previous","leaf","retired");same(response,p,st,id);match(response,"leaf",leaf);
            retired=Boolean.TRUE.equals(response.get("retired"));
        }catch(Exception pending){/* New identity is committed; old admission may remain until explicit retirement/expiry. */}
        return new Result(retired);
    }
    static void activate(Context c,Profile p,Stage st,String leaf)throws Exception{
        synchronized(IDENTITY_LOCK){
        if(st.alias.equals(activeAlias(c)))throw new IOException();
        X509Certificate[] actual=chain(keys(),st.alias);validateChain(p,actual,st.spki);
        if(!sha(actual[0].getEncoded()).equals(leaf))throw new IOException();
        SharedPreferences store=prefs(c);String old=store.getString("active",null),oldProfile=store.getString("profile",null),oldLeaf=store.getString("leaf",null);
        if(!store.edit().putString("active",st.alias).putString("profile",p.digest).putString("leaf",leaf).commit()){
            // Android updates the in-memory map before disk commit. Restore it on a failed commit.
            SharedPreferences.Editor restore=store.edit();
            if(old==null)restore.remove("active");else restore.putString("active",old);
            if(oldProfile==null)restore.remove("profile");else restore.putString("profile",oldProfile);
            if(oldLeaf==null)restore.remove("leaf");else restore.putString("leaf",oldLeaf);
            restore.commit();throw new IOException();
        }
        readerRevision++;
        }
    }
}
