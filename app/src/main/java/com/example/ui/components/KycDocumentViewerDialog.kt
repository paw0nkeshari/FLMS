package com.example.ui.components

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color as AndroidColor
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.util.Base64
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.UploadFile
import androidx.compose.material.icons.outlined.ZoomIn
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.data.model.DocType
import com.example.data.model.DocVerificationStatus
import com.example.data.model.LeadDocumentMeta
import com.example.ui.theme.LocalFlmsColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

fun decodeDocPreviewBitmap(localPath: String, previewBase64: String): ImageBitmap? {
    return runCatching {
        val file = if (localPath.isNotBlank()) File(localPath) else null
        when {
            file != null && file.exists() && file.length() > 0L -> {
                val opts = BitmapFactory.Options().apply { inSampleSize = 2 }
                BitmapFactory.decodeFile(file.absolutePath, opts)?.asImageBitmap()
            }
            previewBase64.isNotBlank() -> {
                val bytes = Base64.decode(previewBase64, Base64.DEFAULT)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
            }
            else -> null
        }
    }.getOrNull()
}

private fun renderPdfToBitmaps(localPath: String): List<ImageBitmap> {
    if (localPath.isBlank()) return emptyList()
    val file = File(localPath)
    if (!file.exists() || file.length() <= 0L) return emptyList()
    return runCatching {
        val out = mutableListOf<ImageBitmap>()
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
            PdfRenderer(pfd).use { renderer ->
                val count = renderer.pageCount.coerceAtMost(8)
                for (i in 0 until count) {
                    renderer.openPage(i).use { page ->
                        val bmp = Bitmap.createBitmap(
                            (page.width * 2).coerceAtMost(1400),
                            (page.height * 2).coerceAtMost(1980),
                            Bitmap.Config.ARGB_8888
                        )
                        Canvas(bmp).drawColor(AndroidColor.WHITE)
                        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        out.add(bmp.asImageBitmap())
                    }
                }
            }
        }
        out
    }.getOrDefault(emptyList())
}

