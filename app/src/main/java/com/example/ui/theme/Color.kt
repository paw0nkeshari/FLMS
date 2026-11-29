package com.example.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

// Brand & Surface Palette (#561599, #ED5B00, #FFFFFF, #D87333, #E68F55)
val FlmsPurple = Color(0xFF561599)
val FlmsPurpleDeep = Color(0xFF3E0E70)
val FlmsPurpleLight = Color(0xFF7229BD)
val FlmsOrange = Color(0xFFED5B00)
val FlmsCopper = Color(0xFFD87333)
val FlmsApricot = Color(0xFFE68F55)
val FlmsWhite = Color(0xFFFFFFFF)

val FlmsBackgroundLight = Color(0xFFFAF8FC)
val FlmsSurfaceLight = Color(0xFFFFFFFF)
val FlmsSurfaceVariantLight = Color(0xFFF4EEFA)
val FlmsOutlineLight = Color(0xFFE7DDF2)
val FlmsTextPrimaryLight = Color(0xFF1D1230)
val FlmsTextSecondaryLight = Color(0xFF645A78)

val FlmsBackgroundDark = Color(0xFF120D1A)
val FlmsSurfaceDark = Color(0xFF1C1528)
val FlmsSurfaceVariantDark = Color(0xFF281F38)
val FlmsOutlineDark = Color(0xFF3A2E52)
val FlmsTextPrimaryDark = Color(0xFFFFFFFF)
val FlmsTextSecondaryDark = Color(0xFFCBBEE0)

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
    headerStart = Color(0xFF561599),
    headerEnd = Color(0xFF7024BC),
    headerGlass = Color(0x28FFFFFF),
    onHeader = Color(0xFFFFFFFF),
    onHeaderMuted = Color(0xFFEBDCFF),
    cardBorder = Color(0xFFEAE1F5),
    inputBackground = Color(0xFFFFFFFF),
    progressTrack = Color(0x38FFFFFF),
    progressAmber = Color(0xFFED5B00),
    infoBg = Color(0xFFF3E8FF),
    infoFg = Color(0xFF561599),
    warningBg = Color(0xFFFFEFE5),
    warningFg = Color(0xFFD87333),
    warningBannerBg = Color(0xFFFFEDE1),
    dangerBg = Color(0xFFFFE9EC),
    dangerFg = Color(0xFFC81E3A),
    dangerBorder = Color(0xFFF7CCD3),
    successBg = Color(0xFFDCF7E6),
    successFg = Color(0xFF15803D),
    skyBg = Color(0xFFFFF2E8),
    skyFg = Color(0xFFED5B00),
    locationPanelBg = Color(0xFFECFDF3),
    locationPanelBorder = Color(0xFFBCEBD0),
    chartPrincipal = Color(0xFF561599),
    chartInterest = Color(0xFFED5B00)
)

val DarkFlmsSemanticColors = FlmsSemanticColors(
    headerStart = Color(0xFF3E0E70),
    headerEnd = Color(0xFF561599),
    headerGlass = Color(0x26FFFFFF),
    onHeader = Color(0xFFFFFFFF),
    onHeaderMuted = Color(0xFFE3D2FF),
    cardBorder = Color(0xFF362A4C),
    inputBackground = Color(0xFF231B32),
    progressTrack = Color(0x33FFFFFF),
    progressAmber = Color(0xFFE68F55),
    infoBg = Color(0xFF3A1D62),
    infoFg = Color(0xFFD6B4FF),
    warningBg = Color(0xFF422614),
    warningFg = Color(0xFFE68F55),
    warningBannerBg = Color(0xFF3A2010),
    dangerBg = Color(0xFF441B25),
    dangerFg = Color(0xFFFF8FA0),
    dangerBorder = Color(0xFF6E2938),
    successBg = Color(0xFF143A26),
    successFg = Color(0xFF6EE7A0),
    skyBg = Color(0xFF4A230D),
    skyFg = Color(0xFFE68F55),
    locationPanelBg = Color(0xFF132D22),
    locationPanelBorder = Color(0xFF22543D),
    chartPrincipal = Color(0xFFB580FF),
    chartInterest = Color(0xFFED5B00)
)

val LocalFlmsColors = staticCompositionLocalOf { LightFlmsSemanticColors }
