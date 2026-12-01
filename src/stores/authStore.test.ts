import { beforeEach, describe, expect, it } from "vitest";
import { useAuthStore } from "./authStore";

describe("authStore 账号密码注册与登录流转", () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: null,
      checked: false,
      submitting: false,
      pending2Fa: null,
    });
  });

  it("支持注册、登出与再次登录校验", async () => {
    const email = `user_${Date.now()}@example.com`;
    const registered = await useAuthStore
      .getState()
      .register({ email, password: "pass1234" });
    expect(registered.user?.email).toBe(email);
    expect(useAuthStore.getState().user?.email).toBe(email);

    await useAuthStore.getState().logout();
    expect(useAuthStore.getState().user).toBeNull();

    await expect(
      useAuthStore.getState().login({ email, password: "wrongpass" }),
    ).rejects.toThrow("邮箱或密码错误");

    const logged = await useAuthStore
      .getState()
      .login({ email, password: "pass1234" });
    expect(logged.user?.id).toBe(registered.user?.id);
    expect(useAuthStore.getState().user?.id).toBe(registered.user?.id);
  });
});
