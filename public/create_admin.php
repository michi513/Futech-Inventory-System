<?php
// Disabled setup endpoint. Existing accounts are managed from the Users page.
http_response_code(410);
header('Content-Type: text/plain; charset=utf-8');
echo 'This setup endpoint has been disabled. Use the Users page to manage existing accounts.';
