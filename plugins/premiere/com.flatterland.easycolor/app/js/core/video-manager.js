/**
 * EasyColor - Multi-Engine Video & Stream Decoder
 * Features dual-pipeline decoding:
 * 1. Hardware HTML5 <video> with 10-bit GPU acceleration.
 * 2. WebCodecs API + MP4Box Demuxer for 4:2:2 10-bit H.265/HEVC files that browsers reject natively.
 * 3. Real-time UVC live webcam / HDMI capture card stream.
 * 4. High-resolution uncompressed image bitmap decoder.
 */

import { WebCodecsDemuxer } from './webcodecs-demuxer.js';

export class VideoManager {
  constructor(options = {}) {
    this.onFrame = options.onFrame || (() => {});
    this.onLoaded = options.onLoaded || (() => {});
    this.onTimeUpdate = options.onTimeUpdate || (() => {});
    this.onCameraList = options.onCameraList || (() => {});

    this.video = document.createElement('video');
    this.video.crossOrigin = 'anonymous';
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
    this.video.loop = true;
    this.video.preload = 'auto';

    this.webcodecs = new WebCodecsDemuxer({
      onReady: (meta) => {
        this.mediaType = 'webcodecs';
        this.duration = meta.duration;
        this.fps = meta.fps || 60;
        this.onLoaded({
          type: 'webcodecs',
          width: meta.width,
          height: meta.height,
          aspectRatio: meta.width / Math.max(1, meta.height),
          duration: this.duration,
          fps: this.fps,
          codec: meta.codec
        });
      },
      onError: (err) => {
        console.warn('WebCodecs Demuxer Error:', err);
      }
    });

    this.liveStream = null;
    this.currentCameraId = null;
    this.currentBlobUrl = null;
    this.activeFile = null;

    this.isPlaying = false;
    this.fps = 60;
    this.duration = 0;
    this.currentTime = 0;
    this.mediaType = 'synthetic'; // 'video' | 'webcodecs' | 'live-camera' | 'image' | 'synthetic'
    this.currentImage = null;

    this.syntheticCanvas = document.createElement('canvas');
    this.syntheticCanvas.width = 3840;
    this.syntheticCanvas.height = 2160;
    this.synCtx = this.syntheticCanvas.getContext('2d');
    this.syntheticPreset = 'sony-slog3-cine';
    this.syntheticTime = 0;

    this.setupEventListeners();
  }

