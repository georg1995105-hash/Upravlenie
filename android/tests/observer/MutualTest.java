package pro.veor.upravlenie;
import java.io.*;import java.net.URI;import java.security.KeyStore;import java.security.cert.CertificateFactory;import javax.net.ssl.*;
public class MutualTest {
    static SSLSocketFactory factory(boolean identity)throws Exception{
        KeyStore roots=KeyStore.getInstance(KeyStore.getDefaultType());roots.load(null,null);
        try(InputStream f=new FileInputStream("ca.pem")){roots.setCertificateEntry("test",CertificateFactory.getInstance("X.509").generateCertificate(f));}
        TrustManagerFactory t=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());t.init(roots);
        KeyStore k=KeyStore.getInstance("PKCS12");try(InputStream f=new FileInputStream("client.p12")){k.load(f,"lab-only".toCharArray());}
        KeyManagerFactory m=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());m.init(k,"lab-only".toCharArray());
        SSLContext ssl=SSLContext.getInstance("TLS");ssl.init(identity?m.getKeyManagers():null,t.getTrustManagers(),null);return ssl.getSocketFactory();
    }
    public static void main(String[] args)throws Exception{
        IndependentObservation.Peer p=new IndependentObservation.Peer(URI.create("https://localhost:18443"),factory(true));
        String read=IndependentObservation.read(p);
        if(!"OBS1 1700000000 1700000000 1700000000 down\n".equals(read))throw new AssertionError();
        for(String bad:new String[]{"identity","hostname"}){
            IndependentObservation.Peer denied=new IndependentObservation.Peer(URI.create("https://"+(bad.equals("hostname")?"127.0.0.1":"localhost")+":18443"),factory(bad.equals("hostname")));
            try{IndependentObservation.read(denied);throw new AssertionError(bad);}catch(IOException ok){}
        }
        System.out.println("PASS: real isolated mTLS; unadmitted client and wrong hostname denied");
    }
}
