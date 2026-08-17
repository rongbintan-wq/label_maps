/// <reference types="vite/client" />

// 运行时注入到 window 的全局对象（高德 JS API 与图片预览桥接）
interface Window {
  AMap?: any;
  __showImgPreview?: (...args: any[]) => void;
}
