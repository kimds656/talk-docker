# ============================================================
# ProGuard rules for assetTalk (Capacitor 6 hybrid app)
# 향후 minifyEnabled true 활성화를 위한 룰셋
# ============================================================

# 디버그 시 줄번호 보존 — 크래시 리포트에서 스택트레이스 추적
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# ── Capacitor Bridge ────────────────────────────────────────
# WebView ↔ Java 브릿지가 리플렉션으로 호출하므로 plugin 클래스 보존
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class * extends com.getcapacitor.Plugin { *; }

# Capacitor 플러그인이 native 메소드를 JS 에서 reflection 호출
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
}

# ── Cordova 호환 레이어 ─────────────────────────────────────
-keep class org.apache.cordova.** { *; }

# ── Firebase / FCM ──────────────────────────────────────────
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }

# ── WebView JavaScript Interface ─────────────────────────────
# 만약 추후 @JavascriptInterface 사용 시 풀패키지 명시
# -keepclassmembers class your.package.WebAppInterface {
#     public *;
# }

# ── AndroidX / Material ─────────────────────────────────────
-keep class androidx.** { *; }
-dontwarn androidx.**

# ── 모델/직렬화 클래스 보호 (예: JSON 매핑) ─────────────────
# 사용 시 패키지 추가 필요
# -keep class com.kfs.assettalk.model.** { *; }

# ── 기타 안전 룰 ─────────────────────────────────────────────
-dontwarn java.lang.invoke.**
-dontwarn org.codehaus.mojo.**
