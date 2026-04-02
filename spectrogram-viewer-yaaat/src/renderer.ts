import { execFile } from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';

/**
 * Try each candidate in order and return the first one that. Caches the result for the session.
 */
const PYTHON_CANDIDATES = ['python3', 'python'];
let resolvedPython: string | null = null;

function tryExec(bin: string, args: string[]): Promise<boolean> {
  return new Promise(resolve => {
    execFile(bin, args, { timeout: 10000 }, (err) => resolve(!err));
  });
}

async function resolvePython(override: string): Promise<string> {
  if (override) { return override; }
  if (resolvedPython) { return resolvedPython; }

  for (const candidate of PYTHON_CANDIDATES) {
    if (await tryExec(candidate, ['-c', 'import scipy, matplotlib, numpy'])) {
      resolvedPython = candidate;
      return candidate;
    }
  }
  throw new Error(
    'Could not find a Python installation with librosa.\n' +
    'Tried: ' + PYTHON_CANDIDATES.join(', ') + '\n\n' +
    'Install the dependencies with:\n  pip install matplotlib numpy\n\n' +
    'Or set a custom path in settings: spectrogramViewer.pythonPath'
  );
}

function invoke(pythonPath: string, args: string[], maxBuffer: number): Promise<string> {
  return new Promise((resolve, reject) => {
    // execFile(pythonPath, args, { maxBuffer }, (err, stdout, stderr) => {
    execFile(pythonPath, args, { maxBuffer, env: process.env }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr.trim() || err.message));
      } else {
        const result = stdout.trim();
        if (!result) {
          reject(new Error('Python script produced no output.\n' + stderr.trim()));
        } else {
          resolve(result);
        }
      }
    });
  });
}

export interface SpectrogramParams {
  nMels:       number;
  fftSize:     number;
  hopLength:   number;
  colorMap:    string;
  maxDuration: number;
  dpi:         number;
  window:      string;
  kaiserBeta:  number;
}

export function getDefaultParams(): SpectrogramParams {
  const cfg = vscode.workspace.getConfiguration('spectrogramViewer');
  return {
    nMels:       cfg.get<number>('nMels', 128),
    fftSize:     cfg.get<number>('fftSize', 2048),
    hopLength:   cfg.get<number>('hopLength', 512),
    colorMap:    cfg.get<string>('colorMap', 'magma'),
    maxDuration: cfg.get<number>('maxDuration', 0),
    dpi:         cfg.get<number>('dpi', 100),
    window:      cfg.get<string>('windowFunction', 'hann'),
    kaiserBeta:  cfg.get<number>('kaiserBeta', 14),
  };
}

export async function renderSpectrogram(audioPath: string, params?: SpectrogramParams): Promise<{ png: string; viewportPx: number }> {
  const cfg    = vscode.workspace.getConfiguration('spectrogramViewer');
  const pythonPath = cfg.get<string>('pythonPath', '');
  const p      = params ?? getDefaultParams();
  const python = await resolvePython(pythonPath);
  const script = path.join(__dirname, '..', 'scripts', 'spectrogram.py');

  const args = [
    script,
    audioPath,
    '--n-mels',       String(p.nMels),
    '--n-fft',        String(p.fftSize),
    '--hop-length',   String(p.hopLength),
    '--colormap',     p.colorMap,
    '--max-duration', String(p.maxDuration),
    '--dpi',          String(p.dpi),
    '--window',       p.window,
    '--kaiser-beta',  String(p.kaiserBeta),
  ];

  console.log('spectrogram params:', JSON.stringify(p));


  const raw = await invoke(python, args, 100 * 1024 * 1024);
  const lines = raw.split('\n');
  return { png: lines[0], viewportPx: parseInt(lines[1] || '0') };
}

/**
 * Called on activation. Returns true if a working Python+librosa was found.
 */
export async function checkPython(): Promise<boolean> {
  const pythonPath = vscode.workspace.getConfiguration('spectrogramViewer').get<string>('pythonPath', '');
  try {
    await resolvePython(pythonPath);
    return true;
  } catch {
    return false;
  }
}