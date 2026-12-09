package in.vocabclash.twa;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import io.capawesome.capacitorjs.plugins.firebase.authentication.FirebaseAuthenticationPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FirebaseAuthenticationPlugin.class);
        super.onCreate(savedInstanceState);
        createNotificationChannels();
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }

        createChannel(
            manager,
            "daily_practice",
            "Daily Practice",
            "Daily Challenge and vocabulary practice reminders",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        createChannel(
            manager,
            "revision_reminders",
            "Revision Reminders",
            "Mistake Vault and due vocabulary revision reminders",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        createChannel(
            manager,
            "challenges_rankings",
            "Challenges and Rankings",
            "1v1 Vocab Duel invites and leaderboard updates",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        createChannel(
            manager,
            "important_updates",
            "Important Updates",
            "Important exam alerts, PYQ drops, and account updates",
            NotificationManager.IMPORTANCE_HIGH
        );
        createChannel(
            manager,
            "offers_announcements",
            "Offers and Announcements",
            "Optional announcements and special offers",
            NotificationManager.IMPORTANCE_LOW
        );
    }

    private void createChannel(
        NotificationManager manager,
        String id,
        String name,
        String description,
        int importance
    ) {
        NotificationChannel channel = new NotificationChannel(id, name, importance);
        channel.setDescription(description);
        channel.enableVibration(importance >= NotificationManager.IMPORTANCE_DEFAULT);
        manager.createNotificationChannel(channel);
    }
}
