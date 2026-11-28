'use strict';
// Rewrites local asset URLs in an HTML page to carry a content hash
// (?v=<hash>), so the server can let browsers cache them for a year:
// any change to a file changes its URL, so nobody gets a stale copy.
const crypto = require('crypto');

function contentHash(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 10);
}

// readFile(localPath) returns a Buffer, or null when the file does not exist.
function fingerprintHtml(html, readFile) {
  return html.replace(/((?:src|href)=["'])(\.\/[^"'?#]+\.(?:js|css|png|svg|ico|jpe?g|webmanifest))(?:\?[^"'#]*)?(["'])/gi,
    (whole, start, url, end) => {
      const data = readFile(url.replace(/^\.\//, ''));
      return data ? `${start}${url}?v=${contentHash(data)}${end}` : whole;
    });
}

module.exports = { fingerprintHtml, contentHash };
