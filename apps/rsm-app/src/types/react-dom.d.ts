/**
 * react-dom 未安装类型声明（项目只装了 @types/react）。
 * 这里只声明 Web 端浮窗用到的 createPortal，避免为一个小用法引入 @types/react-dom。
 * 若后续安装了 @types/react-dom，请删除本文件。
 */
declare module 'react-dom' {
    import type {ReactNode, ReactPortal} from 'react';

    export function createPortal(children: ReactNode, container: Element | DocumentFragment): ReactPortal;
}
