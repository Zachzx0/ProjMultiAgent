import { strict as assert } from 'node:assert';

const baseSelectors = [
  '.brand h1', '.search input', '.search input::placeholder', '.scope b', '.count', '.sort', '.demo',
  '.session .row-name strong', '.session .row-activity', '.session .meta', '.session .runtime',
  '.session .phase', '.session time', '.selected .row-activity time', '.sidebar footer', '.sidebar .workspace',
  '.identity h2', '.identity .path', '.title-row .runtime', '.phase-btn', '.byline', '.byline time',
  '.assistant .markdown', '.user .markdown', '.markdown :not(pre) > code', '.markdown th', '.markdown td',
  '.tool summary', '.compose .cm-content', '.compose .cm-placeholder', '.resume',
];

function renderedColors(root, selectors) {

  const samples = [];

  for (const target of selectors) {
    const [selector, pseudo] = target.split('::');

    for (const element of root.querySelectorAll(selector)) {
      if (!element.getClientRects().length) {
        continue;
      }

      const style = getComputedStyle(element, pseudo ? '::' + pseudo : null);
      let current = element;
      let background = style.backgroundColor;

      while (current) {
        if (background !== 'rgba(0, 0, 0, 0)') {
          break;
        }

        background = getComputedStyle(current).backgroundColor;
        current = current.parentElement;
      }

      samples.push({ target, foreground: style.color, background });
    }
  }

  return { samples, scheme: getComputedStyle(root).colorScheme };
}

function linear(channel) {

  const v = Number(channel) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(color) {

  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
  assert.ok(rgb, '需要不透明的前景和背景 ' + color);
  return (0.2126 * linear(rgb[1])) + (0.7152 * linear(rgb[2])) + (0.0722 * linear(rgb[3]));
}

export async function checkTheme(scope, mode, selectors = baseSelectors) {

  const html = scope.locator('html[data-theme="' + mode + '"]');
  await html.waitFor({ state: 'attached' });
  const { samples, scheme } = await html.evaluate(renderedColors, selectors);
  assert.equal(scheme, mode);
  const checked = new Set();
  let minimum = Infinity;

  for (const { target, foreground, background } of samples) {
    const a = luminance(foreground);
    const b = luminance(background);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    minimum = Math.min(minimum, ratio);
    checked.add(target);
    assert.ok(ratio >= 4.5, [mode, target, foreground, background, ratio.toFixed(2)].join(' '));

    if (['.identity h2', '.brand h1', '.tool summary', '.compose .cm-content', '.search input', '.dialog h2', '.menu button'].includes(target)) {
      assert.equal(b < 0.2, mode === 'dark', target + ' 的背景主题不一致');
    }
  }

  for (const selector of selectors) {
    assert.ok(checked.has(selector), '没有找到可见的 ' + selector);
  }

  console.log(mode, samples.length, 'text samples, minimum contrast', minimum.toFixed(2));
}
