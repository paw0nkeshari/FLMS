package com.example.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

private val FlmsLightColorScheme = lightColorScheme(
    primary = FlmsElectricIndigo,
    onPrimary = FlmsWhite,
    primaryContainer = FlmsIndigoSoft,
    onPrimaryContainer = FlmsDeepIndigo,
    secondary = FlmsDeepIndigo,
    onSecondary = FlmsWhite,
    secondaryContainer = Color(0xFFE0E7FF),
    onSecondaryContainer = FlmsDeepIndigo,
    tertiary = FlmsEmerald,
    onTertiary = FlmsWhite,
    tertiaryContainer = Color(0xFFD1FAE5),
    onTertiaryContainer = Color(0xFF065F46),
    background = FlmsBackgroundLight,
    onBackground = FlmsTextPrimaryLight,
    surface = FlmsSurfaceLight,
    onSurface = FlmsTextPrimaryLight,
    surfaceVariant = FlmsSurfaceVariantLight,
    onSurfaceVariant = FlmsTextSecondaryLight,
    outline = FlmsOutlineLight,
    error = Color(0xFFDC2626),
    onError = FlmsWhite
)

private val FlmsDarkColorScheme = darkColorScheme(
    primary = Color(0xFF818CF8),
    onPrimary = Color(0xFF0B0D14),
    primaryContainer = Color(0xFF1E1B4B),
    onPrimaryContainer = Color(0xFFE0E7FF),
    secondary = Color(0xFF6366F1),
    onSecondary = FlmsWhite,
    secondaryContainer = Color(0xFF1E2438),
    onSecondaryContainer = Color(0xFFC7D2FE),
    tertiary = Color(0xFF34D399),
    onTertiary = Color(0xFF042216),
    tertiaryContainer = Color(0xFF063222),
    onTertiaryContainer = Color(0xFF6EE7B7),
    background = FlmsBackgroundDark,
    onBackground = FlmsTextPrimaryDark,
    surface = FlmsSurfaceDark,
    onSurface = FlmsTextPrimaryDark,
    surfaceVariant = FlmsSurfaceVariantDark,
    onSurfaceVariant = FlmsTextSecondaryDark,
    outline = FlmsOutlineDark,
    error = Color(0xFFFCA5A5),
    onError = Color(0xFF450A0A)
)

val FlmsShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(26.dp)
)

@Composable
fun FlmsTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    val colorScheme = if (darkTheme) FlmsDarkColorScheme else FlmsLightColorScheme
    val semanticColors = if (darkTheme) DarkFlmsSemanticColors else LightFlmsSemanticColors

    CompositionLocalProvider(LocalFlmsColors provides semanticColors) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = FlmsTypography,
            shapes = FlmsShapes,
            content = content
        )
    }
}
