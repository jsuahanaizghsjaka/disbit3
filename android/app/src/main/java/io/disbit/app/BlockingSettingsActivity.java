package io.disbit.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.Set;

/** Native permission, consent and manual check. Automatic windows come from the server plan. */
public class BlockingSettingsActivity extends Activity {
    private static final int TEXT = 0xfff4f7ff, MUTED = 0xffaebbd1, CARD = 0xff172339, ACCENT = 0xff3d66ea, GOOD = 0xff62d6a2;
    private TextView status, permissionState, appsState, checkState;
    private Button permission, choose, start, stop;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable tick = new Runnable() {
        @Override public void run() { updateStatus(); handler.postDelayed(this, 1000); }
    };
    @Override public void onCreate(Bundle bundle) {
        super.onCreate(bundle);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int p = dp(20);
        content.setPadding(p, p, p, p); content.setBackgroundColor(0xff0b1324);
        ScrollView scroll = new ScrollView(this); scroll.setFillViewport(true); scroll.setFitsSystemWindows(true);
        scroll.setBackgroundColor(0xff0b1324); scroll.addView(content); setContentView(scroll);
        TextView heading = label("Блокировка приложений", 26, TEXT); heading.setTypeface(Typeface.DEFAULT_BOLD);
        markHeading(heading); content.addView(heading);
        status = label("", 16, MUTED); content.addView(status);

        LinearLayout first = step(content, "1. Разрешение");
        permissionState = label("", 15, MUTED); first.addView(permissionState);
        permission = button("Разрешить", true); first.addView(permission);
        permission.setOnClickListener(v -> new AlertDialog.Builder(this)
            .setTitle("Доступ к специальным возможностям")
            .setMessage(getString(R.string.disbit_blocking_disclosure))
            .setNegativeButton("Отмена", null)
            .setPositiveButton("Согласиться и открыть", (d, w) -> {
                BlockingStore.prefs(this).edit().putInt("disclosureVersion", BlockingStore.CONSENT_VERSION).commit();
                startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
            })
            .show());

        LinearLayout second = step(content, "2. Приложения");
        appsState = label("", 15, MUTED); second.addView(appsState);
        choose = button("Выбрать приложения", true); second.addView(choose); choose.setOnClickListener(v -> chooseApps());

        LinearLayout third = step(content, "3. Проверка");
        checkState = label("", 15, MUTED); third.addView(checkState);
        start = button("Проверить 15 минут", true); third.addView(start);
        start.setOnClickListener(v -> {
            if (!AppBlockingPlugin.authorized(this) || !AppBlockingService.connected
                || BlockingStore.prefs(this).getInt("disclosureVersion", 0) != BlockingStore.CONSENT_VERSION
                || BlockingStore.selected(this).isEmpty()) { updateStatus(); return; }
            new AlertDialog.Builder(this).setTitle("Включить на 15 минут?")
                .setMessage("Выбранные приложения будут недоступны. Снять ограничение можно здесь в любой момент.")
                .setNegativeButton("Отмена", null).setPositiveButton("Включить", (d, w) -> {
                    long now = System.currentTimeMillis();
                    BlockingStore.prefs(this).edit().putLong("start", now).putLong("end", now + 900000).commit(); updateStatus();
                }).show();
        });
        stop = button("Снять ограничение", false); third.addView(stop);
        stop.setOnClickListener(v -> { BlockingStore.stop(this); updateStatus(); });

        Button help = button("Если не работает", false); content.addView(help);
        LinearLayout helpBox = step(content, ""); helpBox.setVisibility(View.GONE);
        help.setOnClickListener(v -> helpBox.setVisibility(helpBox.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE));
        helpBox.addView(label("Android может остановить Disbit ради экономии заряда. Убери для Disbit ограничения работы в фоне и проверь блокировку ещё раз.", 15, MUTED));
        helpBox.addView(label("Samsung: убери Disbit из спящих приложений.\nXiaomi: включи автозапуск и сними ограничения фоновой работы.", 15, MUTED));
        Button settings = button("Настройки энергосбережения", false); helpBox.addView(settings);
        settings.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));

        Button done = button("Вернуться в Disbit", false); content.addView(done); done.setOnClickListener(v -> finish());
    }
    private void markHeading(TextView v) { if (android.os.Build.VERSION.SDK_INT >= 28) v.setAccessibilityHeading(true); }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private GradientDrawable shape(int color, int radius) {
        GradientDrawable d = new GradientDrawable(); d.setColor(color); d.setCornerRadius(dp(radius)); return d;
    }
    private LinearLayout step(LinearLayout parent, String title) {
        LinearLayout card = new LinearLayout(this); card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(16), dp(12), dp(16), dp(16)); card.setBackground(shape(CARD, 18));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.topMargin = dp(12); parent.addView(card, params);
        if (!title.isEmpty()) {
            TextView v = label(title, 18, TEXT); v.setTypeface(Typeface.DEFAULT_BOLD); markHeading(v); card.addView(v);
        }
        return card;
    }
    private TextView label(String text, int size, int color) {
        TextView v = new TextView(this); v.setText(text); v.setTextSize(size); v.setTextColor(color);
        v.setPadding(0, dp(4), 0, dp(4)); v.setLineSpacing(0, 1.15f); return v;
    }
    private Button button(String title, boolean primary) {
        Button b = new Button(this); b.setText(title); b.setAllCaps(false); b.setTextSize(16); b.setMinHeight(dp(48));
        b.setTextColor(new ColorStateList(new int[][]{{-android.R.attr.state_enabled}, {}}, new int[]{MUTED, TEXT}));
        b.setBackground(shape(primary ? ACCENT : 0x14ffffff, 24)); b.setStateListAnimator(null);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.topMargin = dp(8); b.setLayoutParams(params);
        return b;
    }
    private void setState(TextView view, String text, boolean ok) { view.setText(text); view.setTextColor(ok ? GOOD : MUTED); }
    private void enable(Button b, boolean on) { b.setEnabled(on); b.setAlpha(on ? 1f : .5f); }
    private void updateStatus() {
        boolean granted = AppBlockingPlugin.authorized(this);
        boolean active = granted && AppBlockingService.connected && BlockingStore.active(this);
        int count = BlockingStore.selected(this).size();
        PowerManager power = getSystemService(PowerManager.class);
        String end = active ? " до " + android.text.format.DateFormat.getTimeFormat(this).format(
            new java.util.Date(BlockingStore.prefs(this).getLong("end", 0))) : "";
        boolean consent = BlockingStore.prefs(this).getInt("disclosureVersion", 0) == BlockingStore.CONSENT_VERSION;
        boolean ready = consent && granted && AppBlockingService.connected;
        status.setText(planStatus());
        setState(permissionState, ready ? "✓ Доступ включён"
            : !consent ? "Прочитай описание доступа и согласись."
            : !granted ? "Включи Disbit в открывшихся настройках."
            : "Служба не запустилась. Выключи и снова включи доступ в настройках.", ready);
        permission.setVisibility(ready ? View.GONE : View.VISIBLE);
        permission.setText(granted && consent ? "Открыть настройки" : "Разрешить");
        setState(appsState, count > 0 ? "✓ Выбрано приложений: " + count : "Отметь, что закрывать после пропуска.", count > 0);
        choose.setText(count > 0 ? "Изменить список" : "Выбрать приложения");
        setState(checkState, active ? "✓ Ограничение включено" + end : ready && count > 0 ? "Включи и попробуй открыть выбранное приложение."
            : "Сначала закончи шаги выше.", active);
        if (power.isPowerSaveMode()) checkState.append("\nНа телефоне включено энергосбережение.");
        start.setVisibility(active ? View.GONE : View.VISIBLE); enable(start, ready && count > 0);
        stop.setVisibility(active ? View.VISIBLE : View.GONE);
    }
    private String planStatus() {
        if (BlockingStore.deviceId(this) == null) return "Телефон не подключён к обещаниям. Подключи его в Disbit: Профиль, Настройки, Блокировка приложений.";
        BlockingPlan plan = BlockingStore.plan(this);
        int n = plan == null ? 0 : plan.activeAt(BlockingStore.serverNow(this)).size();
        return n > 0 ? "Телефон подключён. Обещаний, из-за которых сейчас включена блокировка: " + n : "Телефон подключён. Сейчас ограничений за обещания нет.";
    }
    private void chooseApps() {
        if (BlockingStore.active(this)) {
            new AlertDialog.Builder(this).setMessage("Сначала сними активное ограничение.").setPositiveButton("Понятно", null).show(); return;
        }
        ArrayList<ResolveInfo> candidates = new ArrayList<>(getPackageManager().queryIntentActivities(
            new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0));
        candidates.sort(Comparator.comparing(r -> r.loadLabel(getPackageManager()).toString()));
        ArrayList<String> packages = new ArrayList<>(); ArrayList<String> labels = new ArrayList<>();
        for (ResolveInfo r : candidates) {
            String pkg = r.activityInfo.packageName;
            if (BlockingStore.selectable(this, pkg) && !packages.contains(pkg)) {
                packages.add(pkg); labels.add(r.loadLabel(getPackageManager()).toString());
            }
        }
        Set<String> selection = new HashSet<>(BlockingStore.selected(this)); selection.retainAll(packages);
        boolean[] checked = new boolean[packages.size()];
        for (int i = 0; i < checked.length; i++) checked[i] = selection.contains(packages.get(i));
        new AlertDialog.Builder(this).setTitle("Какие приложения закрывать")
            .setMultiChoiceItems(labels.toArray(new String[0]), checked, (d, which, value) -> {
                if (value) selection.add(packages.get(which)); else selection.remove(packages.get(which));
            }).setNegativeButton("Отмена", null).setPositiveButton("Сохранить", (d, w) -> {
                BlockingStore.prefs(this).edit().putStringSet("packages", selection).commit(); updateStatus();
            }).show();
    }
    @Override protected void onResume() { super.onResume(); handler.post(tick); }
    @Override protected void onPause() { handler.removeCallbacks(tick); super.onPause(); }
}
