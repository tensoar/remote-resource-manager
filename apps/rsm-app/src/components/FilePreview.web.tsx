import React from "react";
import {View} from "react-native";
import FileViewer from "@file-viewer/react";
import standardRenderers, {mergeFullAssetOptions} from "@file-viewer/preset-standard";
import {binaryRenderer} from "@file-viewer/renderer-binary";

/**
 * Web 端文件预览：standard 预设 + Binary Inspector（exe/dll/elf 等）。
 * 通过 mergeFullAssetOptions 显式注入 public/file-viewer 下的
 * PDF/Office/Archive 等 Worker/WASM 资源地址。
 */
const preset = {
    ...standardRenderers,
    renderers: [...standardRenderers.renderers, binaryRenderer],
};

const OPTIONS = mergeFullAssetOptions(
    {
        preset,
        theme: 'light',
        toolbar: {position: 'bottom-right'},
    } as any,
    '/file-viewer/',
);

export default function FilePreview({url, name}: {url: string; name: string}) {
    return (
        <View style={{width: '100%', height: 560, minHeight: 420}}>
            <FileViewer url={url} name={name} options={OPTIONS} />
        </View>
    );
}