@Composable
fun DocumentThumbnailTile(
    docType: DocType,
    docMeta: LeadDocumentMeta?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val semantic = LocalFlmsColors.current
    val isPdf = docMeta?.mimeType?.contains("pdf", ignoreCase = true) == true ||
        docMeta?.fileName?.endsWith(".pdf", ignoreCase = true) == true
    val preview = remember(docMeta?.localPath, docMeta?.previewBase64, isPdf) {
        if (docMeta == null || isPdf) null else decodeDocPreviewBitmap(docMeta.localPath, docMeta.previewBase64)
    }
    val verificationStatus = docMeta?.let { DocVerificationStatus.fromCode(it.verificationStatus) }

    val (badgeBg, badgeFg) = when (verificationStatus) {
        DocVerificationStatus.VERIFIED -> semantic.successBg to semantic.successFg
        DocVerificationStatus.REJECTED -> semantic.dangerBg to semantic.dangerFg
        DocVerificationStatus.PENDING -> semantic.warningBg to semantic.warningFg
        null -> semantic.infoBg to semantic.infoFg
    }

    Surface(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .testTag("kyc_tile_${docType.code.lowercase()}"),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
        border = BorderStroke(
            width = 1.dp,
            color = if (verificationStatus == DocVerificationStatus.REJECTED) semantic.dangerFg else semantic.cardBorder
        )
    ) {
        Column(modifier = Modifier.padding(10.dp)) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(84.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surface),
                contentAlignment = Alignment.Center
            ) {
                when {
                    preview != null -> {
                        Image(
                            bitmap = preview,
                            contentDescription = docType.label,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                    isPdf -> {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = Icons.Outlined.PictureAsPdf,
                                contentDescription = "PDF document",
                                tint = MaterialTheme.colorScheme.secondary,
                                modifier = Modifier.size(30.dp)
                            )
                            Text(
                                text = "PDF",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.secondary,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                    else -> {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(
                                imageVector = if (docType.cameraOnly) Icons.Outlined.PhotoCamera else Icons.Outlined.UploadFile,
                                contentDescription = "Missing ${docType.label}",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(26.dp)
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = "Tap to upload",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }
                if (docMeta != null) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(6.dp)
                            .size(24.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.55f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.ZoomIn,
                            contentDescription = "Inspect",
                            tint = Color.White,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = docType.label,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(modifier = Modifier.height(4.dp))
            StatusPill(
                text = verificationStatus?.label ?: "Not attached",
                bg = badgeBg,
                fg = badgeFg
            )
        }
    }
}

@Composable
fun KycDocumentViewerDialog(
    docType: DocType,
    docMeta: LeadDocumentMeta?,
    canReupload: Boolean,
    onDismiss: () -> Unit,
    onReuploadClick: () -> Unit
) {
    val semantic = LocalFlmsColors.current
    val isPdf = docMeta?.mimeType?.contains("pdf", ignoreCase = true) == true ||
        docMeta?.fileName?.endsWith(".pdf", ignoreCase = true) == true

    val imageBitmap = remember(docMeta?.localPath, docMeta?.previewBase64, isPdf) {
        if (docMeta == null || isPdf) null else decodeDocPreviewBitmap(docMeta.localPath, docMeta.previewBase64)
    }
    val pdfPages by produceState(initialValue = emptyList<ImageBitmap>(), docMeta?.localPath, isPdf) {
        value = if (docMeta != null && isPdf) {
            withContext(Dispatchers.IO) { renderPdfToBitmaps(docMeta.localPath) }
        } else {
            emptyList()
        }
    }

    var scale by remember { mutableFloatStateOf(1f) }
    var offsetX by remember { mutableFloatStateOf(0f) }
    var offsetY by remember { mutableFloatStateOf(0f) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xF0120B21))
                .statusBarsPadding()
        ) {
            // Top Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp)
                    .align(Alignment.TopCenter),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = docType.label,
                        style = MaterialTheme.typography.titleMedium,
                        color = Color.White,
                        fontWeight = FontWeight.Bold
                    )
                    if (docMeta != null) {
                        Text(
                            text = "${docMeta.fileName} · ${(docMeta.sizeBytes / 1024L).coerceAtLeast(1L)} KB",
                            style = MaterialTheme.typography.bodySmall,
                            color = Color.White.copy(alpha = 0.75f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                IconButton(
                    onClick = onDismiss,
                    modifier = Modifier
                        .size(48.dp)
                        .testTag("kyc_viewer_close")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Close,
                        contentDescription = "Close viewer",
                        tint = Color.White
                    )
                }
            }

            // Center zoomable image or PDF pages
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(top = 74.dp, bottom = 132.dp)
                    .pointerInput(imageBitmap) {
                        if (imageBitmap != null) {
                            detectTransformGestures { _, pan, zoom, _ ->
                                val nextScale = (scale * zoom).coerceIn(1f, 4f)
                                scale = nextScale
                                if (nextScale > 1f) {
                                    offsetX += pan.x
                                    offsetY += pan.y
                                } else {
                                    offsetX = 0f
                                    offsetY = 0f
                                }
                            }
                        }
                    },
                contentAlignment = Alignment.Center
            ) {
                when {
                    imageBitmap != null -> {
                        Image(
                            bitmap = imageBitmap,
                            contentDescription = docType.label,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(16.dp)
                                .graphicsLayer(
                                    scaleX = scale,
                                    scaleY = scale,
                                    translationX = offsetX,
                                    translationY = offsetY
                                )
                        )
                    }
                    isPdf && pdfPages.isNotEmpty() -> {
                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(16.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            itemsIndexed(pdfPages) { idx, pageBmp ->
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = Color.White
                                ) {
                                    Column(modifier = Modifier.padding(8.dp)) {
                                        Text(
                                            text = "Page ${idx + 1} of ${pdfPages.size}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = Color.DarkGray
                                        )
                                        Spacer(modifier = Modifier.height(6.dp))
                                        Image(
                                            bitmap = pageBmp,
                                            contentDescription = "PDF page ${idx + 1}",
                                            contentScale = ContentScale.FillWidth,
                                            modifier = Modifier.fillMaxWidth()
                                        )
                                    }
                                }
                            }
                        }
                    }
                    else -> {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.padding(24.dp)
                        ) {
                            Icon(
                                imageVector = if (isPdf) Icons.Outlined.PictureAsPdf else Icons.Outlined.Description,
                                contentDescription = null,
                                tint = Color.White.copy(alpha = 0.7f),
                                modifier = Modifier.size(56.dp)
                            )
                            Spacer(modifier = Modifier.height(12.dp))
                            Text(
                                text = if (docMeta == null) {
                                    "No ${docType.label} file attached yet."
                                } else {
                                    "Full file stored on original capture device (${docMeta.fileName})."
                                },
                                style = MaterialTheme.typography.bodyMedium,
                                color = Color.White.copy(alpha = 0.85f)
                            )
                        }
                    }
                }
            }

            // Bottom verification bar + Replace button
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .align(Alignment.BottomCenter),
                color = MaterialTheme.colorScheme.surface,
                shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    val vStatus = docMeta?.let { DocVerificationStatus.fromCode(it.verificationStatus) }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = when (vStatus) {
                                    DocVerificationStatus.VERIFIED -> "Verified by ${docMeta?.reviewedBy?.ifBlank { "Manager" }}"
                                    DocVerificationStatus.REJECTED -> "Rejected: ${docMeta?.rejectionReason?.ifBlank { "Blurry or unreadable" }}"
                                    DocVerificationStatus.PENDING -> "Pending manager review · Pinch to zoom"
                                    null -> "Optional document slot"
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = if (vStatus == DocVerificationStatus.REJECTED) semantic.dangerFg else MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        if (canReupload) {
                            Spacer(modifier = Modifier.width(12.dp))
                            Button(
                                onClick = onReuploadClick,
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = MaterialTheme.colorScheme.secondary
                                ),
                                modifier = Modifier
                                    .height(48.dp)
                                    .testTag("kyc_viewer_reupload_button")
                            ) {
                                Icon(
                                    imageVector = if (docType.cameraOnly) Icons.Outlined.PhotoCamera else Icons.Outlined.UploadFile,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(modifier = Modifier.width(6.dp))
                                Text(
                                    text = if (docMeta == null) "Upload" else "Re-upload",
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
