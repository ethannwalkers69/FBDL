const express = require("express");
const path = require("path");
const { Readable } = require("stream");

const app = express();
const PORT = process.env.PORT || 3000;
const UPSTREAM = process.env.FBDL_API || "https://betadash-api-swordslush-production.up.railway.app/fbdl";

// Mga host na pwedeng i-download sa /api/download (para hindi maging open proxy)
const ALLOWED = ["fbcdn.net", "facebook.com", "fbsbx.com", "fb.com"];
const hostOk = h => ALLOWED.some(d => h === d || h.endsWith("." + d));

app.disable("x-powered-by");
app.use(express.static(path.join(__dirname, "public")));

// Proxy sa API mo (walang CORS problem sa browser)
app.get("/api/fbdl", async (req, res) => {
  const url = String(req.query.url || "");
  if (!/^https?:\/\/([\w-]+\.)*(facebook\.com|fb\.watch|fb\.com)\//i.test(url))
    return res.status(400).json({ error: "Hindi valid na Facebook link." });
  try {
    const r = await fetch(`${UPSTREAM}?url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(30000),
    });
    const type = r.headers.get("content-type") || "application/json";
    res.status(r.status).set("content-type", type).send(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.status(502).json({ error: "Hindi maabot ang API." });
  }
});

// Force download ng video file
app.get("/api/download", async (req, res) => {
  let target;
  try { target = new URL(String(req.query.u || "")); } catch { return res.sendStatus(400); }
  if (!/^https?:$/.test(target.protocol) || !hostOk(target.hostname)) return res.sendStatus(403);
  const name = String(req.query.name || "facebook-video").replace(/[^\w.-]/g, "_").slice(0, 80);
  try {
    const r = await fetch(target, { signal: AbortSignal.timeout(120000) });
    if (!r.ok || !r.body) return res.sendStatus(502);
    res.set({
      "content-type": r.headers.get("content-type") || "video/mp4",
      "content-disposition": `attachment; filename="${name}.mp4"`,
    });
    const len = r.headers.get("content-length");
    if (len) res.set("content-length", len);
    Readable.fromWeb(r.body).on("error", () => res.end()).pipe(res);
  } catch { res.sendStatus(502); }
});

app.get("/health", (_, res) => res.send("ok"));
app.listen(PORT, () => console.log("KuhaFB running on port " + PORT));
