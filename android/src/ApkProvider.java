package pro.veor.upravlenie;
import android.content.*;
import android.net.Uri;
import android.database.*;
import android.os.ParcelFileDescriptor;
import java.io.*;
public final class ApkProvider extends ContentProvider {
 static final Uri URI=Uri.parse("content://"+BuildValues.APP_ID+".update/update.apk");
 public boolean onCreate(){return true;}
 public String getType(Uri uri){return "application/vnd.android.package-archive";}
 public Cursor query(Uri u,String[] p,String w,String[] a,String o){
   MatrixCursor m=new MatrixCursor(new String[]{"_display_name","_size"});
   m.addRow(new Object[]{"Upravlenie.apk",new File(getContext().getCacheDir(),"update.apk").length()});return m;
 }
 public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
   if(!uri.equals(URI)||!"r".equals(mode))throw new FileNotFoundException();
   return ParcelFileDescriptor.open(new File(getContext().getCacheDir(),"update.apk"),ParcelFileDescriptor.MODE_READ_ONLY);
 }
 public Uri insert(Uri u,ContentValues c){throw new UnsupportedOperationException();}
 public int update(Uri u,ContentValues c,String s,String[] a){throw new UnsupportedOperationException();}
 public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
