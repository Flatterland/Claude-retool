/**
 * EasyColor - WebCodecs & MP4Box Demuxing Engine
 * Hardware-accelerated decoding for H.265/HEVC 10-bit 4:2:2, 50Mbps+ MP4/MOV files.
 */

export class WebCodecsDemuxer {
  constructor(options = {}) {
    this.onFrameDecoded = options.onFrameDecoded || (() => {});
    this.onReady = options.onReady || (() => {});
    this.onError = options.onError || (() => {});

    this.mp4boxfile = null;
    this.decoder = null;
    this.videoTrack = null;
    this.samples = [];
    // Bounded LRU of decoded frames. This used to be an unbounded Map holding
    // an ImageBitmap for every frame ever decoded: a 30-second 4K clip would
    // accumulate roughly 1800 full-resolution bitmaps and exhaust GPU memory.
    // ImageBitmaps must be closed explicitly, so eviction calls close().
    this.decodedFrames = new Map(); // timestamp (ms) -> ImageBitmap
    this.maxCachedFrames = options.maxCachedFrames || 90;
    this.frameTimestamps = [];
    this.timestampsSorted = true;
    this.isDecoding = false;
    this.duration = 0;
    this.fps = 60;
    this.width = 3840;
    this.height = 2160;

    this.currentFrame = null;
  }

  static isSupported() {
    return typeof window.VideoDecoder !== 'undefined' && typeof window.MP4Box !== 'undefined';
  }

  async loadFile(file) {
    if (!window.MP4Box) {
      throw new Error('MP4Box library not loaded');
    }

    this.reset();
    this.mp4boxfile = window.MP4Box.createFile();

    return new Promise((resolve, reject) => {
      let filePos = 0;
      const chunkSize = 4 * 1024 * 1024; // 4MB chunks
      const reader = new FileReader();

      this.mp4boxfile.onError = (e) => {
        console.error('MP4Box Parsing Error:', e);
        this.onError(e);
        reject(e);
      };

      this.mp4boxfile.onReady = async (info) => {
        if (!info.videoTracks || info.videoTracks.length === 0) {
          const err = new Error('No video tracks found in file.');
          this.onError(err);
          reject(err);
          return;
        }

        const track = info.videoTracks[0];
        this.videoTrack = track;
        this.width = track.video.width;
        this.height = track.video.height;
        this.duration = info.duration / info.timescale;
        this.fps = track.nb_samples ? Math.round(track.nb_samples / this.duration) : 60;

        try {
          await this.initDecoder(track);
          // Extract in small batches. Asking for 10000 samples at once meant
          // the decoder was handed the whole clip before a single frame was
          // displayed.
          this.mp4boxfile.setExtractionOptions(track.id, null, { nbSamples: 60 });
          this.mp4boxfile.start();

          this.onReady({
            track,
            width: this.width,
            height: this.height,
            duration: this.duration,
            fps: this.fps,
            codec: track.codec
          });
          resolve(track);
        } catch (decErr) {
          console.warn('WebCodecs config error:', decErr);
          this.onError(decErr);
          reject(decErr);
        }
      };

      this.mp4boxfile.onSamples = (id, user, samples) => {
        for (const sample of samples) {
          this.samples.push(sample);
          this.decodeSample(sample);
        }
      };

      const readNextChunk = () => {
        if (filePos >= file.size) {
          this.mp4boxfile.flush();
          return;
        }
        const slice = file.slice(filePos, filePos + chunkSize);
        reader.onload = (e) => {
          const buffer = e.target.result;
          buffer.fileStart = filePos;
          filePos += buffer.byteLength;
          this.mp4boxfile.appendBuffer(buffer);
          readNextChunk();
        };
        reader.onerror = (err) => reject(err);
        reader.readAsArrayBuffer(slice);
      };

      readNextChunk();
    });
  }

