package app.wakemate.privatealarm.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val Cream = Color(0xFFF7F1E6)
val CreamCard = Color(0xFFFFFDF8)
val Ink = Color(0xFF1B1720)
val InkSoft = Color(0xFF4A4350)
val Purple = Color(0xFF6D4AFF)
val PurpleSoft = Color(0xFFEDE8FF)
val Coral = Color(0xFFFF6B57)
val Good = Color(0xFF1F8A5B)
val Warn = Color(0xFFA86400)

private val LightScheme = lightColorScheme(
    primary = Purple,
    onPrimary = Color.White,
    secondary = Coral,
    background = Cream,
    onBackground = Ink,
    surface = CreamCard,
    onSurface = Ink,
    surfaceVariant = PurpleSoft,
    onSurfaceVariant = InkSoft,
    error = Color(0xFFB3261E),
)

private val DarkScheme = darkColorScheme(
    primary = Color(0xFFA48BFF),
    onPrimary = Ink,
    secondary = Coral,
    background = Color(0xFF141018),
    onBackground = Color(0xFFF6F1EA),
    surface = Color(0xFF1E1924),
    onSurface = Color(0xFFF6F1EA),
    surfaceVariant = Color(0xFF2A2140),
    onSurfaceVariant = Color(0xFFCFC6D6),
    error = Color(0xFFFF8A80),
)

private val AppTypography = Typography(
    headlineLarge = TextStyle(fontSize = 32.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp),
    headlineSmall = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.SemiBold),
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp),
    labelLarge = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
)

@Composable
fun WakeMateTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    MaterialTheme(
        colorScheme = if (dark) DarkScheme else LightScheme,
        typography = AppTypography,
        content = content,
    )
}

/** True when the platform supports dynamic colour; kept for future use. */
val supportsDynamicColor: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
