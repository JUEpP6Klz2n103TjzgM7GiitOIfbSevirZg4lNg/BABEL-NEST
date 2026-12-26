package dev.neonmark.client;

import android.app.Activity;
import android.app.Dialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;

import java.net.URLEncoder;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Unified BABEL NEST Android extension client.
 *
 * - neonmark-open://open?url=... forwards an http(s) link to the default browser.
 * - ACTION_SEND text/plain shows a themed save dialog (title, tags, target,
 *   hidden, auto-delete) and uses the same #save? auto-save path as the browser
 *   extension. Existing tags are remembered locally by this client.
 *
 * No permissions, network access, storage permission or background services.
 */
public class ClientActivity extends Activity {
    private static final String APP_URL =
            "https://neonmark.0146828345034550217931361949287.workers.dev/";
    private static final String PREFS = "babel_nest_client";
    private static final String PREFS_TAGS = "recent_tags";
    private static final Pattern URL_PATTERN =
            Pattern.compile("https?://[^\\s<>\"']+", Pattern.CASE_INSENSITIVE);
    private static final String[] EXPIRY_LABELS = {
            "なし", "1分", "5分", "30分", "1時間", "6時間", "24時間", "7日", "30日"
    };
    private static final int[] EXPIRY_MINUTES = {
            0, 1, 5, 30, 60, 360, 1440, 10080, 43200
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent incoming = getIntent();
        if (incoming != null) {
            String action = incoming.getAction();
            if (Intent.ACTION_SEND.equals(action)) {
                handleShare(incoming);
                return;
            }
            if (Intent.ACTION_VIEW.equals(action)) {
                handleOpen(incoming.getData());
            }
        }
        finish();
    }

