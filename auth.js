(() => {
  const SUPABASE_URL = "https://wdjsftxnvkiponegsldm.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_Ay7_K7vA95m0iM9E7exxbA_B38vdULF";
  const EXPECTED_EMAIL = "dechavezbryan888@gmail.com";
  const gate = document.getElementById("umowAuthGate");
  const form = document.getElementById("umowAuthForm");
  const emailInput = document.getElementById("umowAuthEmail");
  const passwordInput = document.getElementById("umowAuthPassword");
  const submit = document.getElementById("umowAuthSubmit");
  const message = document.getElementById("umowAuthMessage");
  const loginTab = document.getElementById("umowLoginTab");
  const createTab = document.getElementById("umowCreateTab");
  const signOut = document.getElementById("umowSignOut");
  const forgotPassword = document.getElementById("umowForgotPassword");
  const resetForm = document.getElementById("umowResetPasswordForm");
  const resetPasswordInput = document.getElementById("umowNewPassword");
  const resetPasswordConfirm = document.getElementById("umowConfirmPassword");
  const resetCancel = document.getElementById("umowResetCancel");
  if (!window.supabase || !gate || !form) {
    if (message) message.textContent = "Secure sign-in could not load. Please refresh the page.";
    return;
  }
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  let mode = "login";
  let busy = false;
  let recoveryMode = false;
  const hasRecoveryMarker = () => {
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    return query.has("reset-password") || hash.get("type") === "recovery";
  };
  function showMessage(text, kind = "") {
    message.textContent = text;
    message.className = "umow-auth-message" + (kind ? " " + kind : "");
  }
  function setMode(next) {
    mode = next;
    loginTab.classList.toggle("active", mode === "login");
    createTab.classList.toggle("active", mode === "signup");
    submit.textContent = mode === "login" ? "LOG IN" : "CREATE DIRECTOR ACCOUNT";
    passwordInput.autocomplete = mode === "login" ? "current-password" : "new-password";
    showMessage(mode === "login"
      ? "Log in with your UMW Director email and password."
      : "Create your private Director account. Use a password you have not shared with anyone.");
  }
  function showResetForm(show = true) {
    form.hidden = show;
    resetForm.hidden = !show;
    loginTab.hidden = show;
    createTab.hidden = show;
    forgotPassword.hidden = show;
    if (show) {
      resetPasswordInput.value = "";
      resetPasswordConfirm.value = "";
      showMessage("Create a new password for your UMW Director account.");
    }
  }
  function showWorkspace(session) {
    if (recoveryMode) session = null;
    if (session && session.user) {
      document.body.classList.add("umow-authenticated");
      if (signOut) signOut.hidden = false;
    } else {
      document.body.classList.remove("umow-authenticated");
      if (signOut) signOut.hidden = true;
    }
    window.dispatchEvent(new CustomEvent("umow-auth-state", { detail: session || null }));
  }
  forgotPassword.addEventListener("click", async () => {
    if (busy) return;
    const email = emailInput.value.trim().toLowerCase();
    if (email !== EXPECTED_EMAIL) {
      showMessage("Please enter your registered UMW Director email first.", "error");
      emailInput.focus();
      return;
    }
    busy = true;
    forgotPassword.disabled = true;
    showMessage("Sending secure password recovery email…");
    try {
      const redirectTo = window.location.origin + window.location.pathname + "?reset-password=1";
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
      showMessage("Password recovery email sent. Open the newest email and follow its secure link. Check Spam if needed.", "success");
    } catch (error) {
      showMessage(String(error && error.message || "Could not send password recovery email."), "error");
    } finally {
      busy = false;
      forgotPassword.disabled = false;
    }
  });
  resetForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const password = resetPasswordInput.value;
    if (password.length < 8) {
      showMessage("Use a password with at least 8 characters.", "error");
      return;
    }
    if (password !== resetPasswordConfirm.value) {
      showMessage("The passwords do not match. Please try again.", "error");
      return;
    }
    busy = true;
    const resetSubmit = document.getElementById("umowResetSubmit");
    resetSubmit.disabled = true;
    resetSubmit.textContent = "SAVING PASSWORD…";
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      resetPasswordInput.value = "";
      resetPasswordConfirm.value = "";
      recoveryMode = false;
      showResetForm(false);
      setMode("login");
      showMessage("Your password has been updated. Please log in with your new password.", "success");
      await client.auth.signOut();
      showWorkspace(null);
      const url = new URL(window.location.href);
      url.searchParams.delete("reset-password");
      url.hash = "";
      window.history.replaceState({}, document.title, url.pathname + url.search);
    } catch (error) {
      showMessage(String(error && error.message || "Could not update password. Request a new recovery email if the link expired."), "error");
    } finally {
      busy = false;
      resetSubmit.disabled = false;
      resetSubmit.textContent = "SAVE NEW PASSWORD";
    }
  });
  resetCancel.addEventListener("click", () => {
    showResetForm(false);
    setMode("login");
  });
  loginTab.addEventListener("click", () => setMode("login"));
  createTab.addEventListener("click", () => setMode("signup"));
  emailInput.addEventListener("change", () => {
    emailInput.value = emailInput.value.trim().toLowerCase();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;
    if (email !== EXPECTED_EMAIL) {
      showMessage("Please use the registered UMW Director email: " + EXPECTED_EMAIL, "error");
      return;
    }
    if (password.length < 8) {
      showMessage("Please use a password with at least 8 characters.", "error");
      return;
    }
    busy = true;
    submit.disabled = true;
    submit.textContent = mode === "login" ? "SIGNING IN…" : "CREATING ACCOUNT…";
    try {
      if (mode === "signup") {
        const { data, error } = await client.auth.signUp({
          email, password,
          options: { emailRedirectTo: "https://umow-new-website.vercel.app/" }
        });
        if (error) throw error;
        if (data.session) {
          showWorkspace(data.session);
          showMessage("Director account created. You are now signed in.", "success");
          passwordInput.value = "";
        } else {
          showMessage("Account request received. Check " + email + " and click the Supabase verification link, then return here to log in.", "success");
          setMode("login");
        }
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        showWorkspace(data.session);
        showMessage("Welcome back, Director.", "success");
        passwordInput.value = "";
      }
    } catch (error) {
      const msg = String(error && error.message || "Authentication failed.");
      showMessage(msg, "error");
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = mode === "login" ? "LOG IN" : "CREATE DIRECTOR ACCOUNT";
    }
  });
  if (signOut) signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    const { error } = await client.auth.signOut();
    signOut.disabled = false;
    if (error) showMessage(error.message, "error");
    else {
      passwordInput.value = "";
      setMode("login");
      showWorkspace(null);
    }
  });
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      recoveryMode = true;
      showWorkspace(null);
      showResetForm(true);
      return;
    }
    showWorkspace(session);
  });
  client.auth.getSession().then(({ data, error }) => {
    if (error) showMessage(error.message, "error");
    const session = data && data.session;
    if (hasRecoveryMarker() && session) {
      recoveryMode = true;
      showWorkspace(null);
      showResetForm(true);
      return;
    }
    showWorkspace(session);
    if (hasRecoveryMarker() && !session) {
      showMessage("This password-reset link could not be verified or has expired. Please wait before requesting another link, then use the newest recovery email.", "error");
    }
  }).catch(error => showMessage(error.message || "Could not check your login session.", "error"));
  window.UMOWAuth = { client, getUser: async () => (await client.auth.getUser()).data.user };
})();