package com.example.util

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.core.content.FileProvider
import com.example.data.model.DocType
import com.example.data.repository.PendingDocumentDraft
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import kotlin.math.max

object MediaFileHelper {
    const val MAX_FILE_BYTES: Long = 5L * 1024L * 1024L // 5 MB
    const val MAX_PREVIEW_BASE64_CHARS: Int = 180_000

    fun createProfilePhotoTarget(context: Context): Pair<File, Uri> {
        val dir = File(context.filesDir, "profile_photos").apply { mkdirs() }
        val file = File(dir, "avatar_raw_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )
        return file to uri
    }

    fun processProfilePhoto(context: Context, uri: Uri): Result<Pair<String, String>> {
        return try {
            val rawBytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                ?: return Result.failure(IllegalStateException("Unable to read selected image"))
            val decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size)
                ?: return Result.failure(IllegalArgumentException("Unsupported image format"))

            val maxDim = max(decoded.width, decoded.height)
            val scaled = if (maxDim > 320) {
                val ratio = 320f / maxDim.toFloat()
                Bitmap.createScaledBitmap(
                    decoded,
                    (decoded.width * ratio).toInt().coerceAtLeast(1),
                    (decoded.height * ratio).toInt().coerceAtLeast(1),
                    true
                )
            } else {
                decoded
            }

            val baos = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 80, baos)
            val jpegBytes = baos.toByteArray()
            if (scaled !== decoded) scaled.recycle()
            decoded.recycle()

            val dir = File(context.filesDir, "profile_photos").apply { mkdirs() }
            val outFile = File(dir, "profile_avatar_${System.currentTimeMillis()}.jpg")
            outFile.writeBytes(jpegBytes)

            val base64 = Base64.encodeToString(jpegBytes, Base64.NO_WRAP)
            if (base64.length > 195_000) {
                return Result.failure(IllegalArgumentException("Profile photo is too large even after compression"))
            }
            Result.success(outFile.absolutePath to base64)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    fun createCameraPhotoTarget(context: Context, docType: DocType): Pair<File, Uri> {
        val dir = File(context.filesDir, "live_photos").apply { mkdirs() }
        val file = File(dir, "${docType.code}_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )
        return file to uri
    }

    fun finalizeCameraPhoto(file: File, docType: DocType): Result<PendingDocumentDraft> {
        if (!file.exists() || file.length() <= 0L) {
            return Result.failure(IllegalStateException("Captured photo file is empty"))
        }
        if (file.length() > MAX_FILE_BYTES) {
            return Result.failure(IllegalArgumentException("Photo exceeds the 5 MB maximum limit"))
        }
        val sha256 = computeSha256(file)
        val previewBase64 = createCompressedImagePreviewBase64(file)
        return Result.success(
            PendingDocumentDraft(
                docType = docType,
                fileName = file.name,
                mimeType = "image/jpeg",
                sizeBytes = file.length(),
                localPath = file.absolutePath,
                checksumSha256 = sha256,
                captureSource = "CAMERA_ONLY",
                previewBase64 = previewBase64
            )
        )
    }

    fun copyPickedKycDocument(
        context: Context,
        uri: Uri,
        docType: DocType
    ): Result<PendingDocumentDraft> {
        return try {
            val resolver = context.contentResolver
            var displayName = "${docType.code}_${System.currentTimeMillis()}"
            var reportedSize = -1L

            resolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) {
                        displayName = cursor.getString(nameIdx) ?: displayName
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        reportedSize = cursor.getLong(sizeIdx)
                    }
                }
            }

            if (reportedSize > MAX_FILE_BYTES) {
                return Result.failure(IllegalArgumentException("File exceeds 5 MB limit (${reportedSize / (1024 * 1024)} MB)"))
            }

            val mimeType = resolver.getType(uri) ?: if (displayName.endsWith(".pdf", ignoreCase = true)) {
                "application/pdf"
            } else {
                "image/jpeg"
            }

            val kycDir = File(context.filesDir, "kyc_docs").apply { mkdirs() }
            val safeFileName = displayName.replace(Regex("[^a-zA-Z0-9._\\-]"), "_")
            val destFile = File(kycDir, "${docType.code}_${System.currentTimeMillis()}_$safeFileName")

            resolver.openInputStream(uri)?.use { input ->
                destFile.outputStream().use { output ->
                    val buffer = ByteArray(8192)
                    var total = 0L
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        total += read
                        if (total > MAX_FILE_BYTES) {
                            destFile.delete()
                            return Result.failure(IllegalArgumentException("Selected file exceeds 5 MB limit"))
                        }
                        output.write(buffer, 0, read)
                    }
                }
            } ?: return Result.failure(IllegalStateException("Unable to read selected file"))

            if (destFile.length() <= 0L) {
                destFile.delete()
                return Result.failure(IllegalStateException("Selected file is empty"))
            }

            val sha256 = computeSha256(destFile)
            val previewBase64 = if (mimeType.startsWith("image/", ignoreCase = true)) {
                createCompressedImagePreviewBase64(destFile)
            } else {
                ""
            }
            Result.success(
                PendingDocumentDraft(
                    docType = docType,
                    fileName = displayName,
                    mimeType = mimeType,
                    sizeBytes = destFile.length(),
                    localPath = destFile.absolutePath,
                    checksumSha256 = sha256,
                    captureSource = "DOCUMENT_PICKER",
                    previewBase64 = previewBase64
                )
            )
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun createCompressedImagePreviewBase64(file: File): String {
        return runCatching {
            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, opts)
            val maxSide = max(opts.outWidth, opts.outHeight).coerceAtLeast(1)
            var sample = 1
            while (maxSide / sample > 960) {
                sample *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
            val decoded = BitmapFactory.decodeFile(file.absolutePath, decodeOpts) ?: return ""
            val maxDim = max(decoded.width, decoded.height)
            val scaled = if (maxDim > 720) {
                val ratio = 720f / maxDim.toFloat()
                Bitmap.createScaledBitmap(
                    decoded,
                    (decoded.width * ratio).toInt().coerceAtLeast(1),
                    (decoded.height * ratio).toInt().coerceAtLeast(1),
                    true
                )
            } else {
                decoded
            }
            var quality = 72
            var encoded = ""
            while (quality >= 40) {
                val baos = ByteArrayOutputStream()
                scaled.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                if (b64.length <= MAX_PREVIEW_BASE64_CHARS) {
                    encoded = b64
                    break
                }
                quality -= 12
            }
            if (scaled !== decoded) scaled.recycle()
            decoded.recycle()
            encoded
        }.getOrDefault("")
    }

    private fun computeSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { fis ->
            val buffer = ByteArray(8192)
            while (true) {
                val read = fis.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