    private void handleOpen(Uri data) {
        String target = data != null ? data.getQueryParameter("url") : null;
        if (target == null || target.isEmpty() || target.length() > 4096) return;
        Uri uri = Uri.parse(target);
        String scheme = uri.getScheme();
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
            launch(uri);
        }
    }

    private void handleShare(Intent incoming) {
        String text = incoming.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null || text.isEmpty()) {
            finish();
            return;
        }
        Matcher matcher = URL_PATTERN.matcher(text);
        String url = matcher.find() ? trimPunctuation(matcher.group()) : null;
        if (url == null || url.isEmpty()) {
            finish();
            return;
        }
        String subject = incoming.getStringExtra(Intent.EXTRA_SUBJECT);
        String title = subject != null ? subject.trim() : "";
        if (title.isEmpty()) title = text.replace(url, "").trim();
        if (title.length() > 512) title = title.substring(0, 512);
        showSaveDialog(url, title);
    }

    private void showSaveDialog(String url, String title) {
        final float density = getResources().getDisplayMetrics().density;
        final Dialog dialog = new Dialog(this);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setContentView(R.layout.dialog_save);
        dialog.setCanceledOnTouchOutside(true);
        dialog.setOnCancelListener(d -> finish());

        final ScrollView scroll = dialog.findViewById(R.id.dialog_scroll);
        TextView previewUrl = dialog.findViewById(R.id.preview_url);
        EditText titleInput = dialog.findViewById(R.id.title_input);
        EditText tagsInput = dialog.findViewById(R.id.tags_input);
        RadioGroup targetGroup = dialog.findViewById(R.id.target_group);
        CheckBox hiddenCheck = dialog.findViewById(R.id.hidden_check);
        LinearLayout expiryChips = dialog.findViewById(R.id.expiry_chips);
        TextView recentLabel = dialog.findViewById(R.id.recent_tags_label);
        View recentScroll = dialog.findViewById(R.id.recent_tags_scroll);
        LinearLayout recentTags = dialog.findViewById(R.id.recent_tags);

        previewUrl.setText(url);
        titleInput.setText(title);

        final List<String> savedTags = loadTags();
        if (savedTags.isEmpty()) {
            recentLabel.setVisibility(View.GONE);
            recentScroll.setVisibility(View.GONE);
        } else {
            buildTagChips(savedTags, recentTags, tagsInput, density);
        }

        final int[] selectedExpiry = {0};
        final List<TextView> chips = new ArrayList<>();
        for (int i = 0; i < EXPIRY_LABELS.length; i += 1) {
            final int index = i;
            TextView chip = makeChip(EXPIRY_LABELS[i], density);
            chip.setSelected(i == 0);
            chip.setOnClickListener(v -> {
                selectedExpiry[0] = index;
                for (int j = 0; j < chips.size(); j += 1) chips.get(j).setSelected(j == index);
            });
            chips.add(chip);
            expiryChips.addView(chip);
        }

        View.OnClickListener close = v -> {
            dialog.dismiss();
            finish();
        };
        dialog.findViewById(R.id.btn_close).setOnClickListener(close);
        dialog.findViewById(R.id.btn_cancel).setOnClickListener(close);
        dialog.findViewById(R.id.btn_save).setOnClickListener(v -> {
            String target = targetGroup.getCheckedRadioButtonId() == R.id.target_bookmark
                    ? "bookmark" : "reading";
            int minutes = EXPIRY_MINUTES[selectedExpiry[0]];
            String editedTitle = titleInput.getText().toString().trim();
            if (editedTitle.length() > 512) editedTitle = editedTitle.substring(0, 512);
            List<String> tags = parseTags(tagsInput.getText().toString());
            rememberTags(tags);
            try {
                String hash = "save?url=" + encode(url)
                        + "&title=" + encode(editedTitle)
                        + "&target=" + target
                        + (hiddenCheck.isChecked() ? "&hidden=1" : "")
                        + (minutes > 0 ? "&expires=" + minutes : "");
                if (!tags.isEmpty()) {
                    hash += "&tags=" + encode(android.text.TextUtils.join(", ", tags));
                }
                launch(Uri.parse(APP_URL + "#" + hash));
            } catch (Exception ignored) {
                // Invalid encoding or no browser: close quietly.
            }
            dialog.dismiss();
            finish();
        });

        dialog.show();
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setDimAmount(0.72f);
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            int screenWidth = getResources().getDisplayMetrics().widthPixels;
            int screenHeight = getResources().getDisplayMetrics().heightPixels;
            int width = Math.min((int) (screenWidth - 28 * density), (int) (460 * density));
            int maxHeight = (int) (screenHeight * 0.9f);
            window.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT);
            window.setGravity(Gravity.CENTER);
            scroll.post(() -> {
                if (scroll.getHeight() > maxHeight) {
                    window.setLayout(width, maxHeight);
                }
            });
        }
    }

    private void buildTagChips(List<String> savedTags, LinearLayout container, EditText tagsInput, float density) {
        final List<TextView> chips = new ArrayList<>();
        Runnable sync = () -> {
            Set<String> current = new LinkedHashSet<>(parseTags(tagsInput.getText().toString()));
            for (int i = 0; i < chips.size(); i += 1) {
                chips.get(i).setSelected(current.contains(chips.get(i).getText().toString()));
            }
        };
        for (String tag : savedTags) {
            TextView chip = makeChip(tag, density);
            chip.setOnClickListener(v -> {
                Set<String> current = new LinkedHashSet<>(parseTags(tagsInput.getText().toString()));
                if (!current.remove(tag)) current.add(tag);
                tagsInput.setText(android.text.TextUtils.join(", ", new ArrayList<>(current)));
                tagsInput.setSelection(tagsInput.getText().length());
                sync.run();
            });
            chips.add(chip);
            container.addView(chip);
        }
        tagsInput.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) { sync.run(); }
        });
        sync.run();
    }

    private TextView makeChip(String text, float density) {
        TextView chip = new TextView(this);
        chip.setText(text);
        chip.setTextSize(11);
        chip.setGravity(Gravity.CENTER);
        chip.setIncludeFontPadding(false);
        chip.setPadding(
                (int) (12 * density), (int) (7 * density),
                (int) (12 * density), (int) (7 * density));
        chip.setMinHeight((int) (34 * density));
        chip.setBackgroundResource(R.drawable.bg_chip);
        chip.setTextColor(getResources().getColorStateList(R.color.chip_text, getTheme()));
        chip.setClickable(true);
        chip.setFocusable(true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMarginEnd((int) (6 * density));
        chip.setLayoutParams(lp);
        return chip;
    }

    private List<String> loadTags() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        return parseTags(prefs.getString(PREFS_TAGS, ""));
    }

    private void rememberTags(List<String> used) {
        if (used.isEmpty()) return;
        LinkedHashSet<String> merged = new LinkedHashSet<>(used);
        for (String tag : loadTags()) {
            if (merged.size() >= 30) break;
            merged.add(tag);
        }
        List<String> limited = new ArrayList<>(merged);
        if (limited.size() > 30) limited = limited.subList(0, 30);
        getSharedPreferences(PREFS, MODE_PRIVATE)
                .edit()
                .putString(PREFS_TAGS, android.text.TextUtils.join(", ", limited))
                .apply();
    }

    private static List<String> parseTags(String raw) {
        String normalized = Normalizer.normalize(raw == null ? "" : raw, Normalizer.Form.NFKC);
        Set<String> seen = new LinkedHashSet<>();
        for (String part : normalized.split("[,\\u3001，]")) {
            String tag = part.trim().replaceAll("^#+", "").toLowerCase(Locale.ROOT);
            if (tag.isEmpty()) continue;
            seen.add(tag);
            if (seen.size() >= 8) break;
        }
        return new ArrayList<>(seen);
    }

    private static String encode(String value) throws Exception {
        return URLEncoder.encode(value, "UTF-8");
    }

    private void launch(Uri uri) {
        try {
            Intent view = new Intent(Intent.ACTION_VIEW, uri);
            view.addCategory(Intent.CATEGORY_BROWSABLE);
            view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(view);
        } catch (Exception ignored) {
            // No browser available: close quietly.
        }
    }

    private static String trimPunctuation(String value) {
        String result = value;
        while (!result.isEmpty()) {
            char last = result.charAt(result.length() - 1);
            if (last == ')' || last == ']' || last == ',' || last == '.' || last == '>' || last == '"') {
                result = result.substring(0, result.length() - 1);
            } else {
                break;
            }
        }
        return result;
    }
}
