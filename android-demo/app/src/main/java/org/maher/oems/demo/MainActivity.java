package org.maher.oems.demo;

import android.app.Activity;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.content.Context;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String PREFS = "oems_phone_demo";
    private static final String SERVER_URL_KEY = "server_url";

    private EditText serverAddress;
    private TextView statusMessage;
    private WebView webView;
    private String connectedHost;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        serverAddress = findViewById(R.id.server_address);
        statusMessage = findViewById(R.id.status_message);
        webView = findViewById(R.id.oems_webview);
        Button connectButton = findViewById(R.id.connect_button);

        SharedPreferences preferences = getSharedPreferences(PREFS, MODE_PRIVATE);
        String savedUrl = preferences.getString(SERVER_URL_KEY, "");
        serverAddress.setText(savedUrl);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                statusMessage.setText("OEMS is connected. Keep Flask running on the computer.");
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                return connectedHost != null && target.getHost() != null
                        && !connectedHost.equalsIgnoreCase(target.getHost());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                    android.webkit.WebResourceError error) {
                if (request.isForMainFrame()) {
                    statusMessage.setText("Can't reach the server. Check the IP, Wi-Fi, and Flask terminal.");
                }
            }
        });

        connectButton.setOnClickListener(view -> connectToServer(preferences));
        if (!savedUrl.isEmpty()) {
            connectToServer(preferences);
        }
    }

    private void connectToServer(SharedPreferences preferences) {
        String entered = serverAddress.getText().toString().trim();
        if (entered.isEmpty()) {
            serverAddress.setError("Enter the computer's IP address and port.");
            return;
        }

        String candidate = entered.contains("://") ? entered : "http://" + entered;
        Uri uri = Uri.parse(candidate);
        String scheme = uri.getScheme();
        if (uri.getHost() == null || !("http".equalsIgnoreCase(scheme)
                || "https".equalsIgnoreCase(scheme))) {
            serverAddress.setError("Use a URL such as http://192.168.1.25:5000");
            return;
        }

        connectedHost = uri.getHost();
        preferences.edit().putString(SERVER_URL_KEY, candidate).apply();
        statusMessage.setText("Connecting to " + connectedHost + "…");
        webView.loadUrl(candidate);
        View focused = getCurrentFocus();
        if (focused != null) {
            InputMethodManager keyboard = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            keyboard.hideSoftInputFromWindow(focused.getWindowToken(), 0);
            focused.clearFocus();
        }
        Toast.makeText(this, "Keep Flask running on the computer.", Toast.LENGTH_SHORT).show();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
