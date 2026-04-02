#!/usr/bin/env python3
"""
Render a mel-spectrogram for the given audio file and print a base64-encoded
PNG to stdout. All other output goes to stderr.

Dependencies: numpy, scipy, matplotlib  (no librosa)
"""
import sys
import argparse
import base64
import io
import traceback
from pathlib import Path
import os
import tempfile
import subprocess

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

    
VIEWPORT_SECONDS = 100  # length of the viewport
PX_PER_SECOND = 100  # tune for time resolution if needed


# ---------------------------------------------------------------------------
# Audio loading — wav only via scipy
# ---------------------------------------------------------------------------

def load_wav(path, max_duration=0.0):
    """Load a wav file using scipy. Returns (samples float32, sample_rate)."""
    import numpy as np
    from scipy.io import wavfile

    sr, data = wavfile.read(path)

    # Convert to float32 in [-1, 1]
    if data.dtype == np.int16:
        data = data.astype(np.float32) / 32768.0
    elif data.dtype == np.int32:
        data = data.astype(np.float32) / 2147483648.0
    elif data.dtype == np.uint8:
        data = (data.astype(np.float32) - 128.0) / 128.0
    else:
        data = data.astype(np.float32)

    # Mix down to mono
    if data.ndim > 1:
        data = data.mean(axis=1)

    # Clip to max_duration
    if max_duration > 0:
        data = data[:int(sr * max_duration)]

    return data, sr


# Adding support for mp3
def load_mp3_via_ffmpeg(path, max_duration=0.0):
    print(os.environ.get('PATH', 'NO PATH'), file=sys.stderr)

    import numpy as np
    cmd = [
        'ffmpeg', '-i', path,
        '-f', 's16le',      # raw 16-bit PCM
        '-ac', '1',         # mono
        '-ar', '44100',     # sample rate
        'pipe:1'            # stdout
    ]
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    audio = np.frombuffer(result.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    if max_duration > 0:
        audio = audio[:int(44100 * max_duration)]
    return audio, 44100


# ---------------------------------------------------------------------------
# Mel filterbank — pure numpy, equivalent to librosa's implementation
# ---------------------------------------------------------------------------

def hz_to_mel(hz):
    return 2595.0 * __import__('numpy').log10(1.0 + hz / 700.0)

def mel_to_hz(mel):
    return 700.0 * (10.0 ** (mel / 2595.0) - 1.0)

def mel_filterbank(sr, n_fft, n_mels, fmin=0.0, fmax=None):
    import numpy as np
    if fmax is None:
        fmax = sr / 2.0

    mel_min = hz_to_mel(fmin)
    mel_max = hz_to_mel(fmax)
    mel_points = np.linspace(mel_min, mel_max, n_mels + 2)
    hz_points  = mel_to_hz(mel_points)

    # Map hz to FFT bin indices
    bins = np.floor((n_fft + 1) * hz_points / sr).astype(int)

    filters = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float32)
    for m in range(1, n_mels + 1):
        f_left   = bins[m - 1]
        f_center = bins[m]
        f_right  = bins[m + 1]

        for k in range(f_left, f_center):
            if f_center != f_left:
                filters[m - 1, k] = (k - f_left) / (f_center - f_left)
        for k in range(f_center, f_right):
            if f_right != f_center:
                filters[m - 1, k] = (f_right - k) / (f_right - f_center)

    return filters


# ---------------------------------------------------------------------------
# STFT + mel spectrogram — pure numpy
# ---------------------------------------------------------------------------

def make_window(name, n, kaiser_beta=14.0):
    import numpy as np
    windows = {
        'hann':      lambda: np.hanning(n),
        'hamming':   lambda: np.hamming(n),
        'blackman':  lambda: np.blackman(n),
        'bartlett':  lambda: np.bartlett(n),
        'kaiser':    lambda: np.kaiser(n, kaiser_beta),
        'boxcar':    lambda: np.ones(n),
    }
    return windows.get(name, windows['hann'])().astype(np.float32)


def stft(y, n_fft, hop_length, window_name='hann', kaiser_beta=14.0):
    import numpy as np
    window = make_window(window_name, n_fft, kaiser_beta)
    n_frames = 1 + (len(y) - n_fft) // hop_length
    frames = np.lib.stride_tricks.as_strided(
        y,
        shape=(n_fft, n_frames),
        strides=(y.strides[0], y.strides[0] * hop_length)
    ).copy()
    frames *= window[:, np.newaxis]
    return np.fft.rfft(frames, axis=0)


def mel_spectrogram(y, sr, n_fft, hop_length, n_mels, window='hann', kaiser_beta=14.0):
    import numpy as np
    spec  = stft(y, n_fft, hop_length, window, kaiser_beta)
    power = np.abs(spec) ** 2
    fb    = mel_filterbank(sr, n_fft, n_mels, fmax=sr / 2.0)
    mel   = np.dot(fb, power)
    mel   = np.maximum(mel, 1e-10)   # avoid log(0)
    db    = 10.0 * np.log10(mel / mel.max())
    return db                         # shape: (n_mels, n_frames), range ~(-80, 0)


