package com.example.util

import kotlin.math.pow
import kotlin.math.roundToLong

data class EmiSummary(
    val loanAmount: Long,
    val annualRatePercent: Double,
    val tenureMonths: Int,
    val monthlyEmi: Long,
    val totalPayable: Long,
    val totalInterest: Long
)

data class AmortizationRow(
    val month: Int,
    val interest: Long,
    val principal: Long,
    val balance: Long
)

data class EligibilitySummary(
    val netMonthlyIncome: Long,
    val existingEmis: Long,
    val allowedFoirPercent: Double,
    val maxPermissibleEmi: Long,
    val eligibleLoanAmount: Long
)

object CalculatorMath {
    fun calculateEmi(
        principal: Long,
        annualRatePercent: Double,
        tenureMonths: Int
    ): EmiSummary {
        val safePrincipal = principal.coerceAtLeast(0L)
        val safeMonths = tenureMonths.coerceAtLeast(1)
        val monthlyRate = annualRatePercent / 12.0 / 100.0

        val emiDouble = if (monthlyRate <= 0.0) {
            safePrincipal.toDouble() / safeMonths.toDouble()
        } else {
            val factor = (1.0 + monthlyRate).pow(safeMonths.toDouble())
            (safePrincipal.toDouble() * monthlyRate * factor) / (factor - 1.0)
        }

        val monthlyEmi = emiDouble.roundToLong()
        val totalPayable = monthlyEmi * safeMonths
        val totalInterest = (totalPayable - safePrincipal).coerceAtLeast(0L)

        return EmiSummary(
            loanAmount = safePrincipal,
            annualRatePercent = annualRatePercent,
            tenureMonths = safeMonths,
            monthlyEmi = monthlyEmi,
            totalPayable = totalPayable,
            totalInterest = totalInterest
        )
    }

    fun calculateFoirPercent(
        monthlyEmi: Long,
        existingEmis: Long,
        netMonthlyIncome: Long
    ): Double {
        if (netMonthlyIncome <= 0L) return 0.0
        val totalObligations = (monthlyEmi + existingEmis).coerceAtLeast(0L)
        return (totalObligations.toDouble() / netMonthlyIncome.toDouble()) * 100.0
    }

    fun calculateEligibility(
        netMonthlyIncome: Long,
        existingEmis: Long,
        annualRatePercent: Double,
        tenureMonths: Int,
        allowedFoirPercent: Double = 55.0
    ): EligibilitySummary {
        val maxEmi = ((netMonthlyIncome * (allowedFoirPercent / 100.0)) - existingEmis)
            .coerceAtLeast(0.0)
        val monthlyRate = annualRatePercent / 12.0 / 100.0
        val safeMonths = tenureMonths.coerceAtLeast(1)

        val eligibleLoan = if (maxEmi <= 0.0) {
            0L
        } else if (monthlyRate <= 0.0) {
            (maxEmi * safeMonths).roundToLong()
        } else {
            val factor = (1.0 + monthlyRate).pow(safeMonths.toDouble())
            (maxEmi * (factor - 1.0) / (monthlyRate * factor)).roundToLong()
        }

        return EligibilitySummary(
            netMonthlyIncome = netMonthlyIncome,
            existingEmis = existingEmis,
            allowedFoirPercent = allowedFoirPercent,
            maxPermissibleEmi = maxEmi.roundToLong(),
            eligibleLoanAmount = eligibleLoan
        )
    }

    fun buildSchedule(
        principal: Long,
        annualRatePercent: Double,
        tenureMonths: Int
    ): List<AmortizationRow> {
        val safePrincipal = principal.coerceAtLeast(0L)
        val safeMonths = tenureMonths.coerceAtLeast(1)
        val monthlyRate = annualRatePercent / 12.0 / 100.0
        val emiSummary = calculateEmi(safePrincipal, annualRatePercent, safeMonths)
        val emiDouble = if (monthlyRate <= 0.0) {
            safePrincipal.toDouble() / safeMonths
        } else {
            val factor = (1.0 + monthlyRate).pow(safeMonths.toDouble())
            (safePrincipal.toDouble() * monthlyRate * factor) / (factor - 1.0)
        }

        val rows = ArrayList<AmortizationRow>(safeMonths)
        var remaining = safePrincipal.toDouble()
        for (month in 1..safeMonths) {
            val interestDouble = if (monthlyRate <= 0.0) 0.0 else remaining * monthlyRate
            val principalDouble = if (month == safeMonths) remaining else (emiDouble - interestDouble).coerceAtMost(remaining)
            remaining = (remaining - principalDouble).coerceAtLeast(0.0)
            rows.add(
                AmortizationRow(
                    month = month,
                    interest = interestDouble.roundToLong(),
                    principal = principalDouble.roundToLong(),
                    balance = remaining.roundToLong()
                )
            )
        }
        return rows
    }
}
