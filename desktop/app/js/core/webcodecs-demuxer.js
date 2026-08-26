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
    this.decodedFrames = new Map(); // timestamp (ms) -> ImageBitmap or VideoFrame
    this.frameTimestamps = [];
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
          this.mp4boxfile.setExtractionOptions(track.id, null, { nbSamples: 10000 });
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
          this.frameTimestamps.sort((a, b) => a - b);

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

  getFrameAtTime(timeInSeconds) {
    const targetMs = Math.round(timeInSeconds * 1000);
    if (this.decodedFrames.size === 0) return this.currentFrame;

    // Find closest timestamp
    let closestTs = this.frameTimestamps[0];
    let minDiff = Math.abs(targetMs - closestTs);

    for (let i = 1; i < this.frameTimestamps.length; i++) {
      const ts = this.frameTimestamps[i];
      const diff = Math.abs(targetMs - ts);
      if (diff < minDiff) {
        minDiff = diff;
        closestTs = ts;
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
    this.decodedFrames.clear();
    this.frameTimestamps = [];
    this.currentFrame = null;
  }
}
