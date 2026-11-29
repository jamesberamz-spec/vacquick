# VacQuick – setup (about 20 minutes)

## 1. Deploy the backend (free tier works)
1. Push this folder to a new GitHub repo.
2. On render.com: New > Web Service > pick the repo, Root Directory `backend`, Build `npm install`, Start `npm start`.
3. Add environment variables from `backend/.env.example` (SEMAPHORE_KEY = your key from semaphore.co, ADMIN_KEY = any secret).
   Without SEMAPHORE_KEY the OTP prints in the server log (dev mode).
4. Copy your service URL (https://...onrender.com).

## 2. Point the app at it
Open `www/index.html`, find `const API="";` and put your URL between the quotes. Commit and push.

## 3. Get the APK
GitHub repo > Actions > "Build APK" > latest run > Artifacts > download VacQuick-apk. Install on your phone.

## Test locally
cd backend && npm i && node server.js   (OTP shows in the terminal)