# ---------------------------------------------------------------------------
# Rendering
# ---------------------------------------------------------------------------

def render(S_db, sr, hop_length, n_fft, colormap, dpi, duration):
    import numpy as np
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    import matplotlib.ticker as mticker

    bg = '#1e1e1e'
    fg = '#aaaaaa'

    fig_width = VIEWPORT_SECONDS * PX_PER_SECOND / dpi  # always same width
    fig_height = 4.0

    fig, ax = plt.subplots(figsize=(fig_width, fig_height), facecolor=bg)
    ax.set_facecolor(bg)

    # Time and frequency axes
    n_frames = S_db.shape[1]
    times    = np.linspace(0, duration, n_frames)
    freqs    = mel_to_hz(np.linspace(hz_to_mel(0), hz_to_mel(sr / 2.0), S_db.shape[0]))

    ax.imshow(
        S_db,
        origin='lower',
        aspect='auto',
        extent=[times[0], times[-1], freqs[0], freqs[-1]],
        cmap=colormap,
        vmin=-80,
        vmax=0,
        interpolation='nearest'
    )

    ax.set_axis_off()
    fig.subplots_adjust(left=0, right=1, top=1, bottom=0)

    # fig.tight_layout(pad=0.4)

    buf = io.BytesIO()
    fig.savefig(buf, format='png', dpi=dpi, bbox_inches=None, facecolor=bg)
    plt.close(fig)
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# Header check
# ---------------------------------------------------------------------------

KNOWN_HEADERS = {
    b'RIFF': 'WAV',
    b'fLaC': 'FLAC',
    b'OggS': 'OGG/OPUS',
    b'ID3\x03': 'MP3', b'ID3\x04': 'MP3', b'\xff\xfb': 'MP3',
    b'FORM': 'AIFF',
}

def check_header(path):
    try:
        with open(path, 'rb') as fh:
            header = fh.read(4)
    except OSError as e:
        print(f'Cannot open file: {e}', file=sys.stderr)
        sys.exit(1)

    fmt = next((v for k, v in KNOWN_HEADERS.items() if header.startswith(k)), None)
    if fmt is None:
        print(
            f'File does not appear to be a valid audio file.\n'
            f'First 4 bytes: {header.hex()}\n'
            f'This is often caused by a Windows shortcut (.lnk) or symlink '
            f'being given an audio file extension instead of the real audio file.',
            file=sys.stderr
        )
        sys.exit(1)

    if fmt not in ('WAV', 'MP3'):
        print(f'Detected format: {fmt}. Only WAV and MP3 are supported.', file=sys.stderr)
        sys.exit(1)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description='Render mel spectrogram (scipy, no librosa)')
    parser.add_argument('audio_path',)
    parser.add_argument('--n-mels',       type=int,   default=128)
    parser.add_argument('--n-fft',        type=int,   default=2048)
    parser.add_argument('--hop-length',   type=int,   default=512)
    parser.add_argument('--colormap',     type=str,   default='magma')
    parser.add_argument('--max-duration', type=float, default=600.0)
    parser.add_argument('--dpi',          type=int,   default=150)
    parser.add_argument('--window',       type=str,   default='hann',
                        choices=['hann', 'hamming', 'blackman', 'bartlett', 'kaiser', 'boxcar'])
    parser.add_argument('--kaiser-beta',  type=float, default=14.0)
    args = parser.parse_args()

    try:
        import numpy as np
        import matplotlib
        from scipy.io import wavfile
    except ImportError as e:
        print(f'ImportError: {e}\nInstall with: pip install scipy matplotlib numpy',
              file=sys.stderr)
        sys.exit(1)

    check_header(args.audio_path)

    try:
        # y, sr = load_wav(args.audio_path, args.max_duration)

        if Path(args.audio_path).suffix.lower() == '.mp3':
            y, sr = load_mp3_via_ffmpeg(args.audio_path, args.max_duration)
        else:
            y, sr = load_wav(args.audio_path, args.max_duration)

    except Exception as e:
        print(f'Failed to load audio: {e}\n\n{traceback.format_exc()}', file=sys.stderr)
        sys.exit(1)

    try:
        S_db = mel_spectrogram(y, sr, args.n_fft, args.hop_length, args.n_mels,
                               args.window, args.kaiser_beta)
    except Exception as e:
        print(f'Failed to compute spectrogram: {e}\n\n{traceback.format_exc()}', file=sys.stderr)
        sys.exit(1)

    duration = len(y) / sr

    try:
        buf = render(S_db, sr, args.hop_length, args.n_fft, args.colormap, args.dpi, duration)
    except Exception as e:
        print(f'Failed to render: {e}\n\n{traceback.format_exc()}', file=sys.stderr)
        sys.exit(1)

    viewport_px = int(min(duration, 600) * PX_PER_SECOND)
    sys.stdout.write(base64.b64encode(buf.read()).decode() + '\n' + str(viewport_px))

    sys.stdout.flush()


if __name__ == '__main__':
    main()
