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
  if (!window.supabase || !gate || !form) {
    if (message) message.textContent = "Secure sign-in could not load. Please refresh the page.";
    return;
  }
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  let mode = "login";
  let busy = false;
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
  function showWorkspace(session) {
    if (session && session.user) {
      document.body.classList.add("umow-authenticated");
      if (signOut) signOut.hidden = false;
    } else {
      document.body.classList.remove("umow-authenticated");
      if (signOut) signOut.hidden = true;
    }
    window.dispatchEvent(new CustomEvent("umow-auth-state", { detail: session || null }));
  }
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
  client.auth.onAuthStateChange((_event, session) => showWorkspace(session));
  client.auth.getSession().then(({ data, error }) => {
    if (error) showMessage(error.message, "error");
    showWorkspace(data && data.session);
  }).catch(error => showMessage(error.message || "Could not check your login session.", "error"));
  window.UMOWAuth = { client, getUser: async () => (await client.auth.getUser()).data.user };
})();