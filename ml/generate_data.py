"""Creates SYNTHETIC evacuation records for software testing ONLY.
These are NOT real Mandaue records and must never be reported as observed data."""
import numpy as np, pandas as pd
rng = np.random.default_rng(42)
N = 3000
rain = rng.gamma(1.5, 25, N).clip(0, 300)          # mm, max daily rainfall over next 2 days
wind = rng.gamma(4, 10, N).clip(0, 200)            # km/h, max wind over next 2 days
pop = rng.integers(3000, 30000, N)                 # people living in flood/wind-exposed areas
shelters = rng.integers(3, 25, N)                  # active evacuation centers
prior = rng.integers(0, 2000, N)                   # evacuees already in centers
hazard = 0.6 / (1 + np.exp(-(rain - 70) / 25)) + 0.4 / (1 + np.exp(-(wind - 90) / 18))
frac = 0.01 + 0.30 * hazard
evac = pop * frac + 0.5 * prior + rng.normal(0, 0.05 * pop * frac + 20)
df = pd.DataFrame({"rain_mm": rain.round(1), "wind_kmh": wind.round(1), "pop_exposed": pop,
                   "active_shelters": shelters, "prior_evacuees": prior,
                   "evacuees_next_24h": evac.clip(0).round(), "data_source": "SYNTHETIC"})
df.to_csv("synthetic_evacuation_data.csv", index=False)
print("wrote", len(df), "SYNTHETIC rows")
