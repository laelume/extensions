import * as vscode from 'vscode';
import { SpectrogramEditorProvider } from './spectrogramEditor';
import { checkPython } from './renderer';

export async function activate(context: vscode.ExtensionContext) {
  // Check Python availability on activation and warn early
  const ok = await checkPython();
  if (!ok) {
    vscode.window.showWarningMessage(
      'Spectrogram Viewer: Python 3 with librosa was not found. ' +
      'Install it with: pip install librosa matplotlib numpy. ' +
      'You can also set a custom Python path in settings (spectrogramViewer.pythonPath).',
      'Open Settings'
    ).then(action => {
      if (action === 'Open Settings') {
        vscode.commands.executeCommand(
          'workbench.action.openSettings',
          'spectrogramViewer.pythonPath'
        );
      }
    });
  }

  context.subscriptions.push(SpectrogramEditorProvider.register(context));
}

export function deactivate() {}
