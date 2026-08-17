import { createRouter, createWebHistory } from "vue-router";
import Login from "@/views/Login.vue";
import MapView from "@/views/MapView.vue";
import ShareReadOnly from "@/views/ShareReadOnly.vue";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "map", component: MapView, meta: { auth: true } },
    { path: "/login", name: "login", component: Login },
    // 朋友只读页（免登录）
    { path: "/s/:token", name: "share", component: ShareReadOnly },
  ],
});

// 简易登录守卫（微信 OAuth 后写入 localStorage 的 token）
router.beforeEach((to) => {
  const token = localStorage.getItem("lm_token");
  if (to.meta.auth && !token) return { name: "login" };
  if (to.name === "login" && token) return { name: "map" };
});

export default router;