  setupEventListeners() {
    this.video.addEventListener('loadedmetadata', () => {
      this.duration = this.video.duration;
      this.fps = 60;
      this.onLoaded({
        type: this.mediaType,
        width: this.video.videoWidth,
        height: this.video.videoHeight,
        aspectRatio: this.video.videoWidth / Math.max(1, this.video.videoHeight),
        duration: this.duration,
        fps: this.fps
      });
    });

    this.video.addEventListener('timeupdate', () => {
      if (this.mediaType === 'video') {
        this.currentTime = this.video.currentTime;
        this.onTimeUpdate(this.currentTime, this.duration);
      }
    });

    this.video.addEventListener('ended', () => {
      this.isPlaying = false;
    });

    // Codec fallback: Desktop Native 4:2:2 Decoder -> WebCodecs Demuxer -> Codec Guidance
    this.video.addEventListener('error', async () => {
      const err = this.video.error;
      console.warn('Native video error (likely 4:2:2 HEVC profile). Engaging decoding pipeline...', err);

      // 1. Desktop 4:2:2 Direct Auto-Decoded Stream
      const filePath = this.activeFile?.path || this.activeFilePath;
      if (window.nativeBridge?.isDesktop && filePath) {
        try {
          const res = await window.nativeBridge.decode422Video(filePath);
          if (res && res.url) {
            this.video.src = res.url;
            this.mediaType = 'video';
            this.video.load();
            await this.video.play();
            this.isPlaying = true;
            return;
          }
        } catch (desktopErr) {
          console.error('Desktop 4:2:2 decoder error:', desktopErr);
        }
      }

      // 2. Web WebCodecs Pipeline
      if (this.activeFile && WebCodecsDemuxer.isSupported()) {
        try {
          await this.webcodecs.loadFile(this.activeFile);
          this.mediaType = 'webcodecs';
          this.play();
          return;
        } catch (wcErr) {
          console.error('WebCodecs fallback also failed:', wcErr);
        }
      }

      // 3. Non-blocking Guidance Dialog
      const modalOverlay = document.getElementById('modal-overlay');
      const codecModal = document.getElementById('modal-codec-helper');
      if (modalOverlay && codecModal) {
        modalOverlay.classList.add('active');
        document.querySelectorAll('.modal-dialog').forEach(m => m.classList.remove('active'));
        codecModal.classList.add('active');
      }
    });

    if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        this.enumerateCameras();
      });
      this.enumerateCameras();
    }
  }

  async enumerateCameras() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter(d => d.kind === 'videoinput');
      this.onCameraList(videoDevices);
      return videoDevices;
    } catch (err) {
      console.warn('Could not enumerate video devices:', err);
      return [];
    }
  }

  async startLiveCamera(deviceId = null, resolution = '4k') {
    this.stopLiveCamera();

    const resConstraints = {
      '4k': { width: { ideal: 3840, min: 1920 }, height: { ideal: 2160, min: 1080 } },
      '1080p': { width: { ideal: 1920 }, height: { ideal: 1080 } },
      '720p': { width: { ideal: 1280 }, height: { ideal: 720 } }
    };

    const targetRes = resConstraints[resolution] || resConstraints['4k'];

    const constraints = {
      video: {
        ...targetRes,
        frameRate: { ideal: 60, min: 30 }
      },
      audio: false
    };

    if (deviceId) {
      constraints.video.deviceId = { exact: deviceId };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.liveStream = stream;
      this.currentCameraId = deviceId;
      this.video.srcObject = stream;
      this.mediaType = 'live-camera';
      this.isPlaying = true;

      await this.video.play();
      const track = stream.getVideoTracks()[0];
      const settings = track ? track.getSettings() : {};

      const camW = settings.width || this.video.videoWidth || 3840;
      const camH = settings.height || this.video.videoHeight || 2160;

      this.onLoaded({
        type: 'live-camera',
        deviceName: track ? track.label : 'UVC Camera',
        width: camW,
        height: camH,
        aspectRatio: camW / Math.max(1, camH),
        fps: settings.frameRate || 60,
        duration: Infinity
      });

      this.enumerateCameras();
      return true;
    } catch (err) {
      console.error('Failed to access UVC live camera:', err);
      alert(`Could not access UVC camera: ${err.message || err.name}. Please ensure camera permissions are granted.`);
      return false;
    }
  }

  stopLiveCamera() {
    if (this.liveStream) {
      this.liveStream.getTracks().forEach(t => t.stop());
      this.liveStream = null;
    }
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
  }

  loadVideoFile(file) {
    this.stopLiveCamera();
    this.activeFile = file;
    this.activeFilePath = file.path || file.name;

    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
    }
    this.currentBlobUrl = URL.createObjectURL(file);
    this.video.src = this.currentBlobUrl;
    this.mediaType = 'video';
    this.video.load();
    this.video.play().then(() => {
      this.isPlaying = true;
    }).catch(() => {
      this.isPlaying = false;
    });
  }

  async loadImageFile(file) {
    this.stopLiveCamera();
    this.activeFile = file;
    try {
      const bitmap = await createImageBitmap(file, {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none'
      });
      this.currentImage = bitmap;
      this.mediaType = 'image';
      this.isPlaying = false;
      this.duration = 0;
      this.currentTime = 0;
      this.onLoaded({
        type: 'image',
        width: bitmap.width,
        height: bitmap.height,
        aspectRatio: bitmap.width / Math.max(1, bitmap.height),
        duration: 0,
        fps: 0
      });
    } catch (err) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.currentImage = img;
        this.mediaType = 'image';
        this.isPlaying = false;
        this.duration = 0;
        this.currentTime = 0;
        this.onLoaded({
          type: 'image',
          width: img.naturalWidth,
          height: img.naturalHeight,
          aspectRatio: img.naturalWidth / Math.max(1, img.naturalHeight),
          duration: 0,
          fps: 0
        });
      };
      img.src = url;
    }
  }

  loadSyntheticScene(sceneName = 'sony-slog3-cine') {
    this.stopLiveCamera();
    this.syntheticPreset = sceneName;
    this.mediaType = 'synthetic';
    this.isPlaying = true;
    this.duration = 15.0;
    this.syntheticTime = 0;
    this.onLoaded({
      type: 'synthetic',
      name: sceneName,
      width: 3840,
      height: 2160,
      aspectRatio: 3840 / 2160,
      duration: this.duration,
      fps: 60
    });
  }

  play() {
    if (this.mediaType === 'video' || this.mediaType === 'live-camera') {
      this.video.play().then(() => {
        this.isPlaying = true;
      });
    } else if (this.mediaType === 'webcodecs' || this.mediaType === 'synthetic') {
      this.isPlaying = true;
    }
  }

  pause() {
    if (this.mediaType === 'video') {
      this.video.pause();
    }
    this.isPlaying = false;
  }

  togglePlay() {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  seek(timeInSeconds) {
    if (this.mediaType === 'live-camera') return;
    timeInSeconds = Math.max(0, Math.min(this.duration || 15, timeInSeconds));
    if (this.mediaType === 'video') {
      this.video.currentTime = timeInSeconds;
    } else if (this.mediaType === 'webcodecs' || this.mediaType === 'synthetic') {
      this.syntheticTime = timeInSeconds;
    }
    this.currentTime = timeInSeconds;
    this.onTimeUpdate(this.currentTime, this.duration);
  }

  stepFrames(frameCount) {
    if (this.mediaType === 'live-camera') return;
    this.pause();
    const frameDuration = 1 / this.fps;
    this.seek(this.currentTime + frameCount * frameDuration);
  }

  renderSyntheticFrame(dt = 0.016) {
    if (this.isPlaying) {
      this.syntheticTime += dt;
      if (this.syntheticTime > this.duration) {
        this.syntheticTime = 0;
      }
      this.currentTime = this.syntheticTime;
      this.onTimeUpdate(this.currentTime, this.duration);
    }

    const ctx = this.synCtx;
    const w = 3840;
    const h = 2160;
    const t = this.syntheticTime;

    ctx.clearRect(0, 0, w, h);

    if (this.syntheticPreset === 'sony-slog3-cine') {
      const slogBg = ctx.createLinearGradient(0, 0, w, h);
      slogBg.addColorStop(0, '#5a626a');
      slogBg.addColorStop(0.5, '#6b727a');
      slogBg.addColorStop(1.0, '#4f555d');
      ctx.fillStyle = slogBg;
      ctx.fillRect(0, 0, w, h);

      const headX = w * 0.45 + Math.sin(t * 0.3) * 10;
      const headY = h * 0.45;

      const slogSkin = ctx.createRadialGradient(headX - 80, headY - 60, 40, headX, headY, 450);
      slogSkin.addColorStop(0, '#b8a39a');
      slogSkin.addColorStop(0.5, '#99867e');
      slogSkin.addColorStop(1.0, '#665954');
      ctx.fillStyle = slogSkin;
      ctx.beginPath();
      ctx.ellipse(headX, headY, 260, 340, 0, 0, Math.PI * 2);
      ctx.fill();

      const startX = w * 0.65;
      const startY = h * 0.35;
      const patchW = 85;
      const patchH = 85;
      const gap = 12;

      const slogMacbeth = [
        ['#7b6a62', '#a68c80', '#6e7a8a', '#68735f', '#817e99', '#749e95'],
        ['#b3815c', '#60648c', '#a66a74', '#6b5867', '#8a995e', '#b59354'],
        ['#4f5980', '#5e8c5c', '#995257', '#b5a152', '#9c647e', '#4c7c8c'],
        ['#c4c4c4', '#a8a8a8', '#8c8c8c', '#707070', '#575757', '#3d3d3d']
      ];

      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 6; c++) {
          ctx.fillStyle = slogMacbeth[r][c];
          ctx.fillRect(startX + c * (patchW + gap), startY + r * (patchH + gap), patchW, patchH);
        }
      }

      ctx.fillStyle = '#9aa1ab';
      ctx.font = 'bold 36px monospace';
      ctx.fillText('SONY FX3 / FX6 S-LOG3 S-GAMUT3.CINE // 4K 10-BIT 60FPS', w * 0.15, h * 0.15);
      ctx.font = '24px monospace';
      ctx.fillText('Click "S-Log3 to Rec709" or select a Free Sony Conversion LUT to transform', w * 0.15, h * 0.19);

    } else if (this.syntheticPreset === 'golden-hour') {
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.7);
      skyGrad.addColorStop(0, '#101728');
      skyGrad.addColorStop(0.3, '#322d4f');
      skyGrad.addColorStop(0.6, '#b8543f');
      skyGrad.addColorStop(0.85, '#f59e42');
      skyGrad.addColorStop(1.0, '#ffe89c');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      const sunX = w * 0.65 + Math.sin(t * 0.1) * 40;
      const sunY = h * 0.48;
      const sunGrad = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 600);
      sunGrad.addColorStop(0, 'rgba(255, 255, 240, 1.0)');
      sunGrad.addColorStop(0.2, 'rgba(255, 210, 120, 0.8)');
      sunGrad.addColorStop(0.5, 'rgba(240, 110, 50, 0.3)');
      sunGrad.addColorStop(1.0, 'rgba(200, 50, 20, 0)');
      ctx.fillStyle = sunGrad;
      ctx.beginPath();
      ctx.arc(sunX, sunY, 600, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#261b33';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.55);
      for (let x = 0; x <= w; x += 100) {
        const my = h * 0.48 + Math.sin(x * 0.0015 + 1.2) * 140 + Math.cos(x * 0.003) * 60;
        ctx.lineTo(x, my);
      }
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.fill();

      ctx.fillStyle = '#181226';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.62);
      for (let x = 0; x <= w; x += 80) {
        const my = h * 0.56 + Math.sin(x * 0.0025 + 3.0) * 110 + Math.sin(x * 0.006) * 40;
        ctx.lineTo(x, my);
      }
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.fill();

      const waterGrad = ctx.createLinearGradient(0, h * 0.68, 0, h);
      waterGrad.addColorStop(0, '#1a1829');
      waterGrad.addColorStop(0.4, '#241b1d');
      waterGrad.addColorStop(1.0, '#0c0b12');
      ctx.fillStyle = waterGrad;
      ctx.fillRect(0, h * 0.68, w, h * 0.32);

      for (let y = h * 0.69; y < h; y += 14) {
        const waveProgress = (y - h * 0.68) / (h * 0.32);
        const waveWidth = 400 + waveProgress * 1200;
        const waveX = sunX + Math.sin(t * 3.0 + y * 0.05) * (40 * waveProgress);
        const alpha = (1.0 - waveProgress * 0.8) * 0.45;
        ctx.fillStyle = `rgba(255, 200, 110, ${alpha})`;
        ctx.fillRect(waveX - waveWidth * 0.5, y, waveWidth, 6);
      }

      ctx.fillStyle = '#08060a';
      for (let i = 0; i < 20; i++) {
        const px = i * 210 + ((i * 37) % 60);
        const pHeight = 350 + ((i * 53) % 250);
        const py = h - 20;
        this.drawPineTree(ctx, px, py, pHeight, 90 + (i % 4) * 20);
      }

    } else if (this.syntheticPreset === 'skin-portrait') {
      const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.4, 200, w * 0.5, h * 0.5, 1800);
      bgGrad.addColorStop(0, '#2e3842');
      bgGrad.addColorStop(0.6, '#181d24');
      bgGrad.addColorStop(1.0, '#0a0d10');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      const headX = w * 0.5 + Math.sin(t * 0.5) * 15;
      const headY = h * 0.42;

      const keyLight = ctx.createRadialGradient(headX - 120, headY - 80, 50, headX, headY, 500);
      keyLight.addColorStop(0, '#e8beac');
      keyLight.addColorStop(0.35, '#c98e79');
      keyLight.addColorStop(0.7, '#8f5343');
      keyLight.addColorStop(1.0, '#422119');

      ctx.fillStyle = keyLight;
      ctx.beginPath();
      ctx.ellipse(headX, headY, 280, 360, 0, 0, Math.PI * 2);
      ctx.fill();

      const bodyGrad = ctx.createLinearGradient(headX - 400, headY, headX + 400, h);
      bodyGrad.addColorStop(0, '#2b1e22');
      bodyGrad.addColorStop(0.5, '#422822');
      bodyGrad.addColorStop(1.0, '#171114');
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.moveTo(headX - 180, headY + 300);
      ctx.lineTo(headX - 700, h);
      ctx.lineTo(headX + 700, h);
      ctx.lineTo(headX + 180, headY + 300);
      ctx.fill();

      ctx.fillStyle = '#140e0d';
      ctx.beginPath();
      ctx.arc(headX, headY - 120, 310, Math.PI * 0.8, Math.PI * 2.2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(120, 180, 255, 0.4)';
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.arc(headX + 20, headY, 285, Math.PI * 1.6, Math.PI * 2.1);
      ctx.stroke();

    } else if (this.syntheticPreset === 'cyberpunk') {
      ctx.fillStyle = '#05070f';
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < 35; i++) {
        const bx = i * 115;
        const bw = 90 + (i % 5) * 15;
        const bh = 800 + ((i * 127) % 1000);
        ctx.fillStyle = '#0b0f1a';
        ctx.fillRect(bx, h - bh, bw, bh);

        ctx.fillStyle = (i % 2 === 0) ? 'rgba(0, 240, 255, 0.3)' : 'rgba(255, 0, 128, 0.3)';
        for (let wy = h - bh + 40; wy < h - 100; wy += 35) {
          if ((wy + i * 20) % 70 === 0) {
            ctx.fillRect(bx + 15, wy, bw - 30, 12);
          }
        }
      }

      const neonX = w * 0.45;
      const neonY = h * 0.35 + Math.sin(t * 2) * 10;
      ctx.shadowColor = '#00f0ff';
      ctx.shadowBlur = 45;
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 120px sans-serif';
      ctx.fillText('EASYCOLOR 4K', neonX - 350, neonY);

      ctx.shadowColor = '#ff007f';
      ctx.shadowBlur = 40;
      ctx.fillStyle = '#ff3399';
      ctx.font = 'bold 64px sans-serif';
      ctx.fillText('10-BIT 60FPS WebGPU ENGINE', neonX - 320, neonY + 90);
      ctx.shadowBlur = 0;

      const streetGrad = ctx.createLinearGradient(0, h * 0.75, 0, h);
      streetGrad.addColorStop(0, '#0a0d18');
      streetGrad.addColorStop(1, '#030408');
      ctx.fillStyle = streetGrad;
      ctx.fillRect(0, h * 0.75, w, h * 0.25);

      ctx.fillStyle = 'rgba(0, 240, 255, 0.25)';
      ctx.fillRect(neonX - 300, h * 0.78, 600, h * 0.22);
      ctx.fillStyle = 'rgba(255, 0, 128, 0.2)';
      ctx.fillRect(neonX - 200, h * 0.82, 450, h * 0.18);

    } else if (this.syntheticPreset === 'arri-log-c') {
      const flatGrad = ctx.createLinearGradient(0, 0, w, h);
      flatGrad.addColorStop(0, '#595d63');
      flatGrad.addColorStop(0.5, '#686d73');
      flatGrad.addColorStop(1.0, '#53565b');
      ctx.fillStyle = flatGrad;
      ctx.fillRect(0, 0, w, h);

      const startX = w * 0.2;
      const startY = h * 0.25;
      const patchW = 120;
      const patchH = 120;
      const gap = 15;

      const macbethColors = [
        ['#73594d', '#c29682', '#627a9d', '#576c43', '#8580b1', '#67b8a5'],
        ['#df8742', '#4f55a0', '#c85d6d', '#5d3c58', '#9cb843', '#e0a32e'],
        ['#2c3f87', '#4da149', '#b4353d', '#e5c42b', '#bd4d88', '#2483a1'],
        ['#ffffff', '#c8c8c8', '#999999', '#666666', '#3b3b3b', '#1a1a1a']
      ];

      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 6; c++) {
          ctx.fillStyle = macbethColors[r][c];
          ctx.fillRect(startX + c * (patchW + gap), startY + r * (patchH + gap), patchW, patchH);
        }
      }

      ctx.fillStyle = '#8f949c';
      ctx.font = 'bold 44px monospace';
      ctx.fillText('ARRI Log-C RAW FLAT PROFILE // EI 800 5600K', startX, startY - 30);
    }

    return this.syntheticCanvas;
  }

  drawPineTree(ctx, x, y, height, width) {
    ctx.beginPath();
    ctx.moveTo(x, y - height);
    ctx.lineTo(x + width * 0.5, y);
    ctx.lineTo(x - width * 0.5, y);
    ctx.closePath();
    ctx.fill();
  }

  getActiveSource() {
    if (this.mediaType === 'video' || this.mediaType === 'live-camera') {
      return this.video;
    } else if (this.mediaType === 'webcodecs') {
      if (this.isPlaying) {
        this.currentTime += 0.016;
        if (this.currentTime > this.duration) this.currentTime = 0;
        this.onTimeUpdate(this.currentTime, this.duration);
      }
      return this.webcodecs.getFrameAtTime(this.currentTime) || this.syntheticCanvas;
    } else if (this.mediaType === 'image') {
      return this.currentImage;
    } else {
      return this.renderSyntheticFrame();
    }
  }

  formatTimecode(seconds, fps = 60) {
    if (this.mediaType === 'live-camera') {
      return 'LIVE UVC CAM';
    }
    const totalFrames = Math.floor(seconds * fps);
    const ff = totalFrames % fps;
    const totalSecs = Math.floor(seconds);
    const ss = totalSecs % 60;
    const mm = Math.floor(totalSecs / 60) % 60;
    const hh = Math.floor(totalSecs / 3600);

    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
  }
}
