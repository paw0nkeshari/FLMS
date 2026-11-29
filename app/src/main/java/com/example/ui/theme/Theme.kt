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
    primary = FlmsPurple,
    onPrimary = FlmsWhite,
    primaryContainer = Color(0xFFF3E8FF),
    onPrimaryContainer = FlmsPurpleDeep,
    secondary = FlmsOrange,
    onSecondary = FlmsWhite,
    secondaryContainer = Color(0xFFFFEFE5),
    onSecondaryContainer = Color(0xFF7D2E00),
    tertiary = FlmsCopper,
    onTertiary = FlmsWhite,
    tertiaryContainer = Color(0xFFFFF2E8),
    onTertiaryContainer = Color(0xFF6E3512),
    background = FlmsBackgroundLight,
    onBackground = FlmsTextPrimaryLight,
    surface = FlmsSurfaceLight,
    onSurface = FlmsTextPrimaryLight,
    surfaceVariant = FlmsSurfaceVariantLight,
    onSurfaceVariant = FlmsTextSecondaryLight,
    outline = FlmsOutlineLight,
    error = Color(0xFFC81E3A),
    onError = FlmsWhite
)

private val FlmsDarkColorScheme = darkColorScheme(
    primary = Color(0xFFB580FF),
    onPrimary = Color(0xFF280550),
    primaryContainer = Color(0xFF3E0E70),
    onPrimaryContainer = Color(0xFFF3E8FF),
    secondary = FlmsApricot,
    onSecondary = Color(0xFF3D1700),
    secondaryContainer = Color(0xFF562304),
    onSecondaryContainer = Color(0xFFFFE6D6),
    tertiary = FlmsCopper,
    onTertiary = FlmsWhite,
    tertiaryContainer = FlmsSurfaceVariantDark,
    onTertiaryContainer = FlmsApricot,
    background = FlmsBackgroundDark,
    onBackground = FlmsTextPrimaryDark,
    surface = FlmsSurfaceDark,
    onSurface = FlmsTextPrimaryDark,
    surfaceVariant = FlmsSurfaceVariantDark,
    onSurfaceVariant = FlmsTextSecondaryDark,
    outline = FlmsOutlineDark,
    error = Color(0xFFFF8FA0),
    onError = Color(0xFF4A0D18)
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
