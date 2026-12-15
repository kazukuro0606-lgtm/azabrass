#!/usr/bin/env python3
"""
Generate seamless-loop Just Intonation (A=442Hz) drone WAV files
using only the Python standard library.

Output directory: docs/audio/
Generated files:
  - bb-fifth.wav       : Concert Bb (Root + Just Perfect 5th 3:2)
  - bb-major-triad.wav : Concert Bb (Just Major Triad 1:1 / 5:4 / 3:2)
  - f-fifth.wav        : Concert F  (Root + Just Perfect 5th 3:2)
  - eb-fifth.wav       : Concert Eb (Root + Just Perfect 5th 3:2)
"""

from __future__ import annotations

import array
import json
import math
import pathlib
import wave

SAMPLE_RATE = 44100
LOOP_SECONDS = 8.0
CROSSFADE_SECONDS = 1.6
A4_HZ = 442.0
TARGET_PEAK = 0.48  # Comfortable, non-fatiguing headroom (~ -6.4 dBFS)

# Warm, ear-friendly harmonic profile (low-order harmonics only, soft upper roll-off)
# Designed to be clearly audible on iPad speakers without harsh upper partials.
HARMONICS: list[tuple[int, float]] = [
    (1, 1.00),
    (2, 0.42),
    (3, 0.16),
    (4, 0.06),
    (5, 0.02),
]


def equal_temp_freq(semitones_from_a4: int, a4: float = A4_HZ) -> float:
    """Return 12-TET reference frequency relative to A4=442Hz."""
    return a4 * (2.0 ** (semitones_from_a4 / 12.0))


def build_drone_tracks() -> list[dict]:
    """Define the 4 just-intonation brass drone tracks anchored to A4=442Hz."""
    # Reference roots in comfortable brass & iPad-speaker register:
    # Bb2 = A4 - 23 semitones (~117.07 Hz), reinforced gently with Bb3 (2:1)
    # F3  = A4 - 16 semitones (~175.41 Hz)
    # Eb3 = A4 - 18 semitones (~156.27 Hz)
    bb2 = equal_temp_freq(-23)
    f3 = equal_temp_freq(-16)
    eb3 = equal_temp_freq(-18)

    return [
        {
            "id": "bb-fifth",
            "filename": "bb-fifth.wav",
            "label": "実音 B（基音＋純正完全5度）",
            "short_label": "実音 B（5度）",
            "tuning_note": "A=442Hz基準 / B2 + F3（3:2）",
            "voices": [
                {"name": "B2", "freq": bb2, "gain": 0.90},
                {"name": "F3 (3:2)", "freq": bb2 * 1.5, "gain": 0.58},
                {"name": "B3 (2:1)", "freq": bb2 * 2.0, "gain": 0.30},
            ],
        },
        {
            "id": "bb-major-triad",
            "filename": "bb-major-triad.wav",
            "label": "実音 B（純正長三和音）",
            "short_label": "実音 B（長三和音）",
            "tuning_note": "A=442Hz基準 / B2 + D3（5:4）+ F3（3:2）",
            "voices": [
                {"name": "B2", "freq": bb2, "gain": 0.88},
                {"name": "D3 (5:4)", "freq": bb2 * 1.25, "gain": 0.44},
                {"name": "F3 (3:2)", "freq": bb2 * 1.5, "gain": 0.54},
                {"name": "B3 (2:1)", "freq": bb2 * 2.0, "gain": 0.24},
            ],
        },
        {
            "id": "f-fifth",
            "filename": "f-fifth.wav",
            "label": "実音 F（基音＋純正完全5度）",
            "short_label": "実音 F（5度）",
            "tuning_note": "A=442Hz基準 / F3 + C4（3:2）",
            "voices": [
                {"name": "F3", "freq": f3, "gain": 0.92},
                {"name": "C4 (3:2)", "freq": f3 * 1.5, "gain": 0.54},
                {"name": "F2 (1:2)", "freq": f3 * 0.5, "gain": 0.32},
            ],
        },
        {
            "id": "eb-fifth",
            "filename": "eb-fifth.wav",
            "label": "実音 Es（基音＋純正完全5度）",
            "short_label": "実音 Es（5度）",
            "tuning_note": "A=442Hz基準 / Es3 + B3（3:2）",
            "voices": [
                {"name": "Es3", "freq": eb3, "gain": 0.92},
                {"name": "B3 (3:2)", "freq": eb3 * 1.5, "gain": 0.54},
                {"name": "Es2 (1:2)", "freq": eb3 * 0.5, "gain": 0.30},
            ],
        },
    ]


