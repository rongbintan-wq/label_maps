import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const amapSecurityCode = env.VITE_AMAP_SECURITY_CODE ?? "";
  const amapKey = env.VITE_AMAP_KEY ?? "";
  return {
    plugins: [
      vue(),
      {
        name: "label-maps-html-env-inject",
        transformIndexHtml(html) {
          // 在 SDK 脚本加载前注入正确的高德安全码与 Key（避免 0 字节瓦片/防盗链）
          let out = html.replace(
            /__AMAP_SECURITY_CODE__/g,
            JSON.stringify(amapSecurityCode).slice(1, -1),
          );
          out = out.replace(/__AMAP_KEY__/g, JSON.stringify(amapKey).slice(1, -1));
          return out;
        },
      },
    ],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      port: 5173,
      proxy: {
        // 本机开发代理到 FastAPI（Windows 测试环境；8002 为僵尸进程，活动后端在 8003）
        "/api": "http://localhost:8005",
        "/auth": "http://localhost:8005",
        // 上传图片静态回显（后端 app.mount("/uploads", StaticFiles(...))）
        "/uploads": "http://localhost:8005",
        // 注意：必须用正则精确匹配 /s/{token}，不能用 "/s" 前缀（会误伤 /src、/static 等源码路径）
        "^/s/.+": { target: "http://localhost:8005", changeOrigin: true },
      },
    },
  };
});
