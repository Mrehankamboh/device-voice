const http = require("http");
const fs = require("fs");
const path = require("path");

const root = __dirname;
// The same download redirects Vercel serves, read from vercel.json.
const redirects = new Map((JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8")).redirects || []).filter((r) => !r.has).map((r) => [r.source, r.destination]));
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

http.createServer((req, res) => {
  let url;
  try {
    url = decodeURIComponent((req.url || "/").split("?")[0]);
  } catch {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }
  if (redirects.has(url)) {
    res.writeHead(302, { location: redirects.get(url) });
    res.end();
    return;
  }
  const file = path.join(root, url === "/" ? "index.html" : url);
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}).listen(4173, "127.0.0.1");
