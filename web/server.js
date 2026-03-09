const { createServer } = require("https");
const { parse } = require("url");
const next = require("next");
const fs = require("fs");

const app = next({ dev: false });
const handle = app.getRequestHandler();

const httpsOptions = {
  key: fs.readFileSync("/app/certs/key.pem"),
  cert: fs.readFileSync("/app/certs/cert.pem"),
};

app.prepare().then(() => {
  createServer(httpsOptions, (req, res) => {
    handle(req, res, parse(req.url, true));
  }).listen(3000, () => {
    console.log("> HTTPS server ready on https://0.0.0.0:3000");
  });
});
