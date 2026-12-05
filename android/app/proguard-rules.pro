-keepattributes JavascriptInterface
-keep class io.celox.billard.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
