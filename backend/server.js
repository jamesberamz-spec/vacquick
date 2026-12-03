// VacQuick API v3: resident + staff OTP login, role-based staff API, human-confirmation queue,
// audit log, road-status records, Random Forest demand forecast (trained on SYNTHETIC data).
const express = require("express"), cors = require("cors"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const app = express(); app.use(cors(), express.json());
const E = process.env, PORT = E.PORT || 3000;
// STAFF="+639171234567=admin;+639181234567=cdrrmo;+639191234567=barangay"
const STAFF = Object.fromEntries((E.STAFF || "").split(";").map(x => x.trim()).filter(Boolean).map(x => { const [p, r] = x.split("="); return [p.trim(), (r || "barangay").trim()]; }));
const OPS = ["admin", "cdrrmo", "barangay"], BROADCAST = ["admin", "cdrrmo"];
const mask = p => String(p).replace(/^(\+63\d{2}).*(\d{3})$/, "$1•••••$2");
const log = []; const audit = (who, act) => { log.unshift({ ts: Date.now(), who, act }); log.length = Math.min(log.length, 300); };

// ---- OTP + sessions ----
const otps = new Map(), sessions = new Map();
const hash = c => crypto.createHash("sha256").update(c).digest("hex");
async function sendCode(phone, res) {
  if (!/^\+639\d{9}$/.test(phone)) return res.status(400).json({ error: "bad number" });
  const prev = otps.get(phone);
  if (prev && Date.now() - prev.sent < 30000) return res.status(429).json({ error: "wait 30s" });
  const code = E.DEMO_CODE || String(crypto.randomInt(100000, 1000000));
  otps.set(phone, { hash: hash(code), exp: Date.now() + 5 * 60000, tries: 0, sent: Date.now() });
  if (!E.SEMAPHORE_KEY) { console.log(`[DEV] OTP for ${phone}: ${code}`); return res.json({ ok: true, dev: true }); }
  try {
    const r = await fetch("https://api.semaphore.co/api/v4/otp", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ apikey: E.SEMAPHORE_KEY, number: phone.replace("+", ""), sender_name: E.SENDER_NAME || "",
        message: `Your VacQuick code is ${code}. Valid for 5 minutes. Do not share it.` }) });
    if (!r.ok) throw new Error(await r.text());
    res.json({ ok: true });
  } catch (e) { console.error(e.message); res.status(502).json({ error: "sms failed" }); }
}
function checkCode(req, res, staff) {
  const { phone, code } = req.body, o = otps.get(phone);
  if (staff && !STAFF[phone]) return res.status(403).json({ error: "not registered" });
  if (!o || Date.now() > o.exp || o.tries >= 5) return res.status(401).json({ error: "expired" });
  o.tries++;
  if (o.hash !== hash(String(code))) return res.status(401).json({ error: "wrong code" });
  otps.delete(phone);
  const token = crypto.randomBytes(24).toString("hex"), role = staff ? STAFF[phone] : null;
  sessions.set(token, { phone, role, exp: Date.now() + (staff ? 12 * 36e5 : 30 * 864e5) });
  audit(`${role || "resident"} ${mask(phone)}`, "LOGIN");
  res.json({ ok: true, token, role });
}
const auth = roles => (req, res, next) => {
  const s = sessions.get((req.get("authorization") || "").replace("Bearer ", ""));
  if (!s || Date.now() > s.exp) return res.sendStatus(401);
  if (roles && !roles.includes(s.role)) return res.sendStatus(403);
  req.s = s; req.who = `${s.role || "resident"} ${mask(s.phone)}`; next();
};
app.post("/otp/send", (req, res) => sendCode(String(req.body.phone || ""), res));
app.post("/otp/verify", (req, res) => checkCode(req, res, false));
app.post("/staff/otp/send", (req, res) => { const p = String(req.body.phone || ""); if (!STAFF[p]) return res.status(403).json({ error: "not registered" }); sendCode(p, res); });
app.post("/staff/otp/verify", (req, res) => checkCode(req, res, true));

