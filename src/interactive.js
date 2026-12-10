// Tappable messages. WhatsApp shows quick replies and lists only when the
// message is built as an interactive message, so both the game and the menu use
// that shape here. The typed commands stay as the fallback: if a phone does not
// render the buttons, everything still works by typing.

import { readFileSync } from 'node:fs';

export const QUICK_REPLY_LIMIT = 10;

export function readMedia(mediaPath) {
  return readFileSync(mediaPath);
}

// Four tappable character names under the character image.
export function guessContent({ imagePath, question, options, footer }) {
  return {
    interactive: {
      header: { image: readMedia(imagePath) },
      body: question,
      footer,
      nativeFlow: {
        buttons: options.slice(0, QUICK_REPLY_LIMIT).map((option, index) => ({
          type: 'quick_reply',
          id: `guess:${index + 1}`,
          text: option.name,
        })),
      },
    },
  };
}

// The menu: his video header stays, and the commands become one tappable list
// button so a tap runs the command.
export function menuContent({ videoPath, menuText, rows, footer, title = 'KIN TON' }) {
  const content = {
    interactive: {
      body: menuText,
      footer,
      nativeFlow: {
        buttons: [
          {
            type: 'single_select',
            title: 'الأوامر',
            sections: [{ title, rows }],
          },
        ],
      },
    },
  };
  if (videoPath) content.interactive.header = { video: readMedia(videoPath) };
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
