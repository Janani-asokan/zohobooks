package in.corpus360.lite;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(C360NativePlugin.class);
        super.onCreate(savedInstanceState);
        // The phone's font-size setting grows only the words, not the buttons, icons and boxes around them, so a
        // large setting leaves screens cramped and overlapping. Follow it up to 15% and no further; the phone's
        // Display size setting enlarges everything together and is the one that keeps the screens readable.
        WebView web = getBridge() == null ? null : getBridge().getWebView();
        if (web != null) {
            float scale = getResources().getConfiguration().fontScale;
            web.getSettings().setTextZoom(Math.round(Math.max(1f, Math.min(scale, 1.15f)) * 100f));
        }
        // Back goes to the previous screen, as in a browser; only on the first screen does it leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() == null ? null : getBridge().getWebView();
                if (web != null && web.canGoBack()) {
                    web.goBack();
                } else {
                    moveTaskToBack(true);
                }
            }
        });
    }
}
