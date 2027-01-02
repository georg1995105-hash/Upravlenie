package pro.veor.upravlenie;
import java.io.IOException;import java.net.URI;import javax.net.ssl.SSLContext;
public class StateCases {
    interface Checked{void run() throws Exception;}
    static void denied(Checked c)throws Exception {try{c.run();throw new AssertionError("accepted");}catch(IOException expected){}}
    static void eq(boolean b){if(!b)throw new AssertionError();}
    static IndependentObservation.Result accept(long sample,long id,long changed,String status,long now,long last,String prev,long prevId,long prevAt)throws Exception{
        return IndependentObservation.accept("OBS1 "+sample+" "+id+" "+changed+" "+status+"\n",now,last,prev,prevId,prevAt);
    }
    public static void main(String[] args)throws Exception{
        long n=1700000000;
        eq(accept(n,n,n,"down",n,0,"unknown",0,0).event==1);
        denied(()->accept(n,n,n,"down",n,n,"down",n,n));
        IndependentObservation.Result b=accept(n+1,0,0,"unknown",n+1,n,"down",n,n);
        eq(b.event==0&&b.definitive.equals("down")&&b.id==n);
        eq(accept(n+2,n,n,"down",n+2,n+1,b.definitive,b.id,b.changed).event==0);
        eq(accept(n+3,n,n+3,"up",n+3,n+2,"down",n,n).event==2);
        denied(()->accept(n+4,n,n,"down",n+4,n+3,"up",n,n+3));
        eq(accept(n,0,n,"up",n,0,"unknown",0,0).event==0);
        eq(accept(n,n-902,n-902,"down",n,0,"unknown",0,0).event==0);
        denied(()->accept(n-201,n-202,n-202,"down",n,0,"unknown",0,0));
        denied(()->accept(n+1,n+1,n+1,"down",n,0,"unknown",0,0));
        denied(()->accept(n,n,n,"unknown",n,0,"unknown",0,0));
        for(String bad:new String[]{"http://localhost","https://u@localhost","https://localhost/a","https://localhost?a=b","https://localhost/#a"})
            denied(()->new IndependentObservation.Peer(URI.create(bad),SSLContext.getDefault().getSocketFactory()));
        System.out.println("PASS: incident identity, timestamps, redelivery, stale/future, fixed-origin cases");
    }
}
