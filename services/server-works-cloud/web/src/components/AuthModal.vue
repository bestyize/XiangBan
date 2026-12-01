<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import {
  completeRegistration,
  fetchAuthMethods,
  loginWithCode,
  loginWithPassword,
  sendVerifyCode,
  type AuthMethods,
  type AuthSession,
} from '../lib/accountApi';

const props = defineProps<{
  open: boolean;
  contextHint: string;
  submitLabel: string;
}>();

const emit = defineEmits<{
  close: [];
  success: [session: AuthSession];
}>();

const mode = ref<'code' | 'password'>('code');
const methods = ref<AuthMethods>({ email: true, phone: false });

const identifier = ref('');
const code = ref('');
const password = ref('');

// 新用户首次验证码登录需补齐用户名与密码
const regToken = ref('');
const regUsername = ref('');
const regPassword = ref('');

const loading = ref(false);
const sending = ref(false);
const cooldown = ref(0);
const errMsg = ref('');

let timer: ReturnType<typeof setInterval> | null = null;

watch(
  () => props.open,
  async (val) => {
    if (!val) return;
    errMsg.value = '';
    regToken.value = '';
    methods.value = await fetchAuthMethods();
  },
);

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

function placeholderForCode(): string {
  if (methods.value.email && methods.value.phone) return '输入邮箱或手机号';
  if (methods.value.phone && !methods.value.email) return '输入手机号';
  return '输入邮箱地址';
}

async function handleSendCode() {
  errMsg.value = '';
  if (!identifier.value.trim()) {
    errMsg.value = placeholderForCode();
    return;
  }
  sending.value = true;
  try {
    await sendVerifyCode(identifier.value);
    cooldown.value = 60;
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      cooldown.value -= 1;
      if (cooldown.value <= 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    }, 1000);
  } catch (e) {
    errMsg.value = e instanceof Error ? e.message : '发送验证码失败';
  } finally {
    sending.value = false;
  }
}

