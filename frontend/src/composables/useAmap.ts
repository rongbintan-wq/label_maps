import AMapLoader from "@amap/amap-jsapi-loader";

/**
 * 高德 JS API 2.0 加载器（修复版）
 *
 * 已知问题 & 应对策略：
 *  1) @amap/amap-jsapi-loader@1.0.1 内部有竞态：
 *     - 如果 window.AMap 已存在且 host≠lbs.amap.com，它会先 reject("禁止多种API加载方式混用")，
 *       但随后仍插入 SDK script → Promise 已处于 rejected，即使 SDK 真正加载完成也无法再 resolve。
 *  2) 业务侧单例 _promise 若缓存了上述失败的 Promise，后面所有 useAmap() 都会直接失败。
 *  3) loader 不负责 securityJsCode，依旧通过 window._AMapSecurityConfig 注入。
 *
 * 修复：
 *  a) 调用 loader.load 前，先检测 window.AMap 是否已就绪，是则直接 resolve，避免 loader 报错。
 *  b) 失败时清空外层 _promise，允许下一次调用重新尝试（可配合 UI 刷新按钮）。
 *  c) loader.load 失败后兜底：如果 window.AMap 在短暂等待后出现（script 仍被插入的情况），
 *     把 rejected Promise 修正回来返回 AMap。
 *  d) 新增 reset() 暴露给开发期 HMR / 诊断 UI 使用。
 */
let _promise: Promise<any> | null = null;

export function useAmap(): Promise<any> {
  // (a) AMap 已经就绪则短路（规避 1.0.1 「多种加载方式混用」的先 reject 再插 script 竞态）
  if (typeof (window as any).AMap !== "undefined") {
    return Promise.resolve((window as any).AMap);
  }
  if (_promise) return _promise;

  // 安全码必须在 loader.load 内部创建 <script src=webapi.amap.com/maps…> 之前注入
  const secCode = (import.meta.env.VITE_AMAP_SECURITY_CODE as string) || "";
  // 安全码为空时跳过（生产环境不允许，但本地开发可按需配置）
  if (secCode) {
    const cfg = (window as any)._AMAPSecurityConfig || {};
    cfg.securityJsCode = secCode;
    (window as any)._AMAPSecurityConfig = cfg;
  }

  const key = (import.meta.env.VITE_AMAP_KEY as string) || "";
  if (!key) {
    const err = new Error("缺少高德 JS API Key：请在 frontend/.env 中配置 VITE_AMAP_KEY");
    return Promise.reject(err);
  }

  _promise = (async () => {
    try {
      const result = await AMapLoader.load({
        key,
        version: "2.0",
        plugins: [
          "AMap.Satellite",
          "AMap.ToolBar",
          "AMap.Marker",
          "AMap.Polygon",
          "AMap.Circle",
          "AMap.MouseTool",
          "AMap.PlaceSearch",
        ],
      });
      // AMapLoader.load 返回值在不同版本里：有时候是 undefined，真正的 AMap 在 window.AMap
      return (window as any).AMap || result;
    } catch (e: any) {
      // (b)(c) loader 竞态兜底：先 reject 但 script 仍可能被插入 → 给 4 秒等 window.AMap 出现
      const msg = e?.message || String(e || "");
      // 典型竞态错误信息（loader 源码内置中文常量）
      const maybeRace = /多种API加载方式|不允许多个版本|前次请求.*失败|USER_/.test(msg);
      if (maybeRace) {
        const raceWin = await new Promise<any>((resolve) => {
          const deadline = Date.now() + 4000;
          const tick = () => {
            if (typeof (window as any).AMap !== "undefined") return resolve((window as any).AMap);
            if (Date.now() > deadline) return resolve(null);
            setTimeout(tick, 120);
          };
          tick();
        });
        if (raceWin) return raceWin;
      }
      // 失败后清空外层缓存，下一次调用可重试（避免永远挂死）
      _promise = null;
      throw e;
    }
  })();
  return _promise;
}

/**
 * 强制重置（清除 loader 内部 g 状态缓存 + 外层 _promise），诊断/刷新 UI 用。
 */
export function resetAmapLoader(): void {
  try {
    (AMapLoader as any).reset && (AMapLoader as any).reset();
  } catch {
    // 旧版 loader 可能不暴露 reset
  }
  _promise = null;
}
