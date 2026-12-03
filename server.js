const express = require("express");
const path = require("path");
const { Readable } = require("stream");

const app = express();
const PORT = process.env.PORT || 3000;
const UPSTREAM = process.env.FBDL_API || "https://betadash-api-swordslush-production.up.railway.app/fbdl";
const FB_LINK = /^https?:\/\/([\w-]+\.)*(facebook\.com|fb\.watch|fb\.com)\//i;
const CDN_OK = ["fbcdn.net", "facebook.com", "fbsbx.com", "fb.com"];
const cdnOk = h => CDN_OK.some(d => h === d || h.endsWith("." + d));

app.disable("x-powered-by");
app.use(express.static(path.join(__dirname, "public")));

// Fetch with a timeout that only applies until headers arrive (so long videos can still stream)
async function fetchHead(url, headers, ctrl, ms = 30000) {
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { headers, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}

// The API returns the video file itself. We stream it to the browser.
// If it ever returns JSON instead, we look for a video link inside it.
app.get("/api/video", async (req, res) => {
  const link = String(req.query.url || "");
  if (!FB_LINK.test(link)) return res.status(400).json({ error: "Not a valid Facebook link." });

  const ctrl = new AbortController();
  res.on("close", () => ctrl.abort());
  const headers = { "user-agent": "Mozilla/5.0 (compatible; KuhaFB/1.0)" };
  if (req.headers.range) headers.range = req.headers.range;

  try {
    let r = await fetchHead(`${UPSTREAM}?url=${encodeURIComponent(link)}`, headers, ctrl);
    let type = r.headers.get("content-type") || "";
    console.log("[video] upstream", r.status, type);

    if (/json|text|html/i.test(type)) {
      const body = await r.text();
      console.log("[video] upstream body:", body.slice(0, 400));
      const urls = body.match(/https?:\\?\/\\?\/[^"'\s\\]+(?:\\\/[^"'\s\\]*)*/g) || [];
      const clean = urls.map(u => u.replace(/\\\//g, "/")).filter(u => {
        try { return cdnOk(new URL(u).hostname) && !/\.(jpe?g|png|webp)(\?|$)/i.test(u); } catch { return false; }
      });
      if (!clean.length) return res.status(502).json({ error: "The API did not return a video.", detail: body.slice(0, 300) });
      r = await fetchHead(clean[0], headers, ctrl);
      type = r.headers.get("content-type") || "";
    }

    if (!(r.status === 200 || r.status === 206) || !r.body)
      return res.status(502).json({ error: "The API returned status " + r.status });

    const out = { "content-type": type || "video/mp4", "accept-ranges": "bytes", "cache-control": "no-store" };
    for (const h of ["content-length", "content-range"]) if (r.headers.get(h)) out[h] = r.headers.get(h);
    if (req.query.dl) out["content-disposition"] = `attachment; filename="${String(req.query.name || "kuhafb-video").replace(/[^\w.-]/g, "_").slice(0, 60)}.mp4"`;
    res.status(r.status).set(out);
    Readable.fromWeb(r.body).on("error", () => res.end()).pipe(res);
  } catch (e) {
    console.error("[video] failed:", e.message);
    if (!res.headersSent) res.status(502).json({ error: "Cannot reach the API: " + e.message });
  }
});

app.get("/health", (_, res) => res.send("ok"));
app.listen(PORT, () => console.log("KuhaFB running on port " + PORT));
