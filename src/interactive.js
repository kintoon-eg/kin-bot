// Tappable messages. WhatsApp shows quick replies and lists only when the
// message is built as an interactive message, so both the game and the menu use
// that shape here. The typed commands stay as the fallback: if a phone does not
// render the buttons, everything still works by typing.

import { readFileSync } from 'node:fs';

export const QUICK_REPLY_LIMIT = 10;

export function readMedia(mediaPath) {
  return readFileSync(mediaPath);
}

// Four tappable character names under the character image. The names are
// numbered so the card reads like a quiz even before anyone taps.
export function guessContent({ imagePath, title = 'KIN TON', question, options, footer }) {
  return {
    interactive: {
      header: { title, image: readMedia(imagePath) },
      body: question,
      footer,
      nativeFlow: {
        buttons: options.slice(0, QUICK_REPLY_LIMIT).map((option, index) => ({
          type: 'quick_reply',
          id: `guess:${index + 1}`,
          text: `${index + 1}. ${option.name}`,
        })),
      },
    },
  };
}

// The menu: his video header stays, the body carries the branding and the quick
// view, and the commands sit in one tappable list split into sections so it reads
// as a tidy menu instead of a wall of lines.
export function menuContent({
  videoPath,
  title = 'KIN TON',
  body,
  footer,
  sections,
  buttonText = 'افتح الأوامر',
}) {
  const content = {
    interactive: {
      header: { title },
      body,
      footer,
      nativeFlow: {
        buttons: [
          {
            type: 'single_select',
            title: buttonText,
            sections,
          },
        ],
      },
    },
  };
  if (videoPath) content.interactive.header.video = readMedia(videoPath);
  return content;
}

// A plain quick-reply message, used by the self test.
export function quickReplyContent({ body, footer, buttons }) {
  return {
    interactive: {
      body,
      footer,
      nativeFlow: {
        buttons: buttons.slice(0, QUICK_REPLY_LIMIT).map((button) => ({
          type: 'quick_reply',
          id: button.id,
          text: button.text,
        })),
      },
    },
  };
}
