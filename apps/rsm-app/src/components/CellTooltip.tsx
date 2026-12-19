import React from 'react';
import type {AppPalette} from '@/theme/useAppTheme';
import type {AnchorRect} from '@/util/tooltipPosition';

/**
 * 原生端占位实现：移动端表格单元格走「点击弹窗」（TextPopover），不使用悬停浮窗。
 * 保留本文件是为了让 `@/components/CellTooltip` 的导入在两端都能解析
 * （Web 端会优先命中 CellTooltip.web.tsx）。
 */
export default function CellTooltip(_props: {
    text: string;
    anchor: AnchorRect;
    colors: AppPalette;
}): React.ReactElement | null {
    return null;
}
