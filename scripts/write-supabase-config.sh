#!/bin/sh
set -eu

if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_PUBLISHABLE_KEY:-}" ]; then
  echo "Error: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY environment variables must be set." >&2
  exit 1
fi

escape_js_string() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

ESCAPED_URL=$(escape_js_string "$SUPABASE_URL")
ESCAPED_KEY=$(escape_js_string "$SUPABASE_PUBLISHABLE_KEY")

cat <<EOF > public/js/supabase-config.js
window.FUTECH_SUPABASE_CONFIG = Object.freeze({
  url: "${ESCAPED_URL}",
  publishableKey: "${ESCAPED_KEY}"
});
EOF

echo "Generated public/js/supabase-config.js"