def synthesize_seamless_drone(
    voices: list[dict],
    sample_rate: int = SAMPLE_RATE,
    loop_seconds: float = LOOP_SECONDS,
    crossfade_seconds: float = CROSSFADE_SECONDS,
) -> array.array:
    """
    Synthesize a mono 16-bit PCM seamless loop using equal-power crossfade.

    Generates (loop_seconds + crossfade_seconds) of raw audio, then folds the
    tail onto the head using cos/sin equal-power crossfade weights so that
    sample[N-1] transitions smoothly into sample[0] without clicks or loudness dips.
    """
    loop_samples = int(round(loop_seconds * sample_rate))
    fade_samples = int(round(crossfade_seconds * sample_rate))
    total_samples = loop_samples + fade_samples

    # Precompute angular frequencies and amplitudes for fast inner loop
    partials: list[tuple[float, float, float]] = []
    two_pi = 2.0 * math.pi
    for idx, voice in enumerate(voices):
        base_freq = voice["freq"]
        voice_gain = voice["gain"]
        for harmonic_num, harmonic_amp in HARMONICS:
            freq = base_freq * harmonic_num
            # Keep well below Nyquist and tame anything above 1.8 kHz for ear comfort
            if freq >= sample_rate * 0.45:
                continue
            soft_lpf = 1.0 / (1.0 + (freq / 1200.0) ** 2)
            amp = voice_gain * harmonic_amp * soft_lpf
            # Fixed deterministic phase offset per partial to avoid peaky crest factor
            phase0 = (idx * 1.13 + harmonic_num * 0.71) % two_pi
            omega = two_pi * freq / sample_rate
            partials.append((omega, amp, phase0))

    raw = [0.0] * total_samples
    for omega, amp, phase0 in partials:
        for i in range(total_samples):
            raw[i] += amp * math.sin(omega * i + phase0)

    # Equal-power crossfade: blend tail [loop_samples .. total_samples) into head [0 .. fade_samples)
    loop_buf = raw[:loop_samples]
    half_pi = math.pi * 0.5
    for i in range(fade_samples):
        t = i / fade_samples
        fade_in = math.sin(half_pi * t)
        fade_out = math.cos(half_pi * t)
        loop_buf[i] = loop_buf[i] * fade_in + raw[loop_samples + i] * fade_out

    # Normalize to TARGET_PEAK
    peak = max(abs(s) for s in loop_buf) or 1.0
    scale = (TARGET_PEAK * 32767.0) / peak

    pcm = array.array("h", (max(-32767, min(32767, int(round(s * scale)))) for s in loop_buf))
    return pcm


def write_wav(path: pathlib.Path, pcm: array.array, sample_rate: int = SAMPLE_RATE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.tobytes())


def main() -> None:
    repo_root = pathlib.Path(__file__).resolve().parent.parent
    audio_dir = repo_root / "docs" / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    tracks = build_drone_tracks()
    manifest = []

    for track in tracks:
        out_path = audio_dir / track["filename"]
        pcm = synthesize_seamless_drone(track["voices"])
        write_wav(out_path, pcm)
        size_kb = out_path.stat().st_size / 1024.0
        print(f"Generated {out_path.relative_to(repo_root)} ({size_kb:.1f} KB)")
        manifest.append(
            {
                "id": track["id"],
                "filename": track["filename"],
                "url": f"audio/{track['filename']}",
                "label": track["label"],
                "short_label": track["short_label"],
                "tuning_note": track["tuning_note"],
                "a4_hz": A4_HZ,
                "duration_seconds": LOOP_SECONDS,
                "voices": [
                    {"name": v["name"], "freq_hz": round(v["freq"], 2)}
                    for v in track["voices"]
                ],
            }
        )

    manifest_path = audio_dir / "manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {manifest_path.relative_to(repo_root)}")


if __name__ == "__main__":
    main()
