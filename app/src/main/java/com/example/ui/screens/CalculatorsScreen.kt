package com.example.ui.screens

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.ui.components.FlmsBackButton
import com.example.ui.components.FlmsCard
import com.example.ui.components.FlmsHeaderContainer
import com.example.ui.components.FlmsLabeledTextField
import com.example.ui.components.FlmsOutlinedButton
import com.example.ui.components.FlmsPrimaryButton
import com.example.ui.components.StatusPill
import com.example.ui.theme.FlmsNumericStyle
import com.example.ui.theme.LocalFlmsColors
import com.example.util.CalculatorMath
import kotlin.math.roundToInt
import kotlin.math.roundToLong

private enum class CalculatorTab(val label: String) {
    EMI("EMI"),
    FOIR("FOIR"),
    ELIGIBILITY("Eligibility"),
    SCHEDULE("Schedule")
}

@Composable
fun CalculatorsScreen(
    initialLoanAmount: Long = 1_000_000L,
    preselectedLead: Lead? = null,
    availableLeads: List<Lead>,
    onBack: () -> Unit,
    onAttachToLead: (Lead, Long, Double, Long, Double) -> Unit
) {
    val context = LocalContext.current
    val semantic = LocalFlmsColors.current
    var selectedTab by rememberSaveable { mutableStateOf(CalculatorTab.EMI) }

    var loanAmount by rememberSaveable { mutableLongStateOf(initialLoanAmount.coerceIn(100_000L, 10_000_000L)) }
    var interestRate by rememberSaveable { mutableDoubleStateOf(12.0) }
    var tenureMonths by rememberSaveable { mutableIntStateOf(60) }
    var netMonthlyIncomeInput by rememberSaveable { mutableStateOf("80000") }
    var existingEmisInput by rememberSaveable { mutableStateOf("10000") }
    var maxFoirInput by rememberSaveable { mutableDoubleStateOf(55.0) }

    var showLeadPickerDialog by remember { mutableStateOf(false) }

    BackHandler { onBack() }

    val emiSummary = remember(loanAmount, interestRate, tenureMonths) {
        CalculatorMath.calculateEmi(loanAmount, interestRate, tenureMonths)
    }
    val netIncome = netMonthlyIncomeInput.toLongOrNull()?.coerceAtLeast(1L) ?: 80_000L
    val existingEmis = existingEmisInput.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
    val foirPercent = remember(emiSummary.monthlyEmi, existingEmis, netIncome) {
        CalculatorMath.calculateFoirPercent(emiSummary.monthlyEmi, existingEmis, netIncome)
    }
    val eligibility = remember(netIncome, existingEmis, interestRate, tenureMonths, maxFoirInput) {
        CalculatorMath.calculateEligibility(netIncome, existingEmis, interestRate, tenureMonths, maxFoirInput)
    }
    val scheduleRows = remember(loanAmount, interestRate, tenureMonths) {
        CalculatorMath.buildSchedule(loanAmount, interestRate, tenureMonths)
    }
    val (foirRiskLabel, foirRiskColors) = when {
        foirPercent < 45.0 -> "Healthy" to (semantic.successBg to semantic.successFg)
        foirPercent <= 55.0 -> "Moderate" to (semantic.warningBg to semantic.warningFg)
        else -> "High Risk" to (semantic.dangerBg to semantic.dangerFg)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        FlmsHeaderContainer(bottomCornerRadius = 26.dp) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                FlmsBackButton(onClick = onBack)
                Spacer(modifier = Modifier.width(12.dp))
                Text(
                    text = "Calculators",
                    style = MaterialTheme.typography.headlineSmall,
                    color = semantic.onHeader
                )
            }

            Spacer(modifier = Modifier.height(14.dp))

            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                color = semantic.headerGlass
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(4.dp)
                ) {
                    CalculatorTab.entries.forEach { tab ->
                        val selected = tab == selectedTab
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(38.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (selected) MaterialTheme.colorScheme.surface else Color.Transparent)
                                .clickable { selectedTab = tab }
                                .testTag("calc_tab_${tab.name.lowercase()}"),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = tab.label,
                                style = MaterialTheme.typography.labelLarge,
                                color = if (selected) MaterialTheme.colorScheme.primary else semantic.onHeader,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            when (selectedTab) {
                CalculatorTab.EMI -> {
                    item {
                        FlmsCard(cornerRadius = 20.dp) {
                            SliderParamRow(
                                label = "Loan amount",
                                valueText = FlmsFormatters.formatInr(loanAmount),
                                value = loanAmount.toFloat(),
                                valueRange = 100_000f..10_000_000f,
                                onValueChange = { loanAmount = ((it / 25_000f).roundToLong() * 25_000L) }
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            SliderParamRow(
                                label = "Interest rate (p.a.)",
                                valueText = "${"%.1f".format(interestRate)}%",
                                value = interestRate.toFloat(),
                                valueRange = 6f..24f,
                                onValueChange = { interestRate = (it * 2f).roundToInt() / 2.0 }
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            SliderParamRow(
                                label = "Tenure",
                                valueText = "$tenureMonths months",
                                value = tenureMonths.toFloat(),
                                valueRange = 6f..240f,
                                onValueChange = { tenureMonths = ((it / 6f).roundToInt() * 6).coerceIn(6, 240) }
                            )
                        }
                    }

                    item {
                        FlmsCard(cornerRadius = 20.dp) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                EmiDonutChart(
                                    principal = emiSummary.loanAmount.toFloat(),
                                    interest = emiSummary.totalInterest.toFloat(),
                                    principalColor = semantic.chartPrincipal,
                                    interestColor = semantic.chartInterest,
                                    modifier = Modifier.size(92.dp)
                                )
                                Spacer(modifier = Modifier.width(16.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = "Estimated monthly EMI",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    Text(
                                        text = FlmsFormatters.formatInr(emiSummary.monthlyEmi),
                                        style = MaterialTheme.typography.displaySmall.merge(FlmsNumericStyle),
                                        color = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.testTag("emi_result_value")
                                    )
                                    Spacer(modifier = Modifier.height(4.dp))
                                    Text(
                                        text = "● Principal  ● Interest ${FlmsFormatters.formatInr(emiSummary.totalInterest)}",
                                        style = MaterialTheme.typography.bodySmall.merge(FlmsNumericStyle),
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }

                    item {
                        FlmsCard(cornerRadius = 20.dp) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "FOIR with this EMI",
                                    style = MaterialTheme.typography.titleSmall,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    StatusPill(
                                        text = foirRiskLabel,
                                        bg = foirRiskColors.first,
                                        fg = foirRiskColors.second
                                    )
                                    Text(
                                        text = "${"%.1f".format(foirPercent)}%",
                                        style = MaterialTheme.typography.titleMedium.merge(FlmsNumericStyle),
                                        color = foirRiskColors.second,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.height(10.dp))
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(8.dp)
                                    .clip(RoundedCornerShape(50))
                                    .background(MaterialTheme.colorScheme.surfaceVariant)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth((foirPercent.toFloat() / 100f).coerceIn(0.02f, 1f))
                                        .height(8.dp)
                                        .clip(RoundedCornerShape(50))
                                        .background(foirRiskColors.second)
                                )
                            }
                        }
                    }

                    item {
                        FlmsCard(cornerRadius = 20.dp) {
                            ScheduleHeaderRow()
                            HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                            scheduleRows.take(3).forEach { row ->
                                ScheduleDataRow(row)
                            }
                        }
                    }
                }

                CalculatorTab.FOIR -> {
                    item {
                        FlmsCard(cornerRadius = 20.dp) {
                            FlmsLabeledTextField(
                                label = "Net monthly income (₹)",
                                value = netMonthlyIncomeInput,
                                onValueChange = { netMonthlyIncomeInput = it.filter { c -> c.isDigit() }.take(9) },
                                placeholder = "80000",
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                            )
                            Spacer(modifier = Modifier.height(12.dp))
                            FlmsLabeledTextField(
                                label = "Existing monthly EMIs (₹)",
                                value = existingEmisInput,
                                onValueChange = { existingEmisInput = it.filter { c -> c.isDigit() }.take(8) },
                                placeholder = "10000",
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                            )
                            Spacer(modifier = Modifier.height(14.dp))
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = "Calculated FOIR: ${"%.1f".format(foirPercent)}%",
                                    style = MaterialTheme.typography.headlineSmall.merge(FlmsNumericStyle),
                                    color = MaterialTheme.colorScheme.primary
                                )
                                StatusPill(
                                    text = foirRiskLabel,
                                    bg = foirRiskColors.first,
                                    fg = foirRiskColors.second
                                )
                            }
                            Text(
                                text = "Includes proposed EMI of ${FlmsFormatters.formatInr(emiSummary.monthlyEmi)}",
                                style = MaterialTheme.typography.bodySmall.merge(FlmsNumericStyle),
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }

                CalculatorTab.ELIGIBILITY -> {
                    item {
                        FlmsCard(cornerRadius = 20.dp) {
                            FlmsLabeledTextField(
                                label = "Net monthly income (₹)",
                                value = netMonthlyIncomeInput,
                                onValueChange = { netMonthlyIncomeInput = it.filter { c -> c.isDigit() }.take(9) },
                                placeholder = "80000",
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                            )
                            Spacer(modifier = Modifier.height(12.dp))
                            FlmsLabeledTextField(
                                label = "Existing monthly EMIs (₹)",
                                value = existingEmisInput,
                                onValueChange = { existingEmisInput = it.filter { c -> c.isDigit() }.take(8) },
                                placeholder = "10000",
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                            )
                            Spacer(modifier = Modifier.height(12.dp))
                            SliderParamRow(
                                label = "Allowed max FOIR",
                                valueText = "${maxFoirInput.toInt()}%",
                                value = maxFoirInput.toFloat(),
                                valueRange = 35f..70f,
                                onValueChange = { maxFoirInput = (it / 5f).roundToInt() * 5.0 }
                            )
                            Spacer(modifier = Modifier.height(14.dp))
                            Text(
                                text = "Eligible loan amount",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = FlmsFormatters.formatInr(eligibility.eligibleLoanAmount),
                                style = MaterialTheme.typography.displaySmall.merge(FlmsNumericStyle),
                                color = semantic.successFg
                            )
                            Text(
                                text = "Max permissible EMI: ${FlmsFormatters.formatInr(eligibility.maxPermissibleEmi)}/mo",
                                style = MaterialTheme.typography.bodySmall.merge(FlmsNumericStyle),
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }

                CalculatorTab.SCHEDULE -> {
                    item {
                        FlmsCard(cornerRadius = 20.dp) {
                            ScheduleHeaderRow()
                            HorizontalDivider(color = semantic.cardBorder, modifier = Modifier.padding(vertical = 8.dp))
                        }
                    }
                    items(scheduleRows, key = { it.month }) { row ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            color = MaterialTheme.colorScheme.surface,
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Box(modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                                ScheduleDataRow(row)
                            }
                        }
                    }
                }
            }

            item {
                Text(
                    text = "Estimates only. Not a loan approval or guaranteed eligibility.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 4.dp)
                )
            }
        }

        Surface(
            modifier = Modifier.fillMaxWidth(),
            color = MaterialTheme.colorScheme.background
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FlmsOutlinedButton(
                    text = "Reset",
                    onClick = {
                        loanAmount = 1_000_000L
                        interestRate = 12.0
                        tenureMonths = 60
                        netMonthlyIncomeInput = "80000"
                        existingEmisInput = "10000"
                        maxFoirInput = 55.0
                    },
                    modifier = Modifier.weight(0.85f),
                    testTag = "calc_reset_button"
                )
                FlmsOutlinedButton(
                    text = "Share",
                    icon = Icons.Outlined.Share,
                    onClick = {
                        val summary = buildString {
                            appendLine("FLMS Loan Estimate Summary")
                            appendLine("Loan Amount: ${FlmsFormatters.formatInr(loanAmount)}")
                            appendLine("Interest Rate: ${"%.1f".format(interestRate)}% p.a.")
                            appendLine("Tenure: $tenureMonths months")
                            appendLine("Monthly EMI: ${FlmsFormatters.formatInr(emiSummary.monthlyEmi)}")
                            appendLine("Total Interest: ${FlmsFormatters.formatInr(emiSummary.totalInterest)}")
                            appendLine("FOIR: ${"%.1f".format(foirPercent)}% ($foirRiskLabel)")
                            append("Note: Estimates only. Not a loan approval.")
                        }
                        val shareIntent = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_TEXT, summary)
                        }
                        runCatching {
                            context.startActivity(Intent.createChooser(shareIntent, "Share Loan Estimate"))
                        }
                    },
                    modifier = Modifier.weight(0.95f),
                    testTag = "calc_share_button"
                )
                FlmsPrimaryButton(
                    text = "Attach",
                    onClick = {
                        if (preselectedLead != null) {
                            onAttachToLead(
                                preselectedLead,
                                emiSummary.monthlyEmi,
                                interestRate,
                                tenureMonths.toLong(),
                                foirPercent
                            )
                        } else {
                            showLeadPickerDialog = true
                        }
                    },
                    modifier = Modifier.weight(1.1f),
                    testTag = "calc_attach_button"
                )
            }
        }
    }

    if (showLeadPickerDialog) {
        AlertDialog(
            onDismissRequest = { showLeadPickerDialog = false },
            title = { Text("Attach estimate to lead") },
            text = {
                if (availableLeads.isEmpty()) {
                    Text("No active leads found. Create a lead first to attach this estimate.")
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        availableLeads.take(8).forEach { lead ->
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable {
                                        showLeadPickerDialog = false
                                        onAttachToLead(
                                            lead,
                                            emiSummary.monthlyEmi,
                                            interestRate,
                                            tenureMonths.toLong(),
                                            foirPercent
                                        )
                                    },
                                color = MaterialTheme.colorScheme.surfaceVariant
                            ) {
                                Column(modifier = Modifier.padding(12.dp)) {
                                    Text(lead.customerName, style = MaterialTheme.typography.titleSmall)
                                    Text(
                                        "${lead.leadNumber} · ${FlmsFormatters.formatInr(lead.loanAmount)}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showLeadPickerDialog = false }) { Text("Close") }
            }
        )
    }
}

@Composable
private fun SliderParamRow(
    label: String,
    valueText: String,
    value: Float,
    valueRange: ClosedFloatingPointRange<Float>,
    onValueChange: (Float) -> Unit
) {
    Column {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(
                text = valueText,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                fontWeight = FontWeight.Bold
            )
        }
        Slider(
            value = value,
            onValueChange = onValueChange,
            valueRange = valueRange,
            colors = SliderDefaults.colors(
                thumbColor = MaterialTheme.colorScheme.primary,
                activeTrackColor = MaterialTheme.colorScheme.primary
            )
        )
    }
}

@Composable
private fun EmiDonutChart(
    principal: Float,
    interest: Float,
    principalColor: Color,
    interestColor: Color,
    modifier: Modifier = Modifier
) {
    val total = (principal + interest).coerceAtLeast(1f)
    val principalSweep = (principal / total) * 360f
    val interestSweep = (interest / total) * 360f

    Canvas(modifier = modifier) {
        val strokeWidth = 14.dp.toPx()
        drawArc(
            color = principalColor,
            startAngle = -90f,
            sweepAngle = principalSweep,
            useCenter = false,
            style = Stroke(width = strokeWidth, cap = StrokeCap.Butt)
        )
        drawArc(
            color = interestColor,
            startAngle = -90f + principalSweep,
            sweepAngle = interestSweep,
            useCenter = false,
            style = Stroke(width = strokeWidth, cap = StrokeCap.Butt)
        )
    }
}

@Composable
private fun ScheduleHeaderRow() {
    Row(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = "Month",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(0.8f)
        )
        Text(
            text = "Interest",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1f)
        )
        Text(
            text = "Principal",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1f)
        )
        Text(
            text = "Balance",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1.2f)
        )
    }
}

@Composable
private fun ScheduleDataRow(row: com.example.util.AmortizationRow) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
    ) {
        Text(
            text = row.month.toString(),
            style = MaterialTheme.typography.bodySmall.merge(FlmsNumericStyle),
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(0.8f)
        )
        Text(
            text = FlmsFormatters.formatIndianNumber(row.interest),
            style = MaterialTheme.typography.bodySmall.merge(FlmsNumericStyle),
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1f)
        )
        Text(
            text = FlmsFormatters.formatIndianNumber(row.principal),
            style = MaterialTheme.typography.bodySmall.merge(FlmsNumericStyle),
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1f)
        )
        Text(
            text = FlmsFormatters.formatIndianNumber(row.balance),
            style = MaterialTheme.typography.bodySmall.merge(FlmsNumericStyle),
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1.2f)
        )
    }
}
