/**
 * 表格单元格悬停浮窗的定位计算（纯函数，不依赖 DOM / React，便于单测）。
 *
 * 浮窗必须用 fixed 定位挂到 document.body 上：
 * - 放在单元格内部（absolute）时，宽度会被「包含块宽度 - left」限制，
 *   长文本只能按一个字符一行竖排，还会压住单元格本身；
 * - 挂在 body 上则完全不受列宽与祖先 overflow 裁剪影响。
 */

/** 触发浮窗的单元格在视口中的位置（getBoundingClientRect） */
export interface AnchorRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface Viewport {
    width: number;
    height: number;
}

export interface TooltipPlacement {
    /** 水平：优先左对齐到单元格左边；右侧放不下时改为右对齐到单元格右边 */
    left?: number;
    right?: number;
    /** 垂直：优先放在单元格上方；上方空间不足时放到下方。始终与单元格保持 gap，不遮挡单元格 */
    top?: number;
    bottom?: number;
    /** 浮窗最大宽度（已按视口宽度收敛） */
    maxWidth: number;
}

export const TOOLTIP_MAX_WIDTH = 420;
export const TOOLTIP_GAP = 6;
export const TOOLTIP_MARGIN = 8;
/** 浮窗最小高度的保守估计，用于判断上方是否放得下 */
const MIN_TOOLTIP_HEIGHT = 40;

export function computeTooltipPlacement(
    anchor: AnchorRect,
    viewport: Viewport,
    opts: {maxWidth?: number; gap?: number; margin?: number} = {},
): TooltipPlacement {
    const gap = opts.gap ?? TOOLTIP_GAP;
    const margin = opts.margin ?? TOOLTIP_MARGIN;
    const maxWidth = Math.max(
        120,
        Math.min(opts.maxWidth ?? TOOLTIP_MAX_WIDTH, viewport.width - margin * 2),
    );

    const placement: TooltipPlacement = {maxWidth};

    // 水平：左对齐优先，右侧放不下就右对齐（fixed 定位下 right 是距视口右边缘的距离）
    if (anchor.left + maxWidth <= viewport.width - margin) {
        placement.left = Math.max(margin, anchor.left);
    } else {
        placement.right = Math.max(margin, viewport.width - anchor.right);
    }

    // 垂直：默认放在单元格上方，不遮挡单元格本身；上方放不下且下方更宽裕时改放下方
    const spaceAbove = anchor.top - gap - margin;
    const spaceBelow = viewport.height - anchor.bottom - gap - margin;
    if (spaceAbove >= MIN_TOOLTIP_HEIGHT || spaceAbove >= spaceBelow) {
        placement.bottom = Math.max(margin, viewport.height - anchor.top + gap);
    } else {
        placement.top = anchor.bottom + gap;
    }

    return placement;
}
