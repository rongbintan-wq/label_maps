import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import router from "./router";
import "./styles/marker.css";

// 高德 JS API 2.0 安全密钥：必须在 AMapLoader.load 之前注入 window._AMapSecurityConfig
// 否则 2021-12 之后申请的 key 会报 10008 / USERKEY_PLAT_NOMATCH，地图无法加载
(window as any)._AMapSecurityConfig = {
  securityJsCode: (import.meta.env.VITE_AMAP_SECURITY_CODE as string) || "",
};

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount("#app");
