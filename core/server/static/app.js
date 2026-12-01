/* ========================================================
   J.A.R.V.I.S. TACTICAL HUD JAVASCRIPT CONTROLLER
   WebSockets, Canvas Waveform Visualizer & Telemetry Bridge
   ======================================================== */

// DOM Elements
const timeDisplay = document.getElementById('timeDisplay');
const batteryDisplay = document.getElementById('batteryDisplay');
const weatherDisplay = document.getElementById('weatherDisplay');
const connStatus = document.getElementById('connStatus');
const volumeSlider = document.getElementById('volumeSlider');
const volumeVal = document.getElementById('volumeVal');
const bootMusicToggle = document.getElementById('bootMusicToggle');
const trackName = document.getElementById('trackName');
const trackArtist = document.getElementById('trackArtist');
const playPauseBtn = document.getElementById('playPauseBtn');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const arcReactor = document.getElementById('arcReactor');
const promptText = document.getElementById('promptText');
const transcriptFeed = document.getElementById('transcriptFeed');
const commandForm = document.getElementById('commandForm');
const commandInput = document.getElementById('commandInput');
const canvas = document.getElementById('waveformCanvas');
const ctx = canvas.getContext('2d');

let ws = null;
let isSpeaking = false;
let isListening = false;
let listeningTimer = null;
let audioActivityLevel = 0.2; // 0.2 idle, 1.0 active

function resetPromptText() {
  isListening = false;
  if (listeningTimer) {
    clearTimeout(listeningTimer);
    listeningTimer = null;
  }
  if (arcReactor) {
    arcReactor.classList.remove('listening');
    arcReactor.classList.remove('speaking');
  }
  if (!isSpeaking) {
    promptText.innerText = 'CLICK ARC REACTOR OR PRESS [SPACEBAR] TO TALK';
    promptText.style.color = '#7dd3fc';
  }
}

function startListening() {
  if (isListening || isSpeaking) return;
  isListening = true;
  if (arcReactor) {
    arcReactor.classList.add('listening');
  }
  promptText.innerText = '🎤 LISTENING TO VOICE COMMAND...';
  promptText.style.color = '#f6d365';

  if (listeningTimer) clearTimeout(listeningTimer);
  // Auto-dismiss safety timer (guarantees text disappears if silence or dropped request)
  listeningTimer = setTimeout(() => {
    promptText.innerText = '▲ TIMEOUT // NO SPEECH DETECTED';
    promptText.style.color = '#f59e0b';
    setTimeout(resetPromptText, 1500);
  }, 7500);

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'voice_input' }));
  }
}

// 1. Clock Updates
function updateClock() {
  const now = new Date();
  timeDisplay.innerText = now.toLocaleTimeString('en-US', { hour12: false });
}
setInterval(updateClock, 1000);
updateClock();

// 2. WebSocket Telemetry Bridge
function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;

  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    connStatus.innerText = 'ONLINE // TELEMETRY LINKED';
    connStatus.style.color = '#38ef7d';
  };

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);

    if (data.type === 'telemetry') {
      updateTelemetryUI(data.data);
    } else if (data.type === 'voice_status') {
      if (listeningTimer) {
        clearTimeout(listeningTimer);
        listeningTimer = null;
      }
      if (data.status === 'idle') {
        promptText.innerText = `▲ ${data.message || 'NO SPEECH DETECTED'}`;
        promptText.style.color = '#f59e0b';
        setTimeout(resetPromptText, 1500);
      } else if (data.status === 'busy') {
        promptText.innerText = '▲ ENGINE BUSY...';
        promptText.style.color = '#f59e0b';
        setTimeout(resetPromptText, 1000);
      }
    } else if (data.type === 'conversation') {
      if (listeningTimer) {
        clearTimeout(listeningTimer);
        listeningTimer = null;
      }
      isListening = false;
      // If user text was already optimistically appended, avoid duplicate bubble
      const lastEntry = transcriptFeed.lastElementChild;
      const isAlreadyAppended = lastEntry && lastEntry.classList.contains('user-entry') && lastEntry.querySelector('p')?.innerText === data.user;
      appendTranscript(isAlreadyAppended ? null : data.user, data.jarvis);
      triggerSpeechAnimation(data.jarvis);
    } else if (data.type === 'stark_protocol' || data.type === 'media_status') {
      appendTranscript('System Protocol', `Startup Theme: ${data.song || 'Highway to Hell'} Active.`);
      triggerSpeechAnimation('', 4500);
    } else if (data.type === 'settings') {
      if (bootMusicToggle && data.data && data.data.play_boot_music !== undefined) {
        bootMusicToggle.checked = Boolean(data.data.play_boot_music);
      }
    }
  };

  ws.onclose = () => {
    connStatus.innerText = 'STANDBY // RECONNECTING...';
    connStatus.style.color = '#f59e0b';
    setTimeout(connectWebSocket, 2000);
  };
}

