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
      {
        name: "label-maps-css-preload",
        transformIndexHtml: {
          order: "post",
          handler(html, ctx) {
            const bundle = ctx.bundle || {};
            const keys = Object.keys(bundle);
            const cssLinks = keys
              .filter((k) => k.endsWith(".css"))
              .map((k) => `    <link rel="preload" href="/${k}" as="style" />`);
            const jsLinks = keys
              .filter((k) => k.endsWith(".js") && k.includes("index-"))
              .map((k) => `    <link rel="modulepreload" href="/${k}" />`);
            const all = [...jsLinks, ...cssLinks].join("\n");
            if (all) {
              return html.replace("</head>", `${all}\n  </head>`);
            }
            return html;
          },
        },
      },
    ],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      port: 5173,
      proxy: {
        "/api": "http://localhost:8005",
        "/auth": "http://localhost:8005",
        "/uploads": "http://localhost:8005",
        "^/s/.+": { target: "http://localhost:8005", changeOrigin: true },
      },
    },
  };
});
