// VacQuick API v2: OTP login, shelters, location-aware forecast, LGU alert broadcast.
const express = require("express"), cors = require("cors"), crypto = require("crypto");
const app = express(); app.use(cors(), express.json());
const E = process.env, PORT = E.PORT || 3000;

// ---- OTP (Semaphore SMS, or DEMO_CODE for free demo mode) ----
const otps = new Map();
const hash = c => crypto.createHash("sha256").update(c).digest("hex");
app.post("/otp/send", async (req, res) => {
  const phone = String(req.body.phone || "");
  if (!/^\+639\d{9}$/.test(phone)) return res.status(400).json({ error: "bad number" });
  const prev = otps.get(phone);
  if (prev && Date.now() - prev.sent < 30000) return res.status(429).json({ error: "wait 30s" });
  const code = E.DEMO_CODE || String(crypto.randomInt(100000, 1000000));
  otps.set(phone, { hash: hash(code), exp: Date.now() + 5 * 60000, tries: 0, sent: Date.now() });
  if (!E.SEMAPHORE_KEY) { console.log(`[DEV] OTP for ${phone}: ${code}`); return res.json({ ok: true, dev: true }); }
  try {
    const r = await fetch("https://api.semaphore.co/api/v4/otp", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ apikey: E.SEMAPHORE_KEY, number: phone.replace("+", ""), sender_name: E.SENDER_NAME || "",
        message: `Your VacQuick code is ${code}. Valid for 5 minutes. Do not share it.` })
    });
    if (!r.ok) throw new Error(await r.text());
    res.json({ ok: true });
  } catch (e) { console.error(e.message); res.status(502).json({ error: "sms failed" }); }
});
app.post("/otp/verify", (req, res) => {
  const { phone, code } = req.body, o = otps.get(phone);
  if (!o || Date.now() > o.exp || o.tries >= 5) return res.status(401).json({ error: "expired" });
  o.tries++;
  if (o.hash !== hash(String(code))) return res.status(401).json({ error: "wrong code" });
  otps.delete(phone);
  res.json({ ok: true, token: crypto.randomBytes(24).toString("hex") });
});

// ---- Shelters: SAMPLE DATA. Replace with the real list from each CDRRMO (g = LGU name). ----
const shelters = [
  { id: 1, n: "Sample Center M1", g: "Mandaue", lat: 10.328, lng: 123.933, cap: 400, occ: 210, med: true, acc: true, r: [5, 6, 4] },
  { id: 2, n: "Sample Center M2", g: "Mandaue", lat: 10.319, lng: 123.915, cap: 600, occ: 540, med: false, acc: true, r: [3, 2, 1] },
  { id: 3, n: "Sample Center M3", g: "Mandaue", lat: 10.335, lng: 123.925, cap: 250, occ: 90, med: false, acc: false, r: [6, 5, 3] },
  { id: 4, n: "Sample Center L1", g: "Lapu-Lapu", lat: 10.3105, lng: 123.949, cap: 400, occ: 210, med: true, acc: true, r: [5, 6, 4] },
  { id: 5, n: "Sample Center L2", g: "Lapu-Lapu", lat: 10.319, lng: 123.961, cap: 600, occ: 540, med: false, acc: true, r: [3, 2, 1] },
  { id: 6, n: "Sample Center L3", g: "Lapu-Lapu", lat: 10.3, lng: 123.942, cap: 250, occ: 90, med: false, acc: false, r: [6, 5, 3] }
];
app.get("/shelters", (_, res) => res.json(shelters));
app.post("/shelters/:id", (req, res) => {
  if (req.get("x-admin-key") !== E.ADMIN_KEY) return res.sendStatus(403);
  const s = shelters.find(x => x.id == req.params.id); if (!s) return res.sendStatus(404);
  for (const k of ["occ", "cap", "r"]) if (k in req.body) s[k] = req.body[k];
  res.json(s);
});

// ---- Demand forecast for the caller's location (?lat=&lng=). Baseline model; upgrade with NDRRMC/DSWD history. ----
app.get("/forecast", async (req, res) => {
  try {
    const lat = +req.query.lat || +E.LAT || 10.31, lng = +req.query.lng || +E.LNG || 123.95;
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=precipitation_sum,wind_speed_10m_max&forecast_days=2&timezone=auto`;
    const d = (await (await fetch(u)).json()).daily;
    const rain = Math.max(...d.precipitation_sum), wind = Math.max(...d.wind_speed_10m_max);
    const level = rain >= 100 || wind >= 118 ? "HIGH" : rain >= 30 || wind >= 60 ? "MODERATE" : "LOW";
    const exposure = Math.min(1, rain / 150 + wind / 250) * (level === "LOW" ? 0.02 : 0.25);
    res.json({ level, rain: Math.round(rain), wind: Math.round(wind), evacuees: Math.round((+E.POP_AT_RISK || 12000) * exposure), source: "Open-Meteo" });
  } catch (e) { res.status(502).json({ error: "weather unavailable" }); }
});

// ---- Alert broadcast (fire, storm, flood...) posted by CDRRMO/BFP staff; apps poll /alerts ----
const alerts = [];
app.get("/alerts", (_, res) => res.json(alerts.filter(a => Date.now() - a.ts < 864e5)));
app.post("/alerts", (req, res) => {
  if (req.get("x-admin-key") !== E.ADMIN_KEY) return res.sendStatus(403);
  const { type = "other", en, fil } = req.body; if (!en) return res.sendStatus(400);
  const a = { id: Date.now(), type, en, fil: fil || en, ts: Date.now() }; alerts.push(a); res.json(a);
});
app.get("/admin", (_, res) => res.send(`<!doctype html><meta name=viewport content="width=device-width"><body style="font-family:sans-serif;max-width:420px;margin:20px auto;padding:0 12px"><h3>VacQuick – broadcast alert</h3><input id=k placeholder="Admin key" style="width:100%;padding:8px"><br><br><select id=t style="padding:8px"><option>fire</option><option>storm</option><option>flood</option><option>quake</option><option>other</option></select><br><br><textarea id=en placeholder="Message (English)" style="width:100%;height:60px"></textarea><textarea id=fil placeholder="Mensahe (Filipino)" style="width:100%;height:60px"></textarea><br><button onclick="go()" style="padding:10px 18px">Send alert</button> <span id=o></span><script>async function go(){const r=await fetch('/alerts',{method:'POST',headers:{'Content-Type':'application/json','x-admin-key':k.value},body:JSON.stringify({type:t.value,en:en.value,fil:fil.value})});o.textContent=r.ok?'Sent':'Failed '+r.status}</script></body>`));
app.get("/", (_, res) => res.send("VacQuick API OK"));
app.listen(PORT, () => console.log("VacQuick API on :" + PORT));