// 3. UI Updates
function updateTelemetryUI(data) {
  if (!data) return;

  // Battery
  if (data.battery && data.battery.percentage !== null) {
    const icon = data.battery.is_charging ? '⚡ ' : '🔋 ';
    batteryDisplay.innerText = `${icon}${data.battery.percentage}%`;
  }

  // Volume
  if (data.volume !== null && data.volume !== undefined) {
    volumeSlider.value = data.volume;
    volumeVal.innerText = `${data.volume}%`;
  }

  // Weather
  if (data.weather && data.weather.temp_c !== undefined && data.weather.temp_c !== null) {
    let cond = (data.weather.condition || '').trim();
    cond = cond.replace(/\s+in area/i, '');
    weatherDisplay.innerText = cond ? `${data.weather.temp_c}°C · ${cond}` : `${data.weather.temp_c}°C`;
    weatherDisplay.title = `${data.weather.location || 'Local'}: ${data.weather.temp_c}°C, ${data.weather.condition || ''}`;
  }

  // Media Track
  if (data.spotify && data.spotify.track && data.spotify.track.name) {
    trackName.innerText = data.spotify.track.name;
    trackArtist.innerText = data.spotify.track.artist;
    const isPlaying = data.spotify.track.state === 'playing';
    const isReady = data.spotify.track.state === 'ready';
    const dotColor = isPlaying ? '#22c55e' : (isReady ? '#00f2fe' : '#f59e0b');
    const musicDot = document.getElementById('musicDot');
    if (musicDot) {
      musicDot.style.background = dotColor;
      musicDot.style.boxShadow = `0 0 10px ${dotColor}`;
    }
  }

  // Startup theme toggle sync
  if (data.play_boot_music !== undefined && bootMusicToggle) {
    bootMusicToggle.checked = Boolean(data.play_boot_music);
  }
}

// 4. Periodic Telemetry Fallback (Only polls when WebSocket is disconnected and tab is visible)
setInterval(() => {
  if (document.hidden) return;
  if (ws && ws.readyState === WebSocket.OPEN) return;
  fetch('/api/telemetry')
    .then(res => res.json())
    .then(data => updateTelemetryUI(data))
    .catch(() => {});
}, 3000);

function appendTranscript(userText, jarvisText) {
  const now = new Date().toLocaleTimeString();

  if (userText) {
    const userDiv = document.createElement('div');
    userDiv.className = 'feed-entry user-entry';
    userDiv.innerHTML = `<span class="entry-time">[USER // ${now}]</span><p>${userText}</p>`;
    transcriptFeed.appendChild(userDiv);
  }

  if (jarvisText) {
    const jarvisDiv = document.createElement('div');
    jarvisDiv.className = 'feed-entry jarvis-entry';
    jarvisDiv.innerHTML = `<span class="entry-time">[JARVIS // ${now}]</span><p>${jarvisText}</p>`;
    transcriptFeed.appendChild(jarvisDiv);
  }

  // Prune old DOM entries (keep max 50) to prevent browser memory growth
  while (transcriptFeed.children.length > 50) {
    transcriptFeed.removeChild(transcriptFeed.firstChild);
  }

  transcriptFeed.scrollTop = transcriptFeed.scrollHeight;
}

function triggerSpeechAnimation(text = '', defaultMs = 3500) {
  isSpeaking = true;
  audioActivityLevel = 1.0;
  if (arcReactor) {
    arcReactor.classList.remove('listening');
    arcReactor.classList.add('speaking');
  }
  promptText.innerText = '⚡ J.A.R.V.I.S. VOCAL ENGINE TRANSMITTING...';
  promptText.style.color = '#00f2fe';

  // Dynamically scale animation time based on speech length (words * 280ms + 1200ms padding)
  let durationMs = defaultMs;
  if (text) {
    const wordCount = text.trim().split(/\s+/).length;
    durationMs = Math.max(2000, Math.min(10000, wordCount * 280 + 1200));
  }

  setTimeout(() => {
    isSpeaking = false;
    audioActivityLevel = 0.2;
    resetPromptText();
  }, durationMs);
}

