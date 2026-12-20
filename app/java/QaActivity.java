package org.example.upravlenieqa;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class QaActivity extends Activity {
    private static final String BASE = "file:///android_asset/";
    private WebView web;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(true);
        settings.setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url=request.getUrl().toString();
                if ((BASE+"index.html").equals(url)||(BASE+"qa.js").equals(url)||(BASE+"qa.css").equals(url))
                    return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",
                    Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        setContentView(web);
        web.loadUrl(BASE+"index.html");
    }
    @Override protected void onDestroy() {
        if (web!=null) { web.stopLoading(); web.destroy(); web=null; }
        super.onDestroy();
    }
}
