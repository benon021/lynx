package com.music.bitchord.data.recognition

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import com.music.bitchord.data.YtMusicRepository
import com.music.bitchord.data.model.SearchFilter
import com.music.bitchord.data.model.SearchResult
import com.music.bitchord.data.model.Song
import com.music.bitchord.data.sources.TrackMatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

data class RecognizedTrackInfo(
    val title: String,
    val artist: String,
    val album: String?,
    val releaseDate: String?,
    val artworkUrl: String?,
    val durationSec: Int?,
    val songLink: String?,
)

data class RecognitionHistoryRecord(
    val id: String,
    val recognized: RecognizedTrackInfo,
    val matchedSong: Song?,
    val recognizedAt: Long,
)

class AuddRecognitionException(message: String) : Exception(message)

/**
 * Microphone capture, AudD free-tier recognition, YouTube Music catalog verification,
 * and local history persistence for Identify Music.
 */
object SongRecognizer {
    private const val PREFS_NAME = "lynx_recognition"
    private const val KEY_API_TOKEN = "audd_token"
    private const val KEY_HISTORY = "history_json"
    private const val MAX_HISTORY = 50
    private const val SAMPLE_RATE = 16_000
    private const val BAR_COUNT = 24
    private const val LISTEN_DURATION_MS = 7_500L
    private const val CONNECT_TIMEOUT_MS = 12_000
    private const val READ_TIMEOUT_MS = 18_000

