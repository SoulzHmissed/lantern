/* Lantern Online — safe-to-ship client configuration (publishable key only; RLS protects data). */
(function () {
  var existing = window.LANTERN_CONFIG || {};
  window.LANTERN_CONFIG = Object.assign({
    SUPABASE_URL: "https://aonqrwkqvlsoejmyqmlp.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_am6G62bvFZ0g7XSihqkzmg_99bO-8zo",
    APP_VERSION: "1.1.0"
  }, existing);
})();
