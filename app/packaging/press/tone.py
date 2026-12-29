# Two seconds of 440 Hz on ALSA's "default", by the calls the app makes (sound.mjs). It loads libasound itself,
# so it is the one of wherever it runs.
import array
import ctypes
import math

RATE, SIDES = 48000, 2
alsa = ctypes.CDLL("libasound.so.2")
alsa.snd_strerror.restype = ctypes.c_char_p
alsa.snd_pcm_writei.restype = ctypes.c_long
alsa.snd_pcm_writei.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]


def well(what, code):
    if code < 0:
        raise SystemExit(f"ALSA's {what}: {alsa.snd_strerror(int(code)).decode()}")
    return code


pcm = ctypes.c_void_p()
# Numbers of alsa/pcm.h: to play, floats of this processor's order, both sides after each other.
well("open", alsa.snd_pcm_open(ctypes.byref(pcm), b"default", 0, 0))
well("set_params", alsa.snd_pcm_set_params(pcm, 14, 3, SIDES, RATE, 1, 200000))
tone = array.array("f", (0.25 * math.sin(2 * math.pi * 440 * (i // SIDES) / RATE) for i in range(2 * RATE * SIDES)))
at, size, left = tone.buffer_info()[0], tone.itemsize * SIDES, 2 * RATE
while left:
    done = well("writei", alsa.snd_pcm_writei(pcm, at, left))
    at, left = at + done * size, left - done
well("drain", alsa.snd_pcm_drain(pcm))
alsa.snd_pcm_close(pcm)
