<script setup lang="ts">
import { onMounted } from "vue";
import { useRouter } from "vue-router";
import { api } from "@/api";

// 微信 OAuth 一键登录（确认结论：不强制自建注册）
// 小程序/APP 内用 wx.login 拿 code；H5 用微信网页授权 code
const router = useRouter();

async function loginWithCode(code: string) {
  const { data } = await api.wechatLogin(code);
  localStorage.setItem("lm_token", data.access_token);
  localStorage.setItem("lm_user_id", String(data.user_id));
  router.replace("/");
}

// 开发环境兜底：绕过微信 OAuth 直接进入地图（本地自测用）
async function devLogin() {
  const { data } = await api.devLogin();
  localStorage.setItem("lm_token", data.access_token);
  localStorage.setItem("lm_user_id", String(data.user_id));
  router.replace("/");
}

// 微信网页授权：跳转微信 OAuth 授权页（逻辑放脚本作用域，模板内不引用全局 window）
function wechatLogin() {
  window.location.href = "/auth/wechat/authorize";
}

onMounted(() => {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  if (code) loginWithCode(code);
});
</script>

<template>
  <div class="login">
    <h1>路线备注</h1>
    <p>标注你的骑行 / 徒步路线，分享给朋友</p>
    <!-- 微信内打开时展示的授权按钮；APP 内由原生层直接拿 code 调 loginWithCode -->
    <button @click="wechatLogin">微信一键登录</button>
    <!-- 仅本地开发自测：绕过微信直接进地图 -->
    <button class="dev" @click="devLogin">开发登录（绕过微信）</button>
  </div>
</template>

<style scoped>
.login { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 12px; }
button { padding: 10px 24px; border: none; border-radius: 8px; background: #07c160; color: #fff; font-size: 16px; }
button.dev { background: #555; }
</style>
