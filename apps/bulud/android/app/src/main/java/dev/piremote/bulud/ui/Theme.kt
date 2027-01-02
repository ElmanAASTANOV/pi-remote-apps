package dev.piremote.bulud.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import dev.piremote.bulud.R

// The colours of Bulud's page, see ../pi/web/app.css: one plain colour each, for the day and for the night
private val Light = lightColorScheme(
    primary = Color(0xFF17456E), onPrimary = Color.White,
    primaryContainer = Color(0xFFDBE5EC), onPrimaryContainer = Color(0xFF10202E),
    secondary = Color(0xFF5D6B78), onSecondary = Color.White,
    secondaryContainer = Color(0xFFDBE5EC), onSecondaryContainer = Color(0xFF10202E),
    tertiary = Color(0xFF2C7656), onTertiary = Color.White,
    tertiaryContainer = Color(0xFFDDEDE5), onTertiaryContainer = Color(0xFF10202E),
    background = Color.White, onBackground = Color(0xFF10202E),
    surface = Color.White, onSurface = Color(0xFF10202E),
    surfaceVariant = Color(0xFFE9EFF4), onSurfaceVariant = Color(0xFF5D6B78),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color.White,
    surfaceContainer = Color(0xFFF2F5F7), surfaceContainerHigh = Color(0xFFF2F5F7), surfaceContainerHighest = Color(0xFFE9EFF4),
    outline = Color(0xFFA3AEB8), outlineVariant = Color(0xFFE7EBEE),
    error = Color(0xFFB3312A), onError = Color.White, errorContainer = Color(0xFFF8EAE8), onErrorContainer = Color(0xFF5E1712),
    inverseSurface = Color(0xFF143D62), inverseOnSurface = Color.White, inversePrimary = Color(0xFFC3DCF2),
)
private val Dark = darkColorScheme(
    primary = Color.White, onPrimary = Color(0xFF0A0D14),
    primaryContainer = Color(0xFF2A3346), onPrimaryContainer = Color(0xFFEEF1F6),
    secondary = Color(0xFF98A1B3), onSecondary = Color(0xFF0A0D14),
    secondaryContainer = Color(0xFF2A3346), onSecondaryContainer = Color(0xFFEEF1F6),
    tertiary = Color(0xFF86C9A8), onTertiary = Color(0xFF0A0D14),
    tertiaryContainer = Color(0xFF1E3A2E), onTertiaryContainer = Color(0xFFEEF1F6),
    background = Color(0xFF0A0D14), onBackground = Color(0xFFEEF1F6),
    surface = Color(0xFF0A0D14), onSurface = Color(0xFFEEF1F6),
    surfaceVariant = Color(0xFF1B2231), onSurfaceVariant = Color(0xFF98A1B3),
    surfaceContainerLowest = Color(0xFF0A0D14), surfaceContainerLow = Color(0xFF121721),
    surfaceContainer = Color(0xFF121721), surfaceContainerHigh = Color(0xFF1A2130), surfaceContainerHighest = Color(0xFF1B2231),
    outline = Color(0xFF5D6678), outlineVariant = Color(0xFF1D2330),
    error = Color(0xFFFF8D84), onError = Color(0xFF2B1A1D), errorContainer = Color(0xFF2B1A1D), onErrorContainer = Color(0xFFFFC9C4),
    inverseSurface = Color(0xFF22344D), inverseOnSurface = Color(0xFFEEF1F6), inversePrimary = Color(0xFFC3DCF2),
)

@OptIn(ExperimentalTextApi::class)
private val Geist = FontFamily(
    listOf(400, 500, 600, 700).map { Font(R.font.geist, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it))) },
)
private val Words = Typography().run {
    fun TextStyle.geist(weight: FontWeight? = null, tight: Boolean = false) =
        copy(fontFamily = Geist, fontWeight = weight ?: fontWeight, letterSpacing = if (tight) (-0.02).em else 0.em)
    copy(
        displaySmall = displaySmall.geist(FontWeight.SemiBold, true), headlineMedium = headlineMedium.geist(FontWeight.SemiBold, true),
        headlineSmall = headlineSmall.geist(FontWeight.SemiBold, true), titleLarge = titleLarge.geist(FontWeight.SemiBold, true),
        titleMedium = titleMedium.geist(FontWeight.SemiBold), titleSmall = titleSmall.geist(FontWeight.SemiBold),
        bodyLarge = bodyLarge.geist(), bodyMedium = bodyMedium.geist(), bodySmall = bodySmall.geist(),
        labelLarge = labelLarge.geist(FontWeight.Medium), labelMedium = labelMedium.geist(FontWeight.Medium), labelSmall = labelSmall.geist(FontWeight.Medium),
    )
}

@Composable
fun isDark(look: String) = when (look) {
    "dark" -> true
    "light" -> false
    else -> isSystemInDarkTheme()
}

/** As the app looks right now, whoever chose it */
@Composable
fun isNight() = MaterialTheme.colorScheme.background == Dark.background

@Composable
fun BuludTheme(isDark: Boolean, content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = if (isDark) Dark else Light,
    typography = Words,
    shapes = Shapes(
        small = RoundedCornerShape(12.dp), medium = RoundedCornerShape(16.dp),
        large = RoundedCornerShape(22.dp), extraLarge = RoundedCornerShape(28.dp),
    ),
) {
    // Without it, text outside of a card is black, also on a dark screen
    CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onSurface, content = content)
}

@Composable
fun Glyph(
    @DrawableRes id: Int,
    label: String? = null,
    modifier: Modifier = Modifier,
    size: Dp = 24.dp,
    tint: Color = LocalContentColor.current,
) = Icon(painterResource(id), label, modifier.size(size), tint)
