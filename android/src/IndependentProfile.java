package pro.veor.upravlenie;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.List;
import javax.net.ssl.*;

/** Missing resources or a missing independent enrollment disable this channel. Only the signed
 * APK supplies the fixed origin and trust anchor; no intent, preference, or server response can
 * choose them. The dedicated client key is never generated, copied, exported, or enrolled here. */
final class IndependentProfile {
    static final String ALIAS="phantom-independent-observer-reader-v1";
    private IndependentProfile() {}
    private static byte[] read(Context c,int id,int max) throws Exception{
        try(InputStream s=c.getResources().openRawResource(id);ByteArrayOutputStream b=new ByteArrayOutputStream()){
            int n;byte[] buf=new byte[512];while((n=s.read(buf))!=-1){if(b.size()+n>max)throw new java.io.IOException();b.write(buf,0,n);}return b.toByteArray();
        }
    }
    static IndependentObservation.Peer approved(Context c){
        synchronized(IndependentEnrollment.IDENTITY_LOCK){
        try {
            int origin=c.getResources().getIdentifier("observer_origin","raw",c.getPackageName());
            int cert=c.getResources().getIdentifier("observer_trust","raw",c.getPackageName());
            if(origin==0||cert==0)return null;
            URI uri=URI.create(new String(read(c,origin,512),StandardCharsets.US_ASCII).trim());
            X509Certificate ca=(X509Certificate)CertificateFactory.getInstance("X.509").generateCertificate(
                new java.io.ByteArrayInputStream(read(c,cert,16384)));
            ca.checkValidity();if(ca.getBasicConstraints()<0)return null;
            KeyStore device=KeyStore.getInstance("AndroidKeyStore");device.load(null);
            String alias=IndependentEnrollment.activeAlias(c);
            if(alias==null||!device.isKeyEntry(alias))return null;
            PrivateKey key=(PrivateKey)device.getKey(alias,null);Certificate[] raw=device.getCertificateChain(alias);
            if(key==null||raw==null||raw.length<1||raw.length>8)return null;
            X509Certificate[] chain=new X509Certificate[raw.length];
            for(int i=0;i<raw.length;i++){chain[i]=(X509Certificate)raw[i];chain[i].checkValidity();}
            List<String> uses=chain[0].getExtendedKeyUsage();boolean[] bits=chain[0].getKeyUsage();
            if(uses==null||!uses.contains("1.3.6.1.5.5.7.3.2")||(bits!=null&&(bits.length==0||!bits[0])))return null;
            if(!IndependentEnrollment.verifyActive(c,alias,chain))return null;
            return peer(uri,ca,key,chain,alias,IndependentEnrollment.revision());
        } catch(Exception unavailable){return null;}
        }
    }
    static IndependentObservation.Peer peer(URI uri,X509Certificate ca,PrivateKey key,X509Certificate[] chain,String alias)throws Exception{
        return peer(uri,ca,key,chain,alias,0);
    }
    private static IndependentObservation.Peer peer(URI uri,X509Certificate ca,PrivateKey key,X509Certificate[] chain,String alias,long revision)throws Exception{
        if(key==null||key.getEncoded()!=null||chain==null||chain.length<1)throw new java.io.IOException();
        KeyStore trusts=KeyStore.getInstance(KeyStore.getDefaultType());trusts.load(null,null);trusts.setCertificateEntry("approved-observer-ca",ca);
        TrustManagerFactory t=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());t.init(trusts);
        SSLContext tls=SSLContext.getInstance("TLS");tls.init(new KeyManager[]{new ReaderKey(key,chain,alias)},t.getTrustManagers(),null);
        return new IndependentObservation.Peer(uri,tls.getSocketFactory(),revision);
    }
    private static final class ReaderKey extends X509ExtendedKeyManager{
        final PrivateKey key; final X509Certificate[] chain; final String alias;
        ReaderKey(PrivateKey k,X509Certificate[] chain,String alias){key=k;this.chain=chain.clone();this.alias=alias;}
        String choose(String[] types,Principal[] issuers){
            if(types==null)return null;
            for(String type:types)if(key.getAlgorithm().equalsIgnoreCase(type)){
                if(issuers==null||issuers.length==0)return alias;
                for(Principal issuer:issuers)for(X509Certificate tile:chain)if(tile.getIssuerX500Principal().equals(issuer))return alias;
            }
            return null;
        }
        public String[] getClientAliases(String type,Principal[] issuers){return choose(new String[]{type},issuers)==null?null:new String[]{alias};}
        public String chooseClientAlias(String[] t,Principal[] p,Socket s){return choose(t,p);}
        public String chooseEngineClientAlias(String[] t,Principal[] p,SSLEngine e){return choose(t,p);}
        public String[] getServerAliases(String t,Principal[] p){return null;}
        public String chooseServerAlias(String t,Principal[] p,Socket s){return null;}
        public String chooseEngineServerAlias(String t,Principal[] p,SSLEngine e){return null;}
        public X509Certificate[] getCertificateChain(String a){return alias.equals(a)?chain.clone():null;}
        public PrivateKey getPrivateKey(String a){return alias.equals(a)?key:null;}
    }
}
