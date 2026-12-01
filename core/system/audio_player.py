"""
J.A.R.V.I.S. Audio Player & Media Subsystem
Plays local startup sounds via sounddevice (true instant pause/resume, zero buffer loop)
or delegates to Spotify.
"""
import atexit
import hashlib
import subprocess
import threading
import wave
from pathlib import Path
from typing import Dict, Any, Optional
import numpy as np
import sounddevice as sd
from config import BASE_DIR, settings
from core.system.spotify import SpotifyController
from core.utils.logger import log_info, log_error

SOUNDS_DIR = BASE_DIR / "assets" / "sounds"
DEFAULT_INTRO_FILE = SOUNDS_DIR / "intro.mp3"

class StarkAudioPlayer:
    """Manages audio playback for startup themes and music with true pause/resume."""

    _stream: Optional[sd.OutputStream] = None
    _wave_file: Optional[wave.Wave_read] = None
    _lock = threading.Lock()
    _stop_event = threading.Event()
    _is_paused: bool = False

    @classmethod
    def is_playing(cls) -> bool:
        """Check if local audio is currently playing (not paused)."""
        with cls._lock:
            return cls._stream is not None and cls._stream.active and not cls._is_paused

    @classmethod
    def is_paused(cls) -> bool:
        """Check if local audio is currently paused."""
        with cls._lock:
            return cls._stream is not None and cls._stream.active and cls._is_paused

    @classmethod
    def pause_local_file(cls) -> bool:
        """Pause local audio playback immediately with zero buffer looping."""
        with cls._lock:
            if cls._stream is not None and cls._stream.active:
                cls._is_paused = True
                return True
            return False

    @classmethod
    def resume_local_file(cls) -> bool:
        """Resume paused local audio playback from the exact sample."""
        with cls._lock:
            if cls._stream is not None and cls._stream.active and cls._is_paused:
                cls._is_paused = False
                return True
            return False

    @classmethod
    def toggle_play_pause(cls) -> str:
        """Toggle between play and pause for local playback."""
        if cls.is_paused():
            cls.resume_local_file()
            return "playing"
        elif cls.is_playing():
            cls.pause_local_file()
            return "paused"
        return "stopped"

    @classmethod
    def _ensure_wav(cls, file_path: Path) -> Optional[Path]:
        """Return a WAV path for file_path, converting & caching once via macOS afconvert."""
        if file_path.suffix.lower() == ".wav":
            return file_path

        cache_dir = settings.voice.cache_dir
        cache_dir.mkdir(parents=True, exist_ok=True)
        stat = file_path.stat()
        key = f"{file_path.resolve()}:{stat.st_mtime_ns}:{stat.st_size}"
        wav_path = cache_dir / f"track_{hashlib.md5(key.encode()).hexdigest()}.wav"

        if wav_path.exists() and wav_path.stat().st_size > 0:
            return wav_path

        tmp_wav = wav_path.with_suffix(".tmp.wav")
        try:
            subprocess.run(
                ["afconvert", "-f", "WAVE", "-d", "LEI16", str(file_path), str(tmp_wav)],
                check=True,
                capture_output=True,
            )
            if tmp_wav.exists() and tmp_wav.stat().st_size > 0:
                tmp_wav.replace(wav_path)
                return wav_path
        except Exception as e:
            if tmp_wav.exists():
                tmp_wav.unlink(missing_ok=True)
            log_error(f"Audio conversion failed: {e}")
        return None

    @classmethod
    def get_local_intro_path(cls) -> Optional[Path]:
        """Return path to existing local sound file in assets/sounds/."""
        if not SOUNDS_DIR.exists():
            return None
        # First priority: files matching highway or intro
        for ext in ("*.mp3", "*.wav", "*.m4a"):
            for f in SOUNDS_DIR.glob(ext):
                if any(k in f.name.lower() for k in ["highway", "hell", "intro", "stark"]):
                    return f
        # Second priority: any audio file found
        for ext in ("*.mp3", "*.wav", "*.m4a"):
            files = list(SOUNDS_DIR.glob(ext))
            if files:
                return files[0]
        return None

    @classmethod
    def has_local_intro(cls) -> bool:
        """Check if any local audio file exists."""
        return cls.get_local_intro_path() is not None

    @classmethod
    def play_local_file(cls, file_path: Path, volume: int = 75) -> bool:
        """Play local audio file non-blocking via sounddevice OutputStream."""
        try:
            cls.stop_local_file()
            wav_path = cls._ensure_wav(file_path)
            if wav_path is None:
                return False

            wf = wave.open(str(wav_path), "rb")
            channels = wf.getnchannels()
            framerate = wf.getframerate()
            # Keep background music balanced below JARVIS speech (1.0) so voice remains clear
            gain = max(0.05, min(1.0, volume / 100.0 * 0.55))

            cls._stop_event.clear()
            cls._is_paused = False
            cls._wave_file = wf

            def callback(outdata, frames, time_info, status):
                with cls._lock:
                    if cls._stop_event.is_set() or cls._wave_file is None:
                        outdata.fill(0)
                        raise sd.CallbackStop()
                    if cls._is_paused:
                        outdata.fill(0)
                        return
                    raw = cls._wave_file.readframes(frames)
                    if not raw:
                        outdata.fill(0)
                        raise sd.CallbackStop()
                    samples = np.frombuffer(raw, dtype=np.int16).reshape(-1, channels)
                    n = len(samples)
                    scaled = (samples.astype(np.float32) * gain).astype(np.int16)
                    outdata[:n] = scaled
                    if n < frames:
                        outdata[n:] = 0
                        raise sd.CallbackStop()

            def on_finished():
                with cls._lock:
                    if cls._wave_file is not None:
                        try:
                            cls._wave_file.close()
                        except Exception:
                            pass
                        cls._wave_file = None
                    cls._is_paused = False

            stream = sd.OutputStream(
                samplerate=framerate,
                channels=channels,
                dtype="int16",
                blocksize=1024,
                callback=callback,
                finished_callback=on_finished,
            )
            with cls._lock:
                cls._stream = stream
            stream.start()
            return True
        except Exception as e:
            log_error(f"Local audio playback error: {e}")
            cls.stop_local_file()
            return False

    @classmethod
    def stop_local_file(cls):
        """Stop local audio playback immediately."""
        cls._stop_event.set()
        with cls._lock:
            cls._is_paused = False
            stream = cls._stream
            cls._stream = None
            wf = cls._wave_file
            cls._wave_file = None

        if stream is not None:
            try:
                stream.stop()
                stream.close()
            except Exception:
                pass
        if wf is not None:
            try:
                wf.close()
            except Exception:
                pass

    @classmethod
    def play_highway_to_hell(cls, volume: int = 75) -> Dict[str, Any]:
        """
        Executes Tony Stark Highway to Hell protocol:
        1. Pauses any existing music playing in Spotify.
        2. If local intro.mp3 is found, plays it directly (no ads, no skips).
        3. Otherwise, triggers Spotify playback.
        """
        # Immediately pause Spotify if it is currently playing another song
        try:
            SpotifyController.pause()
        except Exception:
            pass

        local_file = cls.get_local_intro_path()
        if local_file:
            log_info(f"Playing local audio: {local_file.name}")
            success = cls.play_local_file(local_file, volume=volume)
            return {
                "status": "success" if success else "failed",
                "source": "local_file",
                "song": local_file.name,
                "volume": volume
            }
        else:
            log_info("Local intro.mp3 not found. Delegating to Spotify...")
            res = SpotifyController.play_highway_to_hell(volume=volume)
            res["source"] = "spotify"
            return res

# Ensure any spawned audio player terminates when Python exits
atexit.register(StarkAudioPlayer.stop_local_file)
