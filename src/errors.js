// One place that turns a failure into something a person can act on.

import { DownloadError } from './downloader.js';
import { isWindowClosed } from './whatsapp.js';
import * as M from './messages.js';

export function messageForError(err) {
  if (err instanceof DownloadError) {
    switch (err.code) {
      case 'unsupported_platform':
        return M.unsupportedPlatform();
      case 'too_large':
        return M.tooLarge();
      case 'blocked':
        return M.blocked();
      case 'private':
        return M.privateVideo();
      case 'unavailable':
        return M.unavailable();
      case 'unsupported':
        return M.noVideoFound();
      case 'format':
        return M.formatUnsupported();
      case 'disabled':
        return M.downloadOff();
      default:
        return M.downloadFailed();
    }
  }
  if (isWindowClosed(err)) return M.windowClosed();
  return M.downloadFailed();
}