async function handleSubmit() {
  errMsg.value = '';
  loading.value = true;
  try {
    if (regToken.value) {
      if (!regUsername.value.trim() || regPassword.value.length < 6) {
        errMsg.value = '请设置用户名和至少 6 位登录密码';
        return;
      }
      const session = await completeRegistration(regToken.value, regUsername.value, regPassword.value);
      emit('success', session);
      return;
    }

    if (mode.value === 'code') {
      if (!identifier.value.trim() || !code.value.trim()) {
        errMsg.value = '请填写账号与 6 位验证码';
        return;
      }
      const res = await loginWithCode(identifier.value, code.value);
      if (res.registrationRequired && res.registrationToken) {
        regToken.value = res.registrationToken;
        return;
      }
      if (res.session) {
        emit('success', res.session);
      }
    } else {
      if (!identifier.value.trim() || !password.value) {
        errMsg.value = '请填写用户名/邮箱/手机号与密码';
        return;
      }
      const session = await loginWithPassword(identifier.value, password.value);
      emit('success', session);
    }
  } catch (e) {
    errMsg.value = e instanceof Error ? e.message : '登录失败，请稍后重试';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="modal-bg" @click.self="emit('close')">
    <div class="auth-card" role="dialog" aria-modal="true" aria-label="登录相伴账号">
      <div class="auth-head">
        <div class="auth-brand">
          <span class="brand-mark-sm">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7z" />
            </svg>
          </span>
          <strong>{{ regToken ? '设置用户名与密码' : '登录相伴账号' }}</strong>
        </div>
        <button type="button" class="ghost-btn" @click="emit('close')">取消</button>
      </div>

      <div v-if="contextHint" class="auth-context">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" />
        </svg>
        <span>{{ contextHint }}</span>
      </div>

      <!-- 新用户注册补全步 -->
      <template v-if="regToken">
        <div class="auth-fields">
          <input
            v-model="regUsername"
            type="text"
            class="flat-input"
            maxlength="20"
            placeholder="设置用户名（注册后不可修改）"
          />
          <input
            v-model="regPassword"
            type="password"
            class="flat-input"
            placeholder="设置登录密码（至少 6 位）"
            @keyup.enter="handleSubmit"
          />
        </div>
      </template>

      <!-- 标准登录双模 -->
      <template v-else>
        <div class="seg-2">
          <button type="button" :aria-pressed="mode === 'code'" @click="mode = 'code'; errMsg = ''">验证码登录</button>
          <button type="button" :aria-pressed="mode === 'password'" @click="mode = 'password'; errMsg = ''">密码登录</button>
        </div>

        <div v-if="mode === 'code'" class="auth-fields">
          <input
            v-model="identifier"
            type="text"
            class="flat-input"
            :placeholder="placeholderForCode()"
          />
          <div class="code-row">
            <input
              v-model="code"
              type="text"
              class="flat-input mono"
              maxlength="6"
              placeholder="6 位验证码"
              @keyup.enter="handleSubmit"
            />
            <button
              type="button"
              class="code-btn"
              :disabled="sending || cooldown > 0"
              @click="handleSendCode"
            >
              {{ cooldown > 0 ? `${cooldown}s` : (sending ? '发送中…' : '获取验证码') }}
            </button>
          </div>
        </div>

        <div v-else class="auth-fields">
          <input
            v-model="identifier"
            type="text"
            class="flat-input"
            placeholder="用户名 / 邮箱 / 手机号"
          />
          <input
            v-model="password"
            type="password"
            class="flat-input"
            placeholder="登录密码"
            @keyup.enter="handleSubmit"
          />
        </div>
      </template>

      <div v-if="errMsg" class="auth-err">{{ errMsg }}</div>

      <button type="button" class="btn-primary full" :disabled="loading" @click="handleSubmit">
        {{ loading ? '验证中…' : (regToken ? '完成注册并继续' : submitLabel) }}
      </button>

      <div class="auth-foot mono">account.xiangban.xyz · 与小伴桌面 / 手机 / 社区账号通用</div>
    </div>
  </div>
</template>

<style scoped>
.modal-bg {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.36); backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 60;
}
.auth-card {
  width: 100%; max-width: 390px; border-radius: 24px;
  background: var(--surface); border: 1px solid var(--line);
  box-shadow: var(--shadow-float); padding: 22px;
  display: flex; flex-direction: column; gap: 15px;
}
.auth-head { display: flex; align-items: center; justify-content: space-between; }
.auth-brand { display: flex; align-items: center; gap: 8px; font-size: 15px; }
.brand-mark-sm {
  width: 24px; height: 24px; border-radius: 7px;
  background: linear-gradient(155deg, var(--accent-hi), var(--accent));
  color: #fff; display: grid; place-items: center;
}
.ghost-btn {
  height: 30px; padding: 0 9px; border-radius: 8px; font-size: 12.5px; color: var(--text-2);
}
.ghost-btn:hover { background: var(--subtle); color: var(--text); }
.auth-context {
  padding: 9px 12px; border-radius: 11px; background: var(--accent-soft); color: var(--accent-ink);
  font-size: 12.5px; font-weight: 500; display: flex; align-items: center; gap: 7px;
}
.seg-2 {
  display: grid; grid-template-columns: 1fr 1fr; padding: 3px; border-radius: 10px;
  background: var(--subtle); gap: 3px;
}
.seg-2 button { height: 30px; border-radius: 8px; font-size: 12.5px; color: var(--text-2); }
.seg-2 button[aria-pressed="true"] {
  background: var(--surface); color: var(--text); font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.auth-fields { display: flex; flex-direction: column; gap: 10px; }
.flat-input {
  width: 100%; height: 38px; padding: 0 12px; border-radius: 11px;
  background: var(--subtle); border: 1px solid transparent; font-size: 13px;
}
.flat-input:focus { border-color: var(--accent); background: var(--surface); outline: none; }
.code-row { display: grid; grid-template-columns: 1fr 104px; gap: 8px; }
.code-btn {
  height: 38px; border-radius: 11px; background: var(--subtle); color: var(--text);
  font-size: 12.5px; font-weight: 500;
}
.code-btn:hover:not(:disabled) { background: var(--hover); }
.code-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.auth-err { font-size: 12px; color: var(--danger); margin-top: -6px; }
.btn-primary.full {
  width: 100%; height: 42px; border-radius: 12px; background: var(--accent);
  color: #fff; font-size: 13.5px; font-weight: 600;
}
.btn-primary.full:hover:not(:disabled) { background: var(--accent-hover); }
.btn-primary.full:disabled { opacity: 0.5; cursor: not-allowed; }
.auth-foot { text-align: center; font-size: 11.5px; color: var(--text-3); }
</style>
