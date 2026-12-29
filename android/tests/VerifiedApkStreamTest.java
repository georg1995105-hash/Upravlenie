package pro.veor.upravlenie;
import java.io.*;
import java.security.*;
import java.util.Arrays;

public final class VerifiedApkStreamTest {
  private static String hash(byte[] a)throws Exception {
    StringBuilder b=new StringBuilder();
    for(byte x:MessageDigest.getInstance("SHA-256").digest(a))b.append(String.format("%02x",x&255));
    return b.toString();
  }
  private static void rejected(byte[] a,long n,String h,boolean running)throws Exception {
    try{VerifiedApkStream.copy(new ByteArrayInputStream(a),new ByteArrayOutputStream(),n,h,()->running);}
    catch(IOException expected){return;}throw new AssertionError("invalid input accepted");
  }
  public static void main(String[] args)throws Exception {
    long max=2_000_000_000L, reserve=64L*1024*1024;
    if(!VerifiedApkStream.size(max)||VerifiedApkStream.size(max+1)||VerifiedApkStream.size(0))throw new AssertionError();
    if(!VerifiedApkStream.space(max*2+reserve,max)||VerifiedApkStream.space(max*2+reserve-1,max))throw new AssertionError();
    File sparse=File.createTempFile("apk-boundary",".tmp");
    try(RandomAccessFile f=new RandomAccessFile(sparse,"rw")){f.setLength(max);if(!VerifiedApkStream.size(f.length()))throw new AssertionError(); f.setLength(max+1);if(VerifiedApkStream.size(f.length()))throw new AssertionError();}
    finally{sparse.delete();}
    byte[] data=new byte[600001]; Arrays.fill(data,(byte)7); ByteArrayOutputStream out=new ByteArrayOutputStream();
    VerifiedApkStream.copy(new ByteArrayInputStream(data),out,data.length,hash(data),()->true);
    if(!Arrays.equals(data,out.toByteArray()))throw new AssertionError();
    rejected(Arrays.copyOf(data,data.length-1),data.length,hash(data),true);
    rejected(Arrays.copyOf(data,data.length+1),data.length,hash(data),true);
    rejected(data,data.length,hash(new byte[]{1}),true);
    rejected(data,data.length,hash(data),false);
    System.out.println("Management verified APK stream boundary and negative cases pass");
  }
}
