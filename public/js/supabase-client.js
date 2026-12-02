// Supabase browser client bootstrap (used after Phase 2 frontend cutover).
(function () {
  function getConfig() {
    return window.FUTECH_SUPABASE_CONFIG || null;
  }

  function createClientInstance() {
    const config = getConfig();
    if (!config || !config.url || !config.publishableKey) {
      throw new Error(
        "Supabase configuration is missing. Ensure supabase-config.js is loaded.",
      );
    }
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      throw new Error("Supabase JS SDK is not loaded.");
    }
    return window.supabase.createClient(config.url, config.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }

  let cachedClient = null;
  window.FutechSupabase = {
    isConfigured() {
      const config = getConfig();
      return Boolean(config && config.url && config.publishableKey);
    },
    getClient() {
      if (!cachedClient) {
        cachedClient = createClientInstance();
      }
      return cachedClient;
    },
  };
})();
