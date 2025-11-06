// assets/js/auth.js
function handleLogin(email, password) {
  console.log("Logging in:", email);
  alert("Login successful! (To be replaced with Supabase Auth)");
  window.location.href = "dashboard.html";
}

function handleSignup(name, email, password) {
  console.log("Registering:", name);
  alert("Signup successful! (To be replaced with Supabase Auth)");
  window.location.href = "dashboard.html";
}

function handleGoogleAuth() {
  alert("Google Auth coming soon via Supabase!");
  window.location.href = "dashboard.html";
}
