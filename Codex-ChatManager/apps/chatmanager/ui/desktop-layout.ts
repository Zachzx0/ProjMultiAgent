import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

const overlay = z.object({
  x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(),
});

// 输入框可以悬浮在底边上方。按视口到遮挡区域上沿的距离避让，不能只取输入框高度。
function bottomOverlap(items: unknown[], width: number, height: number) {

  let reserved = 0;

  for (const item of items) {
    const rect = overlay.safeParse(item);

    if (!rect.success) {
      continue;
    }

    const { x, y, width: w, height: h } = rect.data;

    if (x >= width || x + w <= 0) {
      continue;
    }

    if (y >= height || y + h <= 0) {
      continue;
    }

    reserved = Math.max(reserved, Math.ceil(height - y) + 8);
  }

  return reserved;
}

export function desktopBottom(context: McpUiHostContext, width: number, height: number) {

  let bottom = 0;

  if (context.safeAreaInsets) {
    bottom = Math.max(0, context.safeAreaInsets.bottom);
  }

  if (context.displayMode !== 'inline') {
    const rectangles = context['openai/occludingRects'];

    if (Array.isArray(rectangles)) {
      bottom = Math.max(bottom, bottomOverlap(rectangles, width, height));
    } else if (context.displayMode === 'fullscreen') {
      // 旧宿主未提供边界时为单行输入框留位。明确返回空数组表示没有遮挡。
      bottom = Math.max(bottom, 78);
    }
  }

  return Math.min(bottom, height);
}

export function nextDisplay(context: McpUiHostContext): string {

  const modes = context.availableDisplayModes ?? [];
  let target = '';

  if (context.displayMode === 'fullscreen') {
    if (modes.includes('inline')) {
      target = 'inline';
    }
  } else if (context.displayMode === 'inline') {
    if (modes.includes('fullscreen')) {
      target = 'fullscreen';
    }
  }

  return target;
}

export function inlineHeight(context: McpUiHostContext) {

  let height = 0;

  if (context.displayMode === 'inline') {
    const bounds = context.containerDimensions;
    height = 720;

    if (bounds) {
      if ('height' in bounds) {
        height = 0;
      } else if (bounds.maxHeight) {
        height = Math.min(height, bounds.maxHeight);
      }
    }
  }

  return height;
}
