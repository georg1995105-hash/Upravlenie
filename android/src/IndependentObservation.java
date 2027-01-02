package pro.veor.upravlenie;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocketFactory;

/** Read-only independent observation. The TLS identity and origin are supplied by a trusted
 * profile, never by a feed, remote response, live CONTROL, or a WebView. */
final class IndependentObservation {
    private IndependentObservation() {}
    static final class Peer {
        final URL url; final SSLSocketFactory dedicated; final long readerRevision;
        Peer(URI origin,SSLSocketFactory dedicated)throws Exception{this(origin,dedicated,0);}
        Peer(URI origin, SSLSocketFactory dedicated,long readerRevision) throws Exception {
            this.readerRevision=readerRevision;
            if (!"https".equals(origin.getScheme()) || origin.getHost()==null ||
                origin.getUserInfo()!=null || origin.getQuery()!=null || origin.getFragment()!=null ||
                !(origin.getRawPath().isEmpty() || "/".equals(origin.getRawPath())) ||
                dedicated == null) throw new IOException("invalid observer profile");
            this.url=origin.resolve("/v1/observer/availability").toURL(); this.dedicated=dedicated;
        }
    }
    static final class AccessGone extends IOException {private static final long serialVersionUID=1L;}
    static String read(Peer peer) throws IOException {
        HttpsURLConnection c=(HttpsURLConnection)peer.url.openConnection();
        c.setSSLSocketFactory(peer.dedicated); // standard hostname verification remains enabled
        c.setInstanceFollowRedirects(false); c.setUseCaches(false);
        c.setRequestMethod("GET"); c.setConnectTimeout(2500); c.setReadTimeout(3000);
        c.setRequestProperty("Accept","text/plain"); c.setRequestProperty("Accept-Encoding","identity");
        try {
            int code=c.getResponseCode();if(code==401||code==403||code==404||code==410)throw new AccessGone();
            if(code!=200 || !"text/plain; charset=us-ascii".equalsIgnoreCase(c.getContentType()))
                throw new IOException("observer unavailable");
            try(InputStream in=c.getInputStream(); ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[64]; int n; long start=System.nanoTime();
                while((n=in.read(buf))!=-1) {
                    if(out.size()+n>64 || System.nanoTime()-start>4_000_000_000L) throw new IOException("observer response bounds");
                    out.write(buf,0,n);
                }
                return new String(out.toByteArray(),StandardCharsets.US_ASCII);
            }
        }finally{c.disconnect();}
    }
    static final int NONE=0, OPEN=1, RESTORED=2;
    static final class Result {
        final long at,id,changed; final String visible, definitive; final int event;
        Result(long at,long id,long changed,String visible,String definitive,int event){
            this.at=at;this.id=id;this.changed=changed;this.visible=visible;this.definitive=definitive;this.event=event;
        }
    }
    static Result accept(String body,long now,long lastAt,String previous,long lastId,long lastChange) throws IOException {
        if(body==null || !body.matches("OBS1 [1-9][0-9]{0,11} (0|[1-9][0-9]{0,11}) (0|[1-9][0-9]{0,11}) (up|down|unknown)\\n") ||
            !("up".equals(previous)||"down".equals(previous)||"unknown".equals(previous))) throw new IOException("invalid observation");
        String[] parts=body.trim().split(" ");
        long at=Long.parseLong(parts[1]), id=Long.parseLong(parts[2]), changed=Long.parseLong(parts[3]);
        String observed=parts[4];
        if(at>now || now-at>200 || at<=lastAt || changed>at || id>changed) throw new IOException("stale observation");
        if("unknown".equals(observed)){
            if(id!=0||changed!=0)throw new IOException("unknown with details");
            return new Result(at,lastId,lastChange,"unknown",previous,NONE);
        }
        if(changed==0 || changed<lastChange || ("down".equals(observed)&&(id==0||id!=changed)) ||
            id<lastId || (id==lastId && "up".equals(previous) && "down".equals(observed)) ||
            (id==lastId && changed==lastChange && !observed.equals(previous))) throw new IOException("invalid transition");
        int e="down".equals(observed)&&(!observed.equals(previous)||id!=lastId)?OPEN:
            ("down".equals(previous)&&"up".equals(observed)&&id==lastId)?RESTORED:NONE;
        return new Result(at,id,changed,observed,observed,now-changed<=900?e:NONE);
    }
    static String label(String state){
        return "down".equals(state)?"Независимая проверка: внешний вход недоступен":
               "up".equals(state)?"Независимая проверка: внешний вход доступен":
               "Независимая проверка: недостаточно данных";
    }
}
