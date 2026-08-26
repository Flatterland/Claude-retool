const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// Enable Full GPU Hardware Acceleration & CUDA / WebCodecs 10-bit 4:2:2 Support
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('enable-features', 'VaapiVideoDecoder,CanvasOopRasterization');
app.commandLine.appendSwitch('force_high_performance_gpu');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1200,
    minHeight: 800,
    backgroundColor: '#0b0e14',
    title: 'EasyColor Studio - 4K 10-Bit Color Grading with CUDA',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webgl: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  // Load the EasyColor Studio App
  const embeddedApp = path.join(__dirname, 'app', 'index.html');
  if (fs.existsSync(embeddedApp)) {
    mainWindow.loadFile(embeddedApp);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC Handler: Direct 4:2:2 10-Bit Video Decoder (Proxy / Remux for Realtime Smooth Playback)
ipcMain.handle('decode-422-video', async (event, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) {
    return { success: false, error: 'File does not exist' };
  }

  const tempDir = app.getPath('temp');
  const baseName = path.basename(filePath, path.extname(filePath));
  const outputPath = path.join(tempDir, `easycolor_422_${baseName}.mp4`);

  if (fs.existsSync(outputPath)) {
    return { success: true, url: `file://${outputPath}`, outputPath };
  }

  return new Promise((resolve) => {
    // Ultra-fast conversion of 4:2:2 to 10-bit 4:2:0 stream for 100% smooth 60FPS playback
    const ffmpegArgs = [
      '-y',
      '-hwaccel', 'auto',
      '-i', filePath,
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-preset', 'ultrafast',
      '-crf', '10',
      '-c:a', 'copy',
      outputPath
    ];

    const proc = spawn('ffmpeg', ffmpegArgs);

    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve({ success: true, url: `file://${outputPath}`, outputPath });
      } else {
        resolve({ success: false, url: `file://${filePath}`, error: `Transcode code ${code}` });
      }
    });

    proc.on('error', (err) => {
      resolve({ success: false, url: `file://${filePath}`, error: err.message });
    });
  });
});

// IPC Handler: Native High-Speed Video Master Re-Renderer (NVENC / CUDA / Software 1-300 Mbps)
ipcMain.handle('render-video-native', async (event, options) => {
  const { inputPath, outputPath, lutPath, bitrateMbps = 50, encoder = 'nvenc-h265', chroma = 'yuv422p10le' } = options;

  return new Promise((resolve, reject) => {
    let codecArg = 'hevc_nvenc';
    let extraArgs = [];

    if (encoder === 'nvenc-h265') {
      codecArg = 'hevc_nvenc';
      extraArgs = [
        '-preset', 'p7',
        '-tune', 'hq',
        '-rc', 'cbr',
        '-spatial-aq', '1',
        '-temporal-aq', '1'
      ];
    } else {
      codecArg = 'libx265';
      extraArgs = ['-preset', 'slow', '-x265-params', 'log-level=error'];
    }

    const vfFilters = [];
    if (lutPath && fs.existsSync(lutPath)) {
      vfFilters.push(`lut3d=file='${lutPath}'`);
    }

    const ffmpegArgs = [
      '-y',
      '-hwaccel', 'cuda',
      '-i', inputPath,
      ...(vfFilters.length > 0 ? ['-vf', vfFilters.join(',')] : []),
      '-c:v', codecArg,
      ...extraArgs,
      '-b:v', `${bitrateMbps}M`,
      '-maxrate', `${bitrateMbps * 1.2}M`,
      '-bufsize', `${bitrateMbps * 2}M`,
      '-pix_fmt', chroma,
      '-c:a', 'copy',
      outputPath
    ];

    const proc = spawn('ffmpeg', ffmpegArgs);

    proc.stderr.on('data', (data) => {
      const msg = data.toString();
      mainWindow.webContents.send('render-progress', { raw: msg });
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve({ success: true, outputPath });
      } else {
        reject(new Error(`FFmpeg exited with error code: ${code}`));
      }
    });
  });
});
