package pro.veor.upravlenie;

import java.io.*;
import java.security.*;
import java.util.function.BooleanSupplier;

final class VerifiedApkStream {
    static final long MAX=2_000_000_000L, RESERVE=64L*1024*1024;
    private static final int BUFFER=256*1024;
    static boolean size(long n){ return n>0&&n<=MAX; }
    static boolean space(long usable,long n){return size(n)&&usable>=n*2L+RESERVE;}
    static boolean identity(String sha){return sha!=null&&sha.matches("[0-9a-f]{64}");}
    static void copy(InputStream in,OutputStream out,long size,String hash,
                     BooleanSupplier running) throws IOException,GeneralSecurityException {
        if(!size(size)||!identity(hash))throw new IOException("invalid exact APK metadata");
        MessageDigest md=MessageDigest.getInstance("SHA-256");
        byte[] buffer=new byte[BUFFER]; long remaining=size;
        while(remaining>0){
            if(!running.getAsBoolean())throw new InterruptedIOException();
            int got=in.read(buffer,0,(int)Math.min(buffer.length,remaining));
            if(got<=0||got>remaining)throw new IOException("truncated APK");
            out.write(buffer,0,got); md.update(buffer,0,got); remaining-=got;
        }
        if(!running.getAsBoolean()||in.read()!=-1)throw new IOException("oversized or cancelled APK");
        StringBuilder actual=new StringBuilder(64);
        for(byte b:md.digest())actual.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        if(!actual.toString().equals(hash))throw new IOException("APK digest mismatch");
    }
}