// 4. Command Input Form
commandForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = commandInput.value.trim();
  if (!text) return;

  commandInput.value = '';
  // Optimistically display the user's message immediately
  appendTranscript(text, null);

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'command', text: text }));
  } else {
    fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: text })
    });
  }
});

// Quick Command Chips
document.querySelectorAll('.quick-chip').forEach(btn => {
  btn.addEventListener('click', () => {
    const cmd = btn.getAttribute('data-cmd');
    if (!cmd) return;
    appendTranscript(cmd, null);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ action: 'command', text: cmd }));
    }
  });
});

// 5. Startup Theme Toggle
if (bootMusicToggle) {
  bootMusicToggle.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ play_boot_music: enabled })
    }).catch(() => {});
  });
}

// 6. Media Controls
playPauseBtn.addEventListener('click', () => {
  fetch('/api/spotify/toggle', { method: 'POST' })
    .then(() => fetch('/api/telemetry'))
    .then(res => res.json())
    .then(data => updateTelemetryUI(data))
    .catch(() => {});
});
prevBtn.addEventListener('click', () => {
  fetch('/api/spotify/previous', { method: 'POST' })
    .then(() => fetch('/api/telemetry'))
    .then(res => res.json())
    .then(data => updateTelemetryUI(data))
    .catch(() => {});
});
nextBtn.addEventListener('click', () => {
  fetch('/api/spotify/next', { method: 'POST' })
    .then(() => fetch('/api/telemetry'))
    .then(res => res.json())
    .then(data => updateTelemetryUI(data))
    .catch(() => {});
});

volumeSlider.addEventListener('input', (e) => {
  const val = e.target.value;
  volumeVal.innerText = `${val}%`;
  fetch(`/api/volume/${val}`, { method: 'POST' });
});

// 7. Arc Reactor Click to Talk
arcReactor.addEventListener('click', () => {
  startListening();
});

// Spacebar push to talk
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && document.activeElement !== commandInput) {
    e.preventDefault();
    if (e.repeat) return; // Prevent spamming duplicate audio triggers when holding spacebar
    startListening();
  }
});

// 8. Animated Waveform Canvas (FPS-throttled & visibility-aware to keep CPU/GPU cool)
let wavePhase = 0;
let lastFrameTime = 0;
let waveformRafId = null;

function drawWaveform(timestamp = 0) {
  if (document.hidden) {
    waveformRafId = null;
    return;
  }

  waveformRafId = requestAnimationFrame(drawWaveform);

  // 30fps when active, 15fps when idle (instead of 60-120fps)
  const frameInterval = (isSpeaking || isListening) ? 33 : 66;
  if (timestamp - lastFrameTime < frameInterval) return;
  lastFrameTime = timestamp;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const width = canvas.width;
  const height = canvas.height;
  const centerY = height / 2;

  // Wave 1: Cyan primary sine (step by 4px for 4x lower CPU cost)
  ctx.beginPath();
  ctx.lineWidth = isSpeaking ? 3 : 1.5;
  ctx.strokeStyle = isSpeaking ? '#00f2fe' : 'rgba(0, 242, 254, 0.4)';

  for (let x = 0; x <= width; x += 4) {
    const freq = isSpeaking ? 0.04 : 0.02;
    const amp = isSpeaking ? 28 : 8;
    const y = centerY + Math.sin(x * freq + wavePhase) * amp * Math.sin(x / width * Math.PI);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Wave 2: Outer Secondary Wave
  ctx.beginPath();
  ctx.lineWidth = 1;
  ctx.strokeStyle = isSpeaking ? 'rgba(246, 211, 101, 0.7)' : 'rgba(0, 242, 254, 0.2)';

  for (let x = 0; x <= width; x += 4) {
    const freq = isSpeaking ? 0.06 : 0.03;
    const amp = isSpeaking ? 16 : 4;
    const y = centerY + Math.cos(x * freq - wavePhase * 1.5) * amp * Math.sin(x / width * Math.PI);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  wavePhase += isSpeaking ? 0.22 : 0.08;
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && waveformRafId === null) {
    lastFrameTime = 0;
    waveformRafId = requestAnimationFrame(drawWaveform);
  }
});

waveformRafId = requestAnimationFrame(drawWaveform);
connectWebSocket();
