// VacQuick API: OTP login, shelters, demand forecast. Run: npm i && node server.js
const express = require("express"), cors = require("cors"), crypto = require("crypto");
const app = express(); app.use(cors(), express.json());
const E = process.env, PORT = E.PORT || 3000;

// ---- OTP (Semaphore SMS). In-memory store; use Redis/DB when scaling. ----
const otps = new Map(); // phone -> {hash, exp, tries, sent}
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

// ---- Shelters (replace with PostgreSQL + LGU/CDRRMO data feed) ----
const shelters = [
  { id: 1, n: "Evac Center A – Central Elementary School", lat: 10.3105, lng: 123.949, cap: 400, occ: 210, med: true, acc: true, r: [5, 6, 4] },
  { id: 2, n: "Evac Center B – National High School Gym", lat: 10.319, lng: 123.961, cap: 600, occ: 540, med: false, acc: true, r: [3, 2, 1] },
  { id: 3, n: "Evac Center C – Barangay Multipurpose Hall", lat: 10.3, lng: 123.942, cap: 250, occ: 90, med: false, acc: false, r: [6, 5, 3] }
];
app.get("/shelters", (_, res) => res.json(shelters));
app.post("/shelters/:id", (req, res) => { // LGU staff update: header x-admin-key
  if (req.get("x-admin-key") !== E.ADMIN_KEY) return res.sendStatus(403);
  const s = shelters.find(x => x.id == req.params.id); if (!s) return res.sendStatus(404);
  for (const k of ["occ", "cap", "r"]) if (k in req.body) s[k] = req.body[k];
  res.json(s);
});

// ---- Demand forecast: live weather (Open-Meteo, free, no key) -> hazard level -> expected evacuees ----
// Transparent baseline model. Upgrade path: train on past NDRRMC/DSWD evacuee counts vs PAGASA rainfall/wind.
app.get("/forecast", async (_, res) => {
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${E.LAT || 10.31}&longitude=${E.LNG || 123.95}&daily=precipitation_sum,wind_speed_10m_max&forecast_days=2&timezone=auto`;
    const d = (await (await fetch(u)).json()).daily;
    const rain = Math.max(...d.precipitation_sum), wind = Math.max(...d.wind_speed_10m_max);
    const level = rain >= 100 || wind >= 118 ? "HIGH" : rain >= 30 || wind >= 60 ? "MODERATE" : "LOW";
    const exposure = Math.min(1, rain / 150 + wind / 250) * (level === "LOW" ? 0.02 : 0.25);
    res.json({ level, rain: Math.round(rain), wind: Math.round(wind), evacuees: Math.round((+E.POP_AT_RISK || 12000) * exposure), source: "Open-Meteo" });
  } catch (e) { res.status(502).json({ error: "weather unavailable" }); }
});
app.get("/", (_, res) => res.send("VacQuick API OK"));
app.listen(PORT, () => console.log("VacQuick API on :" + PORT));
