import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

export async function openBrowser() {

  const options = { headless: true };
  const paths = [
    process.env.HUB_CHROMIUM, chromium.executablePath(),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];

  for (const path of paths) {
    if (!path) {
      continue;
    }

    if (existsSync(path)) {
      options.executablePath = path;
      break;
    }
  }

  return chromium.launch(options);
}

export function pasteImage(element, bLarge = false) {

  const transfer = new DataTransfer();
  const canvas = document.createElement('canvas');
  canvas.width = bLarge ? 580 : 48;
  canvas.height = bLarge ? 320 : 32;
  const paint = canvas.getContext('2d');
  paint.fillStyle = '#12816d';
  paint.fillRect(0, 0, canvas.width, canvas.height);
  if (bLarge) {
    const pixels = paint.createImageData(canvas.width, canvas.height);

    for (let index = 0; index < pixels.data.length; index += 4) {
      pixels.data[index] = Math.random() * 80;
      pixels.data[index + 1] = 110 + (Math.random() * 90);
      pixels.data[index + 2] = 60 + (Math.random() * 60);
      pixels.data[index + 3] = 255;
    }

    paint.putImageData(pixels, 0, 0);
  }

  const binary = atob(canvas.toDataURL('image/png').split(',')[1]);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  transfer.items.add(new File([bytes], 'paste.png', { type: 'image/png' }));
  element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
}