    fun getApiToken(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_API_TOKEN, "")?.trim().orEmpty()
    }

    fun setApiToken(context: Context, token: String) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_API_TOKEN, token.trim()).apply()
    }

    fun loadHistory(context: Context): List<RecognitionHistoryRecord> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_HISTORY, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val rec = obj.optJSONObject("recognized") ?: continue
                    val recognized = RecognizedTrackInfo(
                        title = rec.optString("title"),
                        artist = rec.optString("artist", "Unknown Artist"),
                        album = rec.optString("album").takeIf { it.isNotBlank() },
                        releaseDate = rec.optString("releaseDate").takeIf { it.isNotBlank() },
                        artworkUrl = rec.optString("artworkUrl").takeIf { it.isNotBlank() },
                        durationSec = if (rec.has("durationSec") && !rec.isNull("durationSec")) rec.optInt("durationSec") else null,
                        songLink = rec.optString("songLink").takeIf { it.isNotBlank() },
                    )
                    val matchedObj = obj.optJSONObject("matchedSong")
                    val matchedSong = matchedObj?.let { m ->
                        val vid = m.optString("videoId")
                        if (vid.isNotBlank()) {
                            Song(
                                videoId = vid,
                                title = m.optString("title", recognized.title),
                                artist = m.optString("artist", recognized.artist),
                                thumbnailUrl = m.optString("thumbnailUrl").takeIf { it.isNotBlank() },
                                durationText = m.optString("durationText").takeIf { it.isNotBlank() },
                                artistId = m.optString("artistId").takeIf { it.isNotBlank() },
                            )
                        } else null
                    }
                    add(
                        RecognitionHistoryRecord(
                            id = obj.optString("id"),
                            recognized = recognized,
                            matchedSong = matchedSong,
                            recognizedAt = obj.optLong("recognizedAt", System.currentTimeMillis()),
                        ),
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun saveHistory(context: Context, list: List<RecognitionHistoryRecord>) {
        val arr = JSONArray()
        for (entry in list.take(MAX_HISTORY)) {
            val recObj = JSONObject().apply {
                put("title", entry.recognized.title)
                put("artist", entry.recognized.artist)
                put("album", entry.recognized.album ?: "")
                put("releaseDate", entry.recognized.releaseDate ?: "")
                put("artworkUrl", entry.recognized.artworkUrl ?: "")
                put("durationSec", entry.recognized.durationSec ?: JSONObject.NULL)
                put("songLink", entry.recognized.songLink ?: "")
            }
            val matchedObj = entry.matchedSong?.let { s ->
                JSONObject().apply {
                    put("videoId", s.videoId)
                    put("title", s.title)
                    put("artist", s.artist)
                    put("thumbnailUrl", s.thumbnailUrl ?: "")
                    put("durationText", s.durationText ?: "")
                    put("artistId", s.artistId ?: "")
                }
            }
            arr.put(
                JSONObject().apply {
                    put("id", entry.id)
                    put("recognized", recObj)
                    put("matchedSong", matchedObj ?: JSONObject.NULL)
                    put("recognizedAt", entry.recognizedAt)
                },
            )
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_HISTORY, arr.toString())
            .apply()
    }

    fun addToHistory(
        context: Context,
        recognized: RecognizedTrackInfo,
        matchedSong: Song?,
    ): List<RecognitionHistoryRecord> {
        val current = loadHistory(context).filterNot {
            it.recognized.title.equals(recognized.title, ignoreCase = true) &&
                it.recognized.artist.equals(recognized.artist, ignoreCase = true)
        }
        val entry = RecognitionHistoryRecord(
            id = "${System.currentTimeMillis()}-${(1000..9999).random()}",
            recognized = recognized,
            matchedSong = matchedSong,
            recognizedAt = System.currentTimeMillis(),
        )
        val updated = (listOf(entry) + current).take(MAX_HISTORY)
        saveHistory(context, updated)
        return updated
    }

    fun removeFromHistory(context: Context, id: String): List<RecognitionHistoryRecord> {
        val updated = loadHistory(context).filterNot { it.id == id }
        saveHistory(context, updated)
        return updated
    }

    fun clearHistory(context: Context): List<RecognitionHistoryRecord> {
        saveHistory(context, emptyList())
        return emptyList()
    }

    @SuppressLint("MissingPermission")
    suspend fun captureWavClip(
        durationMs: Long = LISTEN_DURATION_MS,
        onProgress: suspend (bars: FloatArray, elapsedMs: Long) -> Unit,
    ): ByteArray = withContext(Dispatchers.IO) {
        val minBuffer = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        if (minBuffer <= 0) {
            throw AuddRecognitionException("Microphone hardware is not available on this device.")
        }
        val bufferBytes = maxOf(minBuffer * 2, 4096)
        val recorder = AudioRecord(
            MediaRecorder.AudioSource.MIC,
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            bufferBytes,
        )
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            throw AuddRecognitionException("Unable to initialize microphone audio capture.")
        }

        val pcmStream = ByteArrayOutputStream()
        val readBuf = ShortArray(1024)
        val startedAt = System.currentTimeMillis()
        var lastUiTick = 0L

        try {
            recorder.startRecording()
            while (currentCoroutineContext().isActive) {
                val elapsed = System.currentTimeMillis() - startedAt
                if (elapsed >= durationMs) break

                val read = recorder.read(readBuf, 0, readBuf.size)
                if (read > 0) {
                    val bb = ByteBuffer.allocate(read * 2).order(ByteOrder.LITTLE_ENDIAN)
                    var sumSq = 0.0
                    for (i in 0 until read) {
                        val sample = readBuf[i]
                        bb.putShort(sample)
                        val norm = sample / 32768.0
                        sumSq += norm * norm
                    }
                    pcmStream.write(bb.array())

                    val now = System.currentTimeMillis()
                    if (now - lastUiTick >= 65L) {
                        lastUiTick = now
                        val rms = min(1f, sqrt(sumSq / read).toFloat().pow(0.65f) * 3.2f)
                        val bars = FloatArray(BAR_COUNT) { idx ->
                            val center = (BAR_COUNT - 1) / 2f
                            val dist = kotlin.math.abs(idx - center) / center
                            val wave = 0.65f + 0.35f * kotlin.math.sin((now / 140.0 + idx * 0.6)).toFloat()
                            (rms * (1f - dist * 0.45f) * wave).coerceIn(0.08f, 1f)
                        }
                        onProgress(bars, elapsed)
                    }
                }
            }
        } finally {
            runCatching {
                if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    recorder.stop()
                }
            }
            recorder.release()
        }

        val pcmBytes = pcmStream.toByteArray()
        if (pcmBytes.isEmpty()) {
            throw AuddRecognitionException("No audio was captured from the microphone.")
        }
        encodeWav(pcmBytes, SAMPLE_RATE)
    }

    private fun encodeWav(pcmData: ByteArray, sampleRate: Int): ByteArray {
        val out = ByteArrayOutputStream(44 + pcmData.size)
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray(Charsets.US_ASCII))
        header.putInt(36 + pcmData.size)
        header.put("WAVE".toByteArray(Charsets.US_ASCII))
        header.put("fmt ".toByteArray(Charsets.US_ASCII))
        header.putInt(16) // PCM chunk size
        header.putShort(1) // PCM format
        header.putShort(1) // Mono
        header.putInt(sampleRate)
        header.putInt(sampleRate * 2) // byte rate
        header.putShort(2) // block align
        header.putShort(16) // bits per sample
        header.put("data".toByteArray(Charsets.US_ASCII))
        header.putInt(pcmData.size)
        out.write(header.array())
        out.write(pcmData)
        return out.toByteArray()
    }

    suspend fun identifyWithAudD(wavBytes: ByteArray, apiToken: String): RecognizedTrackInfo? =
        withContext(Dispatchers.IO) {
            val token = apiToken.trim().ifEmpty { "test" }
            val boundary = "----LynxBoundary${System.currentTimeMillis()}"
            val url = URL("https://api.audd.io/")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            }

            try {
                DataOutputStream(conn.outputStream).use { out ->
                    fun writeField(name: String, value: String) {
                        out.writeBytes("--$boundary\r\n")
                        out.writeBytes("Content-Disposition: form-data; name=\"$name\"\r\n\r\n")
                        out.write(value.toByteArray(Charsets.UTF_8))
                        out.writeBytes("\r\n")
                    }
                    writeField("api_token", token)
                    writeField("return", "apple_music,spotify")

                    out.writeBytes("--$boundary\r\n")
                    out.writeBytes("Content-Disposition: form-data; name=\"file\"; filename=\"sample.wav\"\r\n")
                    out.writeBytes("Content-Type: audio/wav\r\n\r\n")
                    out.write(wavBytes)
                    out.writeBytes("\r\n--$boundary--\r\n")
                    out.flush()
                }

                val code = conn.responseCode
                val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()
                    ?.use { it.readText() }
                    .orEmpty()

                if (code !in 200..299) {
                    throw AuddRecognitionException("Recognition server error ($code). Please try again.")
                }

                parseAuddResponse(body)
            } finally {
                conn.disconnect()
            }
        }

    private fun parseAuddResponse(jsonBody: String): RecognizedTrackInfo? {
        val root = runCatching { JSONObject(jsonBody) }.getOrNull()
            ?: throw AuddRecognitionException("Invalid response from recognition service.")

        if (root.optString("status") == "error") {
            val err = root.optJSONObject("error")
            val code = err?.optInt("error_code") ?: 0
            val msg = err?.optString("error_message")?.takeIf { it.isNotBlank() }
                ?: "Recognition service rejected the request."
            if (code == 901 || msg.contains("limit", true) || msg.contains("token", true)) {
                throw AuddRecognitionException("$msg Add your free AudD key (300 free scans) below to continue.")
            }
            throw AuddRecognitionException(msg)
        }

        val res = root.optJSONObject("result") ?: return null
        val title = res.optString("title").trim()
        if (title.isEmpty()) return null

        val artist = res.optString("artist").trim().ifEmpty { "Unknown Artist" }
        val apple = res.optJSONObject("apple_music")
        val spotify = res.optJSONObject("spotify")

        val appleArt = apple?.optJSONObject("artwork")?.optString("url")
            ?.takeIf { it.isNotBlank() }
            ?.replace("{w}", "600")
            ?.replace("{h}", "600")
        val spotifyArt = spotify?.optJSONObject("album")?.optJSONArray("images")
            ?.optJSONObject(0)?.optString("url")
            ?.takeIf { it.isNotBlank() }

        val durationMs = apple?.optLong("durationInMillis", 0L)?.takeIf { it > 0 }
            ?: spotify?.optLong("duration_ms", 0L)?.takeIf { it > 0 }

        val album = res.optString("album").trim().ifEmpty {
            apple?.optString("albumName")?.trim().orEmpty().ifEmpty {
                spotify?.optJSONObject("album")?.optString("name")?.trim().orEmpty()
            }
        }.ifEmpty { null }

        return RecognizedTrackInfo(
            title = title,
            artist = artist,
            album = album,
            releaseDate = res.optString("release_date").trim().ifEmpty { null },
            artworkUrl = appleArt ?: spotifyArt,
            durationSec = durationMs?.let { (it / 1000L).toInt() },
            songLink = res.optString("song_link").trim().ifEmpty { null },
        )
    }

    suspend fun matchInCatalog(recognized: RecognizedTrackInfo): Song? {
        val target = TrackMatcher.Target(
            title = recognized.title,
            artist = recognized.artist,
            durationSec = recognized.durationSec,
            album = recognized.album,
        )
        val queries = listOf(
            "${recognized.title} ${recognized.artist}".trim(),
            recognized.title,
        ).distinct().filter { it.isNotBlank() }

        for (query in queries) {
            val page = YtMusicRepository.searchPage(query, SearchFilter.SONGS).getOrNull() ?: continue
            val songs = page.rows.mapNotNull { row ->
                when (row) {
                    is SearchResult.Track -> row.song
                    is SearchResult.TopTrack -> row.song
                    else -> null
                }
            }
            if (songs.isEmpty()) continue
            val best = TrackMatcher.ranked(songs, target).firstOrNull()
            if (best != null) {
                return best.copy(thumbnailUrl = best.thumbnailUrl ?: recognized.artworkUrl)
            }
        }
        return null
    }
}