// ---- Shelters: SAMPLE DATA until the CDRRMO list is loaded. on = open/closed, route = open|restricted|blocked ----
const shelters = [
  { id: 1, n: "Sample Center M1", g: "Mandaue", lat: 10.328, lng: 123.933, cap: 400, occ: 210, med: true, acc: true, r: [5, 6, 4], on: true, route: "open" },
  { id: 2, n: "Sample Center M2", g: "Mandaue", lat: 10.319, lng: 123.915, cap: 600, occ: 540, med: false, acc: true, r: [3, 2, 1], on: true, route: "open" },
  { id: 3, n: "Sample Center M3", g: "Mandaue", lat: 10.335, lng: 123.925, cap: 250, occ: 90, med: false, acc: false, r: [6, 5, 3], on: true, route: "open" },
  { id: 4, n: "Sample Center L1", g: "Lapu-Lapu", lat: 10.3105, lng: 123.949, cap: 400, occ: 210, med: true, acc: true, r: [5, 6, 4], on: true, route: "open" },
  { id: 5, n: "Sample Center L2", g: "Lapu-Lapu", lat: 10.319, lng: 123.961, cap: 600, occ: 540, med: false, acc: true, r: [3, 2, 1], on: true, route: "open" },
  { id: 6, n: "Sample Center L3", g: "Lapu-Lapu", lat: 10.3, lng: 123.942, cap: 250, occ: 90, med: false, acc: false, r: [6, 5, 3], on: true, route: "open" }
];
app.get("/shelters", (_, res) => res.json(shelters));
app.get("/api/shelters", auth(OPS), (_, res) => res.json(shelters));
app.post("/api/shelters/:id", auth(OPS), (req, res) => {
  const s = shelters.find(x => x.id == req.params.id); if (!s) return res.sendStatus(404);
  const b = req.body, ch = [], num = v => Number.isFinite(+v) && +v >= 0;
  for (const k of ["occ", "cap"]) if (k in b) { if (!num(b[k])) return res.sendStatus(400); ch.push(`${k} ${s[k]}→${+b[k]}`); s[k] = Math.floor(+b[k]); }
  if (Array.isArray(b.r) && b.r.length === 3 && b.r.every(num)) { ch.push(`supplies ${s.r}→${b.r}`); s.r = b.r.map(Number); }
  if (["open", "restricted", "blocked"].includes(b.route)) { ch.push(`road ${s.route}→${b.route}`); s.route = b.route; }
  if ("on" in b) { ch.push(`open ${s.on}→${!!b.on}`); s.on = !!b.on; }
  audit(req.who, `UPDATE ${s.n}: ${ch.join(", ") || "no change"}`); res.json(s);
});

// ---- Human-confirmation queue: residents REQUEST, staff CONFIRM/OVERRIDE/REJECT ----
const reqs = []; let rid = 1;
app.post("/requests", auth(), (req, res) => {
  const { shelterId, n, flags = {} } = req.body, s = shelters.find(x => x.id == shelterId), N = Math.floor(+n);
  if (!s || !(N >= 1 && N <= 999)) return res.sendStatus(400);
  const r = { id: rid++, phone: req.s.phone, n: N, flags: { el: !!flags.el, pw: !!flags.pw, md: !!flags.md }, shelterId: s.id, status: "pending", ts: Date.now() };
  reqs.push(r); audit(req.who, `REQUEST #${r.id}: ${N} people → ${s.n}`); res.json({ ok: true, id: r.id });
});
app.get("/requests/mine", auth(), (req, res) => res.json(reqs.filter(r => r.phone === req.s.phone).slice(-10).map(r => ({ id: r.id, status: r.status, shelter: (shelters.find(s => s.id === r.shelterId) || {}).n }))));
app.get("/api/requests", auth(OPS), (_, res) => res.json(reqs.slice(-50).reverse().map(r => ({ ...r, phone: mask(r.phone) }))));
app.post("/api/requests/:id", auth(OPS), (req, res) => {
  const r = reqs.find(x => x.id == req.params.id); if (!r || r.status !== "pending") return res.sendStatus(404);
  if (req.body.action === "reject") { r.status = "rejected"; audit(req.who, `REJECT #${r.id}`); return res.json(r); }
  const s = shelters.find(x => x.id == (req.body.shelterId || r.shelterId));
  if (!s || s.on === false || s.route === "blocked") return res.status(400).json({ error: "Shelter closed or road blocked" });
  if (s.cap - s.occ < r.n) return res.status(400).json({ error: "Not enough free slots" });
  const ov = s.id !== r.shelterId; s.occ += r.n; r.shelterId = s.id; r.status = "confirmed";
  audit(req.who, `CONFIRM #${r.id} → ${s.n}${ov ? " (OVERRIDE of recommendation)" : ""}`); res.json(r);
});

