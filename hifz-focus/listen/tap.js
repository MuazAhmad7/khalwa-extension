// Taps an audio track (a playing video's sound, or the microphone) and hands it on as
// what the listening model takes: 16 kHz, mono, in pieces of about a third of a second.
// A plain script, so content scripts and extension pages can both use it (globalThis.HFTap).
(function (scope) {
  const RATE = 16000;
  const PIECE = 5120; // samples: 320 ms

  // 16-bit samples as base64, small enough to send over an extension port.
  function encode(pcm) {
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // Brings mono samples at any rate down to 16 kHz: each output sample is the average of
  // the input it covers (which also keeps high sounds from folding down into speech).
  function resampler(fromRate) {
    const step = fromRate / RATE;
    let pos = 0; // where the next output sample starts, in input samples, from the block's start
    let sum = 0;
    let count = 0;
    return function (input, emit) {
      for (let i = 0; i < input.length; i++) {
        sum += input[i];
        count++;
        if (i + 1 - pos >= step) {
          emit(sum / count);
          sum = 0;
          count = 0;
          pos += step;
        }
      }
      pos -= input.length;
    };
  }

  // Starts reading `track`. `onPiece(base64, level)` is called for every 320 ms of sound,
  // with how loud it was (0 to 1). Returns { stop() }; `onEnd` is called if the track ends.
  function open(track, onPiece, onEnd) {
    if (typeof MediaStreamTrackProcessor !== "function") throw new Error("This browser can't read audio tracks");
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    const piece = new Int16Array(PIECE);
    let filled = 0;
    let energy = 0;
    let resample = null;
    let rate = 0;
    let stopped = false;
    let mono = new Float32Array(0);
    let plane = new Float32Array(0);

    const emit = (v) => {
      const s = v > 1 ? 1 : v < -1 ? -1 : v;
      piece[filled++] = s * 32767;
      energy += s * s;
      if (filled === PIECE) {
        onPiece(encode(piece), Math.sqrt(energy / PIECE));
        filled = 0;
        energy = 0;
      }
    };

    (async () => {
      try {
        for (;;) {
          const { value: data, done } = await reader.read();
          if (done || stopped) break;
          const n = data.numberOfFrames;
          const channels = data.numberOfChannels;
          if (data.sampleRate !== rate) {
            rate = data.sampleRate;
            resample = resampler(rate);
          }
          if (mono.length < n) {
            mono = new Float32Array(n);
            plane = new Float32Array(n);
          }
          const m = mono.subarray(0, n);
          data.copyTo(m, { planeIndex: 0, format: "f32-planar" });
          for (let c = 1; c < channels; c++) {
            const p = plane.subarray(0, n);
            data.copyTo(p, { planeIndex: c, format: "f32-planar" });
            for (let i = 0; i < n; i++) m[i] += p[i];
          }
          if (channels > 1) for (let i = 0; i < n; i++) m[i] /= channels;
          data.close();
          resample(m, emit);
        }
      } catch {}
      if (!stopped && onEnd) onEnd();
    })();

    return {
      stop() {
        stopped = true;
        reader.cancel().catch(() => {});
      },
    };
  }

  // The sound of a playing <video> or <audio>, without changing what is heard. Null when
  // the player gives none (protected video, or media from another site that doesn't allow it).
  function trackOf(media) {
    try {
      const stream = media.captureStream ? media.captureStream() : null;
      return (stream && stream.getAudioTracks()[0]) || null;
    } catch {
      return null;
    }
  }

  scope.HFTap = { open, trackOf, RATE, PIECE };
})(globalThis);
