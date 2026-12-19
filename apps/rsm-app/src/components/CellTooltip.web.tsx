import React from 'react';
import {createPortal} from 'react-dom';
import {Text, View} from 'react-native';
import type {AppPalette} from '@/theme/useAppTheme';
import {computeTooltipPlacement, type AnchorRect} from '@/util/tooltipPosition';

/**
 * Web 端表格单元格悬停浮窗。
 *
 * 用 portal 挂到 document.body 并以 fixed 定位：
 * - 不再受单元格宽度限制（原来在单元格内 absolute，长文本会竖排成一列）；
 * - 不再被表格外层的横向滚动容器裁剪；
 * - 定位由 computeTooltipPlacement 计算：默认在单元格上方，放不下时改放下方，
 *   始终与单元格留出间距，不会压住单元格内容。
 */
export default function CellTooltip({text, anchor, colors}: {
    text: string;
    anchor: AnchorRect;
    colors: AppPalette;
}): React.ReactElement | null {
    if (typeof document === 'undefined' || typeof window === 'undefined') return null;

    const placement = computeTooltipPlacement(anchor, {
        width: window.innerWidth,
        height: window.innerHeight,
    });

    return createPortal(
        <View
            pointerEvents="none"
            style={{
                // RN 类型只声明 absolute/relative/static，Web 端 fixed 需要断言
                position: 'fixed',
                left: placement.left,
                right: placement.right,
                top: placement.top,
                bottom: placement.bottom,
                zIndex: 9999,
                maxWidth: placement.maxWidth,
                backgroundColor: colors.codeBackground,
                borderColor: colors.borderStrong,
                borderWidth: 1,
                borderRadius: 6,
                paddingHorizontal: 8,
                paddingVertical: 5,
            } as any}
        >
            <Text style={{fontSize: 11, lineHeight: 15, color: colors.codeText}}>{text}</Text>
        </View>,
        document.body,
    );
}
