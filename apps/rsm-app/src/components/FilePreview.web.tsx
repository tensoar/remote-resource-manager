import {useEffect, useMemo, useRef} from "react";
import {View} from "react-native";
import FileViewer from "@file-viewer/react";
import standardRenderers, {mergeFullAssetOptions} from "@file-viewer/preset-standard";
import {binaryRenderer} from "@file-viewer/renderer-binary";
import {useAppTheme} from "@/theme/useAppTheme";

/**
 * Web 端文件预览：standard 预设 + Binary Inspector（exe/dll/elf 等）。
 * 通过 mergeFullAssetOptions 显式注入 public/file-viewer 下的
 * PDF/Office/Archive 等 Worker/WASM 资源地址。
 */
const preset = {
    ...standardRenderers,
    renderers: [...standardRenderers.renderers, binaryRenderer],
};

/**
 * 预览器样式补丁（只隐藏一个空元素，不改库的行为）：
 * 文本渲染器给 .code-format-status 显式写了 display:inline-flex，
 * 会盖掉 hidden 属性（浏览器默认的 [hidden]{display:none}），
 * 于是「未格式化」状态下它仍被渲染成一个空的圆角胶囊 —— 就是「行数」左边那个莫名的圆圈。
 * 预览器默认用 open shadow root 做样式隔离，所以补丁必须注入到它自己的渲染根里。
 */
const VIEWER_PATCH_CSS = `
.code-format-status[hidden], .code-format-status:empty { display: none !important; }
.code-format-toggle[hidden] { display: none !important; }
`;

const PATCH_ATTR = 'data-rsm-viewer-patch';

/** 把补丁样式注入预览器的渲染根（shadow root 或容器本身） */
function useViewerStylePatch(deps: unknown[]) {
    const hostRef = useRef<View>(null);

    useEffect(() => {
        const host = hostRef.current as unknown as HTMLElement | null;
        if (!host) return;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const inject = (): boolean => {
            const container = host.querySelector(':scope > div') as HTMLElement | null;
            const root: ShadowRoot | HTMLElement | null = container?.shadowRoot ?? container ?? host;
            if (!root) return false;
            if (root.querySelector(`style[${PATCH_ATTR}]`)) return true;
            const style = document.createElement('style');
            style.setAttribute(PATCH_ATTR, 'true');
            style.textContent = VIEWER_PATCH_CSS;
            root.appendChild(style);
            return true;
        };

        // 预览器在子组件的 effect 里挂载，父 effect 执行时通常已就绪；万一没赶上则下一帧重试
        if (!inject()) timer = setTimeout(inject, 0);
        return () => {
            if (timer) clearTimeout(timer);
        };
        // 幂等：换文件 / 换主题时再确认一次，防止预览器重建渲染根把补丁清掉
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);

    return hostRef;
}

export default function FilePreview({url, name}: {url: string; name: string}) {
    const {isDark} = useAppTheme();
    // 预览器只认 light / dark；应用的「跟随系统」在这里先解析成确定值，保证两边一致
    const theme = isDark ? 'dark' : 'light';

    /**
     * 主题切换必须生成新的 options 对象：
     * FileViewer 只在 options 引用变化时调用 controller.update()，
     * 由它同步 data-viewer-theme 并按新主题重绘内容（同时恢复滚动/缩放等视图状态）。
     *
     * 工具栏必须用停靠位置（top），不能用 bottom-right：
     * bottom-right 在库内部是 position:absolute 的悬浮条，会直接盖住正文最后几行
     * （搜索框展开时尤其明显）。top 是常规文档流，占据自身高度，不遮挡内容。
     */
    const options = useMemo(() => mergeFullAssetOptions(
        {
            preset,
            theme,
            toolbar: {position: 'top'},
        } as any,
        '/file-viewer/',
    ), [theme]);

    const hostRef = useViewerStylePatch([options, url, name]);

    return (
        <View ref={hostRef} style={{width: '100%', height: 560, minHeight: 420}}>
            <FileViewer url={url} name={name} options={options} />
        </View>
    );
}
