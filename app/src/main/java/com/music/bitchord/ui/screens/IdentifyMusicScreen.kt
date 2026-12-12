package com.music.bitchord.ui.screens

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Key
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import coil3.compose.AsyncImage
import com.music.bitchord.data.model.Song
import com.music.bitchord.data.recognition.RecognitionHistoryRecord
import com.music.bitchord.data.recognition.RecognizedTrackInfo
import com.music.bitchord.data.recognition.SongRecognizer
import com.music.bitchord.sharedui.resources.Res
import com.music.bitchord.sharedui.resources.ic_logo
import com.music.bitchord.ui.components.PAGE_GUTTER
import com.music.bitchord.ui.theme.AccentRed
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.jetbrains.compose.resources.painterResource
import kotlin.math.ceil

private enum class IdentifyPhase {
    IDLE,
    LISTENING,
    IDENTIFYING,
    MATCHED,
    NOT_FOUND,
    ERROR,
}

private const val LISTEN_DURATION_MS = 7_500L

@Composable
fun IdentifyMusicScreen(
    contentPadding: PaddingValues,
    onPausePlayback: () -> Unit,
    onPlaySong: (Song) -> Unit,
    onOpenSongMenu: (Song) -> Unit,
    onSearchInLynx: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var phase by remember { mutableStateOf(IdentifyPhase.IDLE) }
    var elapsedMs by remember { mutableLongStateOf(0L) }
    var bars by remember { mutableStateOf(FloatArray(24) { 0f }) }
    var recognized by remember { mutableStateOf<RecognizedTrackInfo?>(null) }
    var matchedSong by remember { mutableStateOf<Song?>(null) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var history by remember { mutableStateOf(SongRecognizer.loadHistory(context)) }
    var showKeyDialog by remember { mutableStateOf(false) }
    var apiToken by remember { mutableStateOf(SongRecognizer.getApiToken(context)) }
    var keyDraft by remember { mutableStateOf(apiToken) }
    var activeJob by remember { mutableStateOf<Job?>(null) }

    DisposableEffect(Unit) {
        onDispose {
            activeJob?.cancel()
        }
    }

    fun cancelRecognition() {
        activeJob?.cancel()
        activeJob = null
        phase = IdentifyPhase.IDLE
        elapsedMs = 0L
        bars = FloatArray(24) { 0f }
    }

    fun beginRecognition() {
        activeJob?.cancel()
        onPausePlayback()
        recognized = null
        matchedSong = null
        errorMessage = null
        elapsedMs = 0L
        bars = FloatArray(24) { 0.1f }
        phase = IdentifyPhase.LISTENING

        activeJob = scope.launch {
            try {
                val wav = SongRecognizer.captureWavClip(LISTEN_DURATION_MS) { levels, elapsed ->
                    bars = levels
                    elapsedMs = elapsed
                }
                phase = IdentifyPhase.IDENTIFYING
                bars = FloatArray(24) { 0f }

                val songInfo = SongRecognizer.identifyWithAudD(wav, apiToken)
                if (songInfo == null) {
                    phase = IdentifyPhase.NOT_FOUND
                    return@launch
                }

                recognized = songInfo
                phase = IdentifyPhase.MATCHED

                val catalogSong = SongRecognizer.matchInCatalog(songInfo)
                matchedSong = catalogSong
                history = SongRecognizer.addToHistory(context, songInfo, catalogSong)
            } catch (_: CancellationException) {
                phase = IdentifyPhase.IDLE
            } catch (t: Throwable) {
                errorMessage = t.message ?: "Recognition failed. Check your connection and try again."
                phase = IdentifyPhase.ERROR
            } finally {
                activeJob = null
            }
        }
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            beginRecognition()
        } else {
            errorMessage = "Microphone permission is needed to listen to nearby music."
            phase = IdentifyPhase.ERROR
        }
    }

    fun onOrbTap() {
        if (phase == IdentifyPhase.LISTENING || phase == IdentifyPhase.IDENTIFYING) {
            cancelRecognition()
            return
        }
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            beginRecognition()
        } else {
            micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    val isListening = phase == IdentifyPhase.LISTENING
    val isIdentifying = phase == IdentifyPhase.IDENTIFYING
    val remainingSec = ceil(((LISTEN_DURATION_MS - elapsedMs).coerceAtLeast(0L)) / 1000.0).toInt().coerceAtLeast(1)

    val pulseTransition = rememberInfiniteTransition(label = "listenPulse")
    val pulseScale by pulseTransition.animateFloat(
        initialValue = 1f,
        targetValue = 1.28f,
        animationSpec = infiniteRepeatable(
            animation = tween(1200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "pulseScale",
    )
    val pulseAlpha by pulseTransition.animateFloat(
        initialValue = 0.35f,
        targetValue = 0f,
        animationSpec = infiniteRepeatable(
            animation = tween(1200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "pulseAlpha",
    )
    val progressRatio by animateFloatAsState(
        targetValue = (elapsedMs.toFloat() / LISTEN_DURATION_MS).coerceIn(0f, 1f),
        animationSpec = tween(90),
        label = "listenProgress",
    )

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = PAGE_GUTTER,
            end = PAGE_GUTTER,
            top = contentPadding.calculateTopPadding() + 12.dp,
            bottom = contentPadding.calculateBottomPadding() + 28.dp,
        ),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        item {
            if (phase == IdentifyPhase.MATCHED && recognized != null) {
                val info = recognized!!
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(20.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    AsyncImage(
                        model = matchedSong?.thumbnailUrl ?: info.artworkUrl,
                        contentDescription = info.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(180.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.surface),
                    )
                    Spacer(Modifier.height(14.dp))
                    Text(
                        text = info.title,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                    )
                    Text(
                        text = info.artist,
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    info.album?.let { albumName ->
                        Text(
                            text = buildString {
                                append(albumName)
                                info.releaseDate?.take(4)?.takeIf { it.isNotBlank() }?.let { append(" · $it") }
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Spacer(Modifier.height(16.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val song = matchedSong
                        if (song != null) {
                            Button(
                                onClick = { onPlaySong(song) },
                                shape = CircleShape,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = AccentRed,
                                    contentColor = Color.White,
                                ),
                            ) {
                                Icon(Icons.Rounded.PlayArrow, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text("Play in Lynx", fontWeight = FontWeight.SemiBold)
                            }
                            IconButton(
                                onClick = { onOpenSongMenu(song) },
                                modifier = Modifier
                                    .size(42.dp)
                                    .clip(CircleShape)
                                    .background(MaterialTheme.colorScheme.surface),
                            ) {
                                Icon(
                                    Icons.Rounded.MoreHoriz,
                                    contentDescription = "Favorite & Add to Playlist",
                                    tint = MaterialTheme.colorScheme.onSurface,
                                )
                            }
                        } else {
                            Button(
                                onClick = { onSearchInLynx("${info.title} ${info.artist}".trim()) },
                                shape = CircleShape,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = AccentRed,
                                    contentColor = Color.White,
                                ),
                            ) {
                                Icon(Icons.Rounded.Search, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text("Search in Lynx", fontWeight = FontWeight.SemiBold)
                            }
                        }
                        IconButton(
                            onClick = { onOrbTap() },
                            modifier = Modifier
                                .size(42.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.surface),
                        ) {
                            Icon(
                                Icons.Rounded.Refresh,
                                contentDescription = "Identify another song",
                                tint = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                    if (matchedSong == null) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "Not directly matched in YouTube Music. Tap Search in Lynx.",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            } else {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        modifier = Modifier.size(180.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (isListening) {
                            Box(
                                modifier = Modifier
                                    .size(144.dp)
                                    .scale(pulseScale)
                                    .clip(CircleShape)
                                    .background(AccentRed.copy(alpha = pulseAlpha)),
                            )
                            CircularProgressIndicator(
                                progress = { progressRatio },
                                modifier = Modifier.size(164.dp),
                                color = AccentRed,
                                trackColor = MaterialTheme.colorScheme.surfaceVariant,
                                strokeWidth = 3.dp,
                            )
                        } else if (isIdentifying) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(164.dp),
                                color = AccentRed,
                                strokeWidth = 3.dp,
                            )
                        }

                        Box(
                            modifier = Modifier
                                .size(134.dp)
                                .clip(CircleShape)
                                .background(
                                    Brush.verticalGradient(
                                        listOf(Color(0xFFFF3850), AccentRed, Color(0xFFC20F24)),
                                    ),
                                )
                                .clickable { onOrbTap() },
                            contentAlignment = Alignment.Center,
                        ) {
                            Image(
                                painter = painterResource(Res.drawable.ic_logo),
                                contentDescription = if (isListening || isIdentifying) "Cancel" else "Tap to identify",
                                colorFilter = ColorFilter.tint(Color.White),
                                modifier = Modifier.size(54.dp),
                            )
                        }
                    }

                    Spacer(Modifier.height(18.dp))

                    if (isListening) {
                        Row(
                            modifier = Modifier.height(34.dp),
                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            bars.forEach { level ->
                                val barHeight = (4f + level * 28f).dp
                                Box(
                                    modifier = Modifier
                                        .width(3.dp)
                                        .height(barHeight)
                                        .clip(CircleShape)
                                        .background(AccentRed),
                                )
                            }
                        }
                        Spacer(Modifier.height(10.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(Icons.Rounded.Mic, contentDescription = null, tint = AccentRed, modifier = Modifier.size(16.dp))
                            Text(
                                text = "Listening · ${remainingSec}s",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                            Text("·", color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                text = "Cancel",
                                style = MaterialTheme.typography.bodyMedium,
                                color = AccentRed,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.clickable { cancelRecognition() },
                            )
                        }
                    } else if (isIdentifying) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = "Identifying song…",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Text(
                                text = "Cancel",
                                style = MaterialTheme.typography.bodyMedium,
                                color = AccentRed,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.clickable { cancelRecognition() },
                            )
                        }
                    } else if (phase == IdentifyPhase.NOT_FOUND) {
                        Text(
                            text = "No match found",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            text = "Hold closer to the speaker and try again.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                        )
                        Spacer(Modifier.height(12.dp))
                        Button(
                            onClick = { onOrbTap() },
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(containerColor = AccentRed, contentColor = Color.White),
                        ) {
                            Text("Try Again")
                        }
                    } else if (phase == IdentifyPhase.ERROR && errorMessage != null) {
                        Text(
                            text = "Couldn't identify song",
                            style = MaterialTheme.typography.titleMedium,
                            color = AccentRed,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = errorMessage!!,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                        )
                        Spacer(Modifier.height(12.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { onOrbTap() },
                                shape = CircleShape,
                                colors = ButtonDefaults.buttonColors(containerColor = AccentRed, contentColor = Color.White),
                            ) {
                                Text("Try Again")
                            }
                            OutlinedButton(
                                onClick = { showKeyDialog = !showKeyDialog },
                                shape = CircleShape,
                            ) {
                                Icon(Icons.Rounded.Key, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("API Key")
                            }
                        }
                    } else {
                        Text(
                            text = "Tap to listen",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            text = "Identify music playing around you",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }

            if (showKeyDialog) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 8.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(14.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "AudD Free Tier API Key (300 free scans)",
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        IconButton(onClick = { showKeyDialog = false }, modifier = Modifier.size(28.dp)) {
                            Icon(Icons.Rounded.Close, contentDescription = "Close")
                        }
                    }
                    Text(
                        text = "Get a free token at dashboard.audd.io (saved locally on your phone; empty uses free test mode).",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = keyDraft,
                        onValueChange = { keyDraft = it },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        placeholder = { Text("Paste AudD api_token") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        TextButton(
                            onClick = {
                                val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://dashboard.audd.io/"))
                                context.startActivity(intent)
                            },
                        ) {
                            Text("Get Free Key")
                        }
                        Button(
                            onClick = {
                                apiToken = keyDraft.trim()
                                SongRecognizer.setApiToken(context, apiToken)
                                showKeyDialog = false
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = AccentRed, contentColor = Color.White),
                        ) {
                            Text("Save")
                        }
                    }
                }
            }
        }

        item {
            Spacer(Modifier.height(16.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "Recently Identified",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (history.isNotEmpty()) {
                    TextButton(onClick = { history = SongRecognizer.clearHistory(context) }) {
                        Text("Clear", color = AccentRed)
                    }
                }
            }
        }

        if (history.isEmpty()) {
            item {
                Text(
                    text = "Songs you identify will appear here.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 12.dp),
                )
            }
        } else {
            items(history, key = { it.id }) { entry ->
                IdentifyHistoryRow(
                    entry = entry,
                    onPlay = { entry.matchedSong?.let(onPlaySong) },
                    onMore = { entry.matchedSong?.let(onOpenSongMenu) },
                    onSearch = {
                        onSearchInLynx("${entry.recognized.title} ${entry.recognized.artist}".trim())
                    },
                    onRemove = { history = SongRecognizer.removeFromHistory(context, entry.id) },
                )
            }
        }
    }
}

@Composable
private fun IdentifyHistoryRow(
    entry: RecognitionHistoryRecord,
    onPlay: () -> Unit,
    onMore: () -> Unit,
    onSearch: () -> Unit,
    onRemove: () -> Unit,
) {
    val rec = entry.recognized
    val song = entry.matchedSong
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable { if (song != null) onPlay() else onSearch() }
            .padding(vertical = 8.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AsyncImage(
            model = song?.thumbnailUrl ?: rec.artworkUrl,
            contentDescription = rec.title,
            contentScale = ContentScale.Crop,
            modifier = Modifier
                .size(48.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant),
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = rec.title,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = buildString {
                    append(rec.artist)
                    rec.album?.let { append(" · $it") }
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (song != null) {
            IconButton(onClick = onPlay, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Rounded.PlayArrow, contentDescription = "Play", tint = AccentRed)
            }
            IconButton(onClick = onMore, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Rounded.MoreHoriz, contentDescription = "More", tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            IconButton(onClick = onSearch, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Rounded.Search, contentDescription = "Search in Lynx", tint = AccentRed)
            }
        }
        IconButton(onClick = onRemove, modifier = Modifier.size(36.dp)) {
            Icon(
                Icons.Rounded.DeleteOutline,
                contentDescription = "Remove",
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}