  async initDecoder(track) {
    const description = this.getTrackDescription(track);

    const config = {
      codec: track.codec,
      codedWidth: track.video.width,
      codedHeight: track.video.height,
      description: description,
      hardwareAcceleration: 'prefer-hardware'
    };

    // Check if configuration is supported
    const support = await window.VideoDecoder.isConfigSupported(config);
    if (!support.supported) {
      console.warn(`Codec ${track.codec} not directly hardware supported, falling back to software/baseline.`);
      config.hardwareAcceleration = 'no-preference';
    }

    this.decoder = new window.VideoDecoder({
      output: async (videoFrame) => {
        try {
          const bitmap = await createImageBitmap(videoFrame);
          const ts = Math.round(videoFrame.timestamp / 1000); // ms
          this.decodedFrames.set(ts, bitmap);
          this.frameTimestamps.push(ts);
          // Sorting on every decoded frame made this O(n^2 log n) across a
          // clip. Mark it dirty instead and sort once, lazily, on lookup.
          this.timestampsSorted = false;
          this.evictOldestFrames();

          if (!this.currentFrame) {
            this.currentFrame = bitmap;
          }
          this.onFrameDecoded(bitmap, ts);
          videoFrame.close();
        } catch (e) {
          videoFrame.close();
        }
      },
      error: (e) => {
        console.error('WebCodecs Decoder Runtime Error:', e);
        this.onError(e);
      }
    });

    this.decoder.configure(config);
  }

  getTrackDescription(track) {
    // Extract avcC or hvcC extradata buffer
    const trak = this.mp4boxfile.moov.traks.find(t => t.tkhd.track_id === track.id);
    if (!trak) return null;

    const entries = trak.mdia.minf.stbl.stsd.entries;
    for (const entry of entries) {
      if (entry.hvcC) {
        const stream = new window.MP4Box.DataStream(undefined, 0, window.MP4Box.DataStream.BIG_ENDIAN);
        entry.hvcC.write(stream);
        return new Uint8Array(stream.buffer, 8); // Skip 8-byte box header
      } else if (entry.avcC) {
        const stream = new window.MP4Box.DataStream(undefined, 0, window.MP4Box.DataStream.BIG_ENDIAN);
        entry.avcC.write(stream);
        return new Uint8Array(stream.buffer, 8);
      }
    }
    return null;
  }

  decodeSample(sample) {
    if (!this.decoder || this.decoder.state !== 'configured') return;

    try {
      const chunk = new window.EncodedVideoChunk({
        type: sample.is_sync ? 'key' : 'delta',
        timestamp: (sample.cts * 1000000) / sample.timescale,
        duration: (sample.duration * 1000000) / sample.timescale,
        data: sample.data
      });
      this.decoder.decode(chunk);
    } catch (err) {
      console.warn('Decode chunk error:', err);
    }
  }

  /**
   * Drop the oldest cached frames once the cache is over its limit, closing
   * each bitmap so its GPU memory is actually released.
   */
  evictOldestFrames() {
    while (this.decodedFrames.size > this.maxCachedFrames) {
      // Map preserves insertion order, so the first key is the oldest.
      const oldest = this.decodedFrames.keys().next();
      if (oldest.done) break;
      const bitmap = this.decodedFrames.get(oldest.value);
      if (bitmap && bitmap !== this.currentFrame && typeof bitmap.close === 'function') {
        bitmap.close();
      }
      this.decodedFrames.delete(oldest.value);
      const idx = this.frameTimestamps.indexOf(oldest.value);
      if (idx !== -1) this.frameTimestamps.splice(idx, 1);
    }
  }

  getFrameAtTime(timeInSeconds) {
    const targetMs = Math.round(timeInSeconds * 1000);
    if (this.decodedFrames.size === 0) return this.currentFrame;

    if (!this.timestampsSorted) {
      this.frameTimestamps.sort((a, b) => a - b);
      this.timestampsSorted = true;
    }

    // Binary search rather than a linear scan of every timestamp on every
    // lookup, which ran once per rendered frame.
    let lo = 0;
    let hi = this.frameTimestamps.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.frameTimestamps[mid] < targetMs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    let closestTs = this.frameTimestamps[lo];
    // The neighbour below may be nearer than the one we landed on.
    if (lo > 0) {
      const prev = this.frameTimestamps[lo - 1];
      if (Math.abs(targetMs - prev) < Math.abs(targetMs - closestTs)) {
        closestTs = prev;
      }
    }

    const frame = this.decodedFrames.get(closestTs);
    if (frame) {
      this.currentFrame = frame;
    }
    return this.currentFrame;
  }

  reset() {
    if (this.decoder && this.decoder.state !== 'closed') {
      try { this.decoder.close(); } catch (e) {}
    }
    this.decoder = null;
    this.mp4boxfile = null;
    this.samples = [];
    // Close every bitmap before dropping the map, or their GPU memory leaks
    // for the lifetime of the tab.
    for (const bitmap of this.decodedFrames.values()) {
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
    }
    this.decodedFrames.clear();
    this.frameTimestamps = [];
    this.timestampsSorted = true;
    this.currentFrame = null;
  }
}
