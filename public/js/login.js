"use strict";

document.addEventListener("DOMContentLoaded", async () => {
  const yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  const subtitle = document.getElementById("loginSubtitle");
  const errorAlert = document.getElementById("errorAlert");
  const successAlert = document.getElementById("successAlert");

  const loginView = document.getElementById("loginForm");
  const forgotView = document.getElementById("forgotForm");
  const resetView = document.getElementById("resetForm");

  const emailInput = document.getElementById("email");
  const passwordInput = document.getElementById("password");
  const loginBtn = document.getElementById("loginBtn");

  const forgotEmailInput = document.getElementById("forgotEmail");
  const forgotBtn = document.getElementById("forgotBtn");

  const newPasswordInput = document.getElementById("newPassword");
  const confirmPasswordInput = document.getElementById("confirmPassword");
  const resetBtn = document.getElementById("resetBtn");

  function clearAlerts() {
    errorAlert.classList.add("d-none");
    errorAlert.textContent = "";
    successAlert.classList.add("d-none");
    successAlert.textContent = "";
  }

  function showError(msg) {
    errorAlert.textContent = msg;
    errorAlert.classList.remove("d-none");
  }

  function showSuccess(msg) {
    successAlert.textContent = msg;
    successAlert.classList.remove("d-none");
  }

  function switchView(mode) {
    clearAlerts();
    loginView.classList.toggle("d-none", mode !== "login");
    forgotView.classList.toggle("d-none", mode !== "forgot");
    resetView.classList.toggle("d-none", mode !== "reset");
    if (mode === "login") subtitle.textContent = "Sign in to continue";
    else if (mode === "forgot")
      subtitle.textContent = "Request a password reset link";
    else subtitle.textContent = "Choose a new account password";
  }

  document.getElementById("showForgotBtn")?.addEventListener("click", () => {
    forgotEmailInput.value = emailInput.value.trim();
    switchView("forgot");
    forgotEmailInput.focus();
  });

  document.getElementById("backToLoginBtn")?.addEventListener("click", () => {
    switchView("login");
    emailInput.focus();
  });

  document.getElementById("cancelResetBtn")?.addEventListener("click", () => {
    switchView("login");
  });

  const sb =
    window.FutechSupabase && window.FutechSupabase.isConfigured()
      ? window.FutechSupabase.getClient()
      : null;

  const qs = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(
    window.location.hash ? window.location.hash.slice(1) : "",
  );
  if (
    qs.get("reset") === "1" ||
    hashParams.get("type") === "recovery"
  ) {
    switchView("reset");
  }

  if (sb) {
    sb.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        switchView("reset");
      }
    });
  }

  loginView.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlerts();
    loginBtn.disabled = true;
    loginBtn.textContent = "Logging in...";

    try {
      const response = await fetch("../api/auth.php?action=login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailInput.value.trim(),
          password: passwordInput.value,
        }),
      });
      const data = await response.json();
      if (data.success) {
        const rawNext = qs.get("next");
        const safeNext =
          rawNext &&
          /^[a-z0-9_]+\.html(\?[^#]*)?$/i.test(rawNext) &&
          !/^login\.html(\?|$)/i.test(rawNext)
            ? rawNext
            : "index.html";
        window.location.href = safeNext;
      } else {
        showError(data.error || "Login failed. Please try again.");
      }
    } catch (_) {
      showError("Something went wrong. Please try again.");
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = "Log In";
    }
  });

  forgotView.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlerts();
    const email = forgotEmailInput.value.trim();
    if (!email) {
      showError("Enter your account email address.");
      return;
    }
    forgotBtn.disabled = true;
    forgotBtn.textContent = "Sending...";

    try {
      const response = await fetch("../api/auth.php?action=forgot_password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          redirect_to: `${window.location.origin}/login.html?reset=1`,
        }),
      });
      const data = await response.json();
      if (data.success) {
        showSuccess(
          data.message ||
            "If an account matches that email, a password reset link has been sent.",
        );
      } else {
        showError(data.error || "Unable to send reset email.");
      }
    } catch (_) {
      showError("Unable to send reset email. Try again shortly.");
    } finally {
      forgotBtn.disabled = false;
      forgotBtn.textContent = "Send Reset Link";
    }
  });

  resetView.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlerts();
    const pw = newPasswordInput.value;
    const confirmPw = confirmPasswordInput.value;
    if (pw.length < 8) {
      showError("Password must be at least 8 characters.");
      return;
    }
    if (pw !== confirmPw) {
      showError("Passwords do not match.");
      return;
    }

    resetBtn.disabled = true;
    resetBtn.textContent = "Updating...";

    try {
      const response = await fetch("../api/auth.php?action=change_password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      const data = await response.json();
      if (data.success) {
        switchView("login");
        showSuccess("Password updated. You can now log in with your new password.");
      } else {
        showError(data.error || "Unable to update password. Request a new link if this one expired.");
      }
    } catch (_) {
      showError("Unable to update password. Please request a new reset link.");
    } finally {
      resetBtn.disabled = false;
      resetBtn.textContent = "Save New Password";
    }
  });
});
