# WakeMate release rules.
-keepattributes Signature
-keepclassmembers class app.wakemate.privatealarm.network.** { *; }
-keepclassmembers class * extends androidx.room.RoomDatabase { <init>(); }
-dontwarn okhttp3.**
-dontwarn org.conscrypt.**