// ---- Demand forecast: Random Forest trained on SYNTHETIC data (see /ml). Falls back to thresholds if model.json is missing. ----
let MODEL = null, METRICS = null;
try { MODEL = JSON.parse(fs.readFileSync(path.join(__dirname, "model.json"))); METRICS = JSON.parse(fs.readFileSync(path.join(__dirname, "metrics.json"))); } catch (e) { console.warn("No model.json; using threshold baseline"); }
const rf = x => MODEL.trees.reduce((s, t) => { let i = 0; while (t.l[i] !== -1) i = x[t.f[i]] <= t.t[i] ? t.l[i] : t.r[i]; return s + t.v[i]; }, 0) / MODEL.trees.length;
app.get("/forecast", async (req, res) => {
  try {
    const lat = +req.query.lat || +E.LAT || 10.31, lng = +req.query.lng || +E.LNG || 123.95;
    const d = (await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=precipitation_sum,wind_speed_10m_max&forecast_days=2&timezone=auto`)).json()).daily;
    const rain = Math.max(...d.precipitation_sum), wind = Math.max(...d.wind_speed_10m_max), pop = +E.POP_AT_RISK || 12000;
    const level = rain >= 100 || wind >= 118 ? "HIGH" : rain >= 30 || wind >= 60 ? "MODERATE" : "LOW";
    const prior = shelters.reduce((a, s) => a + s.occ, 0), act = shelters.filter(s => s.on !== false).length;
    const evacuees = MODEL ? Math.max(0, Math.round(rf([rain, wind, pop, act, prior]))) : Math.round(pop * Math.min(1, rain / 150 + wind / 250) * (level === "LOW" ? 0.02 : 0.25));
    res.json({ level, rain: Math.round(rain), wind: Math.round(wind), evacuees, model: MODEL ? "Random Forest (SYNTHETIC training data – experimental)" : "Threshold baseline", source: "Open-Meteo" });
  } catch (e) { res.status(502).json({ error: "weather unavailable" }); }
});
app.get("/api/model", auth(OPS), (_, res) => res.json(METRICS || {}));

// ---- Alerts: only admin/cdrrmo can broadcast; apps poll GET /alerts ----
const alerts = [];
app.get("/alerts", (_, res) => res.json(alerts.filter(a => Date.now() - a.ts < 864e5)));
app.post("/alerts", auth(BROADCAST), (req, res) => {
  const { type = "other", en, fil } = req.body; if (!en) return res.sendStatus(400);
  const a = { id: Date.now(), type, en, fil: fil || en, ts: Date.now() }; alerts.push(a); audit(req.who, `ALERT ${type}: ${en.slice(0, 60)}`); res.json(a);
});
app.get("/api/audit", auth(OPS), (_, res) => res.json(log.slice(0, 100)));
app.get("/api/me", auth(OPS), (req, res) => res.json({ role: req.s.role }));

app.get("/admin", (_, res) => res.sendFile(path.join(__dirname, "admin.html")));
app.get("/", (_, res) => res.send("VacQuick API OK"));
app.listen(PORT, () => console.log("VacQuick API on :" + PORT));
