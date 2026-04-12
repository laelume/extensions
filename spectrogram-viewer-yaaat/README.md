# Spectrogram Viewer
### Base layer from YAAAT (Yet Another Audio Annotation Tool)

Lightweight spectrogram viewer for Vodium/VSCode designed for quick audio inspection. Great for bioacoustic and AI/ML workflows. Click to view, seek, and navigate between files. 


<!-- ![Demo](img/demo.png) -->
![Demo]("https://github.com/laelume/extensions/tree/main/spectrogram-viewer-yaaat/img.demo.png")


## Features

- Instant spectrogram view on file navigation
- Operates directly inside of Codium/VSCode editor
- Click anywhere to seek audio playback
- Navigate between files
- Adjustable FFT parameters
- Hover to inspect timestamps
- Horizontal scrolling for long audio

## Use Cases

- Bioacoustics (bird calls, wildlife analysis)
- Audio dataset labeling (AI/ML workflows)
- Debugging audio pipelines
- Signal processing experiments

## Supported formats

`.wav` (under development)

## Quick Start

1. Install the extension  
2. Install Python dependencies:

```bash
pip install matplotlib numpy
```

## Requirements

Python 3 with matplotlib, and numpy. The extension automatically tries `python3` then `python` on your PATH, so as long as these packages are installed in whichever Python is on your PATH you're good. If you use a virtualenv or conda environment, point the `spectrogramViewer.pythonPath` setting at that interpreter.

### macOS

Python 3 ships with macOS 12.3+. If you're on an older version or prefer Homebrew:

```bash
brew install python
pip3 install matplotlib numpy
```

### Linux

```bash
sudo apt install python3 python3-pip   # Debian/Ubuntu
pip3 install matplotlib numpy
```

### Windows

Download and install Python 3 from [python.org](https://www.python.org/downloads/windows/). During installation, check **"Add Python to PATH"**.

Then in a terminal:

```bash
pip install matplotlib numpy
```

For multiple Python installs (e.g. via conda or a virtualenv), set full path to the appropriate interpreter in Settings:

```json
"spectrogramViewer.pythonPath": "C:\\Users\\yourname\\miniconda3\\envs\\some-env\\python.exe"
```

## Installation

### From source

```bash
git clone <this repo>
cd spectrogram-viewer
npm install
npm run compile
```

Then in Codium / VSCode:

1. Open the Command Palette (`Ctrl+Shift+P`)
2. Run **"Extensions: Install from VSIX…"** — or press `F5` in the repo to launch an Extension Development Host.

### Packaging as a `.vsix`

```bash
npm install -g @vscode/vsce
vsce package
```

## Settings (Initial)

| Setting | Default | Description |
|---|---|---|
| `spectrogramViewer.pythonPath` | `python3` | Path to Python executable |
| `spectrogramViewer.nMels` | `128` | Number of mel bands |
| `spectrogramViewer.fftSize` | `2048` | FFT window size |
| `spectrogramViewer.hopLength` | `512` | Hop length between frames |
| `spectrogramViewer.colorMap` | `magma` | Color map (`magma`, `viridis`, `inferno`, `plasma`, `gray`) |
| `spectrogramViewer.maxDuration` | `600` | Max seconds to render (clips long files) |
| `spectrogramViewer.dpi` | `150` | Image DPI |

## Usage

- **Single-click** any supported audio file in the Explorer → spectrogram opens in a tab.
- **Click anywhere on the spectrogram** to seek to that time position. 
- **Hover over the spectrogram** to see the timestamp under the cursor.
- Use the **audio player bar** at the bottom for normal playback controls.
- **Left/Right** buttons at the top of the viewing window navigate between files. 
- Spectrogram viewing **parameters** can be adjusted in the left-hand column. 
- Supports **horizontal scrolling**

## TODO / WIP
- Add bounding boxes and support for export to csv / json. 
- Implement with BirdNET (or swappable model) to auto-display classification results. 

## CONTACT
This project is under active development by me! If you'd like to contribute, want to collaborate, or have a feature request, please contact me to let me know! 

## License 

MIT License
Copyright (c) 2026 laelume aka Ashlae Blum'e

Please cite this work if you reuse it. 
 
## AI Statement

This extension was packaged into typescript with the assistance of AI. It is based on the YAAAT audio annotation tool for bioacoustics analysis, and is intended as a complementary extension to that workflow. Currently under extensive development. Stay tuned! (You can tune a piano but you can't tuna fish.)