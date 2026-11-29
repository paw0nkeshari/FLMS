package com.example.util

import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import androidx.core.content.FileProvider
import com.example.data.model.DsaPayoutStatus
import com.example.data.model.FlmsFormatters
import com.example.data.model.Lead
import com.example.data.model.LeadStatus
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object MisReportExporter {

    fun exportLeadsCsv(
        context: Context,
        leads: List<Lead>,
        reportTitle: String = "FLMS MIS Report"
    ): Result<Uri> {
        return runCatching {
            val reportsDir = File(context.filesDir, "reports").apply { mkdirs() }
            val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
            val file = File(reportsDir, "flms_mis_$stamp.csv")
            val dateFmt = SimpleDateFormat("dd-MM-yyyy HH:mm", Locale.US)

            val sb = StringBuilder()
            sb.append('\uFEFF') // UTF-8 BOM for Excel compatibility
            sb.appendLine("# ${csvEscape(reportTitle)} | Generated ${dateFmt.format(Date())} | Rows: ${leads.size}")
            sb.appendLine(
                listOf(
                    "Lead Number",
                    "Customer Name",
                    "Mobile (Masked)",
                    "Officer",
                    "Branch",
                    "Area",
                    "Product",
                    "Requested INR",
                    "Sanctioned INR",
                    "Disbursed INR",
                    "DSA ID",
                    "DSA Payout Status",
                    "DSA Commission INR",
                    "Status",
                    "Next Follow-up",
                    "Created At"
                ).joinToString(",")
            )

            leads.forEach { lead ->
                val created = lead.createdAt?.toDate()?.let { dateFmt.format(it) }.orEmpty()
                val row = listOf(
                    lead.leadNumber,
                    lead.customerName,
                    FlmsFormatters.maskMobile(lead.mobile),
                    lead.ownerName,
                    lead.branchName,
                    lead.area.ifBlank { lead.city },
                    lead.product,
                    lead.loanAmount.toString(),
                    (lead.sanctionedAmount ?: 0L).toString(),
                    (lead.disbursedAmount ?: 0L).toString(),
                    lead.dsaId,
                    DsaPayoutStatus.fromCode(lead.dsaPayoutStatus).label,
                    (lead.dsaCommissionAmount ?: 0L).toString(),
                    LeadStatus.fromCode(lead.status).label,
                    lead.nextFollowUpLabel,
                    created
                ).joinToString(",") { csvEscape(it) }
                sb.appendLine(row)
            }

            file.writeText(sb.toString(), Charsets.UTF_8)
            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        }
    }

    fun exportLeadsPdf(
        context: Context,
        leads: List<Lead>,
        reportTitle: String = "FLMS MIS Performance Report",
        officerOrScope: String = "Field Operations"
    ): Result<Uri> {
        return runCatching {
            val reportsDir = File(context.filesDir, "reports").apply { mkdirs() }
            val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
            val file = File(reportsDir, "flms_mis_$stamp.pdf")

            val pdf = PdfDocument()
            val pageWidth = 595
            val pageHeight = 842
            val margin = 32f

            val purplePaint = Paint().apply { color = Color.parseColor("#561599") }
            val orangePaint = Paint().apply { color = Color.parseColor("#ED5B00") }
            val headerTitlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.WHITE
                textSize = 18f
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            }
            val headerSubPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.parseColor("#F3E8FF")
                textSize = 10.5f
            }
            val sectionPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.parseColor("#1D1633")
                textSize = 12.5f
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            }
            val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.parseColor("#6A5F80")
                textSize = 9.5f
            }
            val rowTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.parseColor("#1D1633")
                textSize = 9.2f
            }
            val dividerPaint = Paint().apply {
                color = Color.parseColor("#E6DFF2")
                strokeWidth = 1f
            }

            val totalRequested = leads.sumOf { it.loanAmount }
            val totalSanctioned = leads.sumOf { it.sanctionedAmount ?: 0L }
            val totalDisbursed = leads.sumOf { it.disbursedAmount ?: 0L }
            val approvedCount = leads.count {
                val st = LeadStatus.fromCode(it.status)
                st == LeadStatus.APPROVED || st == LeadStatus.DISBURSED
            }

            fun drawPageHeader(canvas: Canvas, pageNum: Int) {
                canvas.drawRect(0f, 0f, pageWidth.toFloat(), 86f, purplePaint)
                canvas.drawRect(0f, 82f, pageWidth.toFloat(), 86f, orangePaint)
                canvas.drawText(reportTitle, margin, 36f, headerTitlePaint)
                val genStr = SimpleDateFormat("dd MMM yyyy, hh:mm a", Locale.US).format(Date())
                canvas.drawText("$officerOrScope  |  Generated: $genStr  |  Page $pageNum", margin, 60f, headerSubPaint)
            }

            var pageNum = 1
            var page = pdf.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, pageNum).create())
            var canvas = page.canvas
            drawPageHeader(canvas, pageNum)

            var y = 112f
            canvas.drawText("Executive Summary", margin, y, sectionPaint)
            y += 18f
            canvas.drawText(
                "Total Leads: ${leads.size}   |   Approved/Disbursed: $approvedCount   |   Requested: ${FlmsFormatters.formatCompactInr(totalRequested)}",
                margin,
                y,
                rowTextPaint
            )
            y += 15f
            canvas.drawText(
                "Sanctioned Volume: ${FlmsFormatters.formatCompactInr(totalSanctioned)}   |   Disbursed Volume: ${FlmsFormatters.formatCompactInr(totalDisbursed)}",
                margin,
                y,
                rowTextPaint
            )
            y += 18f
            canvas.drawLine(margin, y, pageWidth - margin, y, dividerPaint)
            y += 18f

            // Table Header
            fun drawTableHeader() {
                canvas.drawText("Lead ID", margin, y, labelPaint)
                canvas.drawText("Customer", margin + 82f, y, labelPaint)
                canvas.drawText("Branch / Product", margin + 215f, y, labelPaint)
                canvas.drawText("Amount", margin + 365f, y, labelPaint)
                canvas.drawText("Stage", margin + 455f, y, labelPaint)
                y += 8f
                canvas.drawLine(margin, y, pageWidth - margin, y, dividerPaint)
                y += 14f
            }

            drawTableHeader()

            leads.forEach { lead ->
                if (y > pageHeight - 48f) {
                    pdf.finishPage(page)
                    pageNum++
                    page = pdf.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, pageNum).create())
                    canvas = page.canvas
                    drawPageHeader(canvas, pageNum)
                    y = 112f
                    drawTableHeader()
                }
                val st = LeadStatus.fromCode(lead.status).label
                val amtStr = FlmsFormatters.formatCompactInr(lead.disbursedAmount ?: lead.loanAmount)
                canvas.drawText(lead.leadNumber.take(14), margin, y, rowTextPaint)
                canvas.drawText(lead.customerName.take(22), margin + 82f, y, rowTextPaint)
                canvas.drawText("${lead.branchName.take(12)} · ${lead.productCode.ifBlank { "BL" }}", margin + 215f, y, rowTextPaint)
                canvas.drawText(amtStr.take(15), margin + 365f, y, rowTextPaint)
                canvas.drawText(st.take(16), margin + 455f, y, rowTextPaint)
                y += 16f
            }

            pdf.finishPage(page)
            FileOutputStream(file).use { out -> pdf.writeTo(out) }
            pdf.close()

            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        }
    }

    fun shareExportedFile(context: Context, uri: Uri, mimeType: String, title: String) {
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = mimeType
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(shareIntent, "Share $title")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(chooser)
    }

    private fun csvEscape(raw: String): String {
        val clean = raw.replace("\r", " ").replace("\n", " ")
        return if (clean.contains(",") || clean.contains("\"")) {
            "\"${clean.replace("\"", "\"\"")}\""
        } else {
            clean
        }
    }
}
