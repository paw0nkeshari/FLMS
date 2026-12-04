package com.example.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

// Primary Indigo Fintech Palette & Semantic Palette
val FlmsDeepIndigo = Color(0xFF1E1B4B)
val FlmsElectricIndigo = Color(0xFF4338CA)
val FlmsIndigoBright = Color(0xFF6366F1)
val FlmsIndigoSoft = Color(0xFFEEF2FF)
val FlmsEmerald = Color(0xFF10B981)
val FlmsAmber = Color(0xFFF59E0B)
val FlmsRose = Color(0xFFEF4444)
val FlmsWhite = Color(0xFFFFFFFF)

// Backwards-compatible aliases mapped to the Indigo palette
val FlmsPurple = FlmsDeepIndigo
val FlmsPurpleDeep = Color(0xFF131135)
val FlmsPurpleLight = FlmsElectricIndigo
val FlmsOrange = FlmsElectricIndigo
val FlmsCopper = FlmsAmber
val FlmsApricot = Color(0xFFFBBF24)

val FlmsBackgroundLight = Color(0xFFF8FAFC)
val FlmsSurfaceLight = Color(0xFFFFFFFF)
val FlmsSurfaceVariantLight = Color(0xFFF1F5F9)
val FlmsOutlineLight = Color(0xFFE2E8F0)
val FlmsTextPrimaryLight = Color(0xFF0F172A)
val FlmsTextSecondaryLight = Color(0xFF475569)

// True AMOLED Dark Theme (#000000 canvas, #0B0D14 card surfaces, #1E2438 borders)
val FlmsBackgroundDark = Color(0xFF000000)
val FlmsSurfaceDark = Color(0xFF0B0D14)
val FlmsSurfaceVariantDark = Color(0xFF131726)
val FlmsOutlineDark = Color(0xFF1E2438)
val FlmsTextPrimaryDark = Color(0xFFF8FAFC)
val FlmsTextSecondaryDark = Color(0xFF94A3B8)

@Immutable
data class FlmsSemanticColors(
    val headerStart: Color,
    val headerEnd: Color,
    val headerGlass: Color,
    val onHeader: Color,
    val onHeaderMuted: Color,
    val cardBorder: Color,
    val inputBackground: Color,
    val progressTrack: Color,
    val progressAmber: Color,
    val infoBg: Color,
    val infoFg: Color,
    val warningBg: Color,
    val warningFg: Color,
    val warningBannerBg: Color,
    val dangerBg: Color,
    val dangerFg: Color,
    val dangerBorder: Color,
    val successBg: Color,
    val successFg: Color,
    val skyBg: Color,
    val skyFg: Color,
    val locationPanelBg: Color,
    val locationPanelBorder: Color,
    val chartPrincipal: Color,
    val chartInterest: Color
)

val LightFlmsSemanticColors = FlmsSemanticColors(
    headerStart = Color(0xFF1E1B4B),
    headerEnd = Color(0xFF4338CA),
    headerGlass = Color(0x28FFFFFF),
    onHeader = Color(0xFFFFFFFF),
    onHeaderMuted = Color(0xFFC7D2FE),
    cardBorder = Color(0xFFE2E8F0),
    inputBackground = Color(0xFFFFFFFF),
    progressTrack = Color(0x33FFFFFF),
    progressAmber = Color(0xFFF59E0B),
    infoBg = Color(0xFFEEF2FF),
    infoFg = Color(0xFF4338CA),
    warningBg = Color(0xFFFEF3C7),
    warningFg = Color(0xFF92400E),
    warningBannerBg = Color(0xFFFFFBEB),
    dangerBg = Color(0xFFFEE2E2),
    dangerFg = Color(0xFF991B1B),
    dangerBorder = Color(0xFFFECACA),
    successBg = Color(0xFFD1FAE5),
    successFg = Color(0xFF065F46),
    skyBg = Color(0xFFE0E7FF),
    skyFg = Color(0xFF3730A3),
    locationPanelBg = Color(0xFFECFDF5),
    locationPanelBorder = Color(0xFFA7F3D0),
    chartPrincipal = Color(0xFF4338CA),
    chartInterest = Color(0xFFF59E0B)
)

val DarkFlmsSemanticColors = FlmsSemanticColors(
    headerStart = Color(0xFF0B0D14),
    headerEnd = Color(0xFF1E1B4B),
    headerGlass = Color(0x24FFFFFF),
    onHeader = Color(0xFFF8FAFC),
    onHeaderMuted = Color(0xFFA5B4FC),
    cardBorder = Color(0xFF1E2438),
    inputBackground = Color(0xFF0F131F),
    progressTrack = Color(0x28FFFFFF),
    progressAmber = Color(0xFFFBBF24),
    infoBg = Color(0xFF1E1B4B),
    infoFg = Color(0xFFA5B4FC),
    warningBg = Color(0xFF332206),
    warningFg = Color(0xFFFCD34D),
    warningBannerBg = Color(0xFF281A04),
    dangerBg = Color(0xFF3B1219),
    dangerFg = Color(0xFFFCA5A5),
    dangerBorder = Color(0xFF5C1D28),
    successBg = Color(0xFF063222),
    successFg = Color(0xFF6EE7B7),
    skyBg = Color(0xFF172042),
    skyFg = Color(0xFF93C5FD),
    locationPanelBg = Color(0xFF08281D),
    locationPanelBorder = Color(0xFF134E39),
    chartPrincipal = Color(0xFF818CF8),
    chartInterest = Color(0xFFFBBF24)
)

val LocalFlmsColors = staticCompositionLocalOf { LightFlmsSemanticColors }
