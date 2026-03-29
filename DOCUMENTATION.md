# Acronis Web App Documentation

## Purpose
This repository provides a React frontend and a Flask backend for monitoring tenant devices and sending status notifications.

## Key Notes
- Data is stored locally in JSON files under backend/data.
- Encryption is not implemented in the app. If you require encryption, apply it outside the app (disk, backups, or your own custom layer).
- The repo is configured to ship with example data only. Do not commit real tenant names, credentials, or emails.

## Architecture
- frontend: Create React App UI (components in frontend/src/components)
- backend: Flask API (backend/main.py)
- storage: JSON files under backend/data

## Local Run
Backend (PowerShell):
```powershell
cd backend
python -m venv .venv
. .\.venv\Scripts\Activate.ps1
pip install flask flask-cors python-dotenv apscheduler requests
python main.py
```

Frontend:
```powershell
cd frontend
npm install
npm start
```

## Configuration
Backend settings are read from backend/.env (not committed).

Required:
- SMTP_HOST
- SMTP_PORT
- SMTP_USER (sender address)
- SMTP_PASS
- ALLOWED_ORIGINS

Optional:
- AUTO_EMAIL_ON_FIRST_RUN

## Email Configuration
- Sender address is derived from SMTP_USER in backend/.env.
- Recipient list is per-tenant in tenants.json (contacts and auto_contacts).
- Example values are included in this repo. Replace for production.

## Data Files (backend/data)
- tenants.json: tenant definitions, contacts, and Acronis credentials
- users.json: application users and roles
- approved_devices.json: approved device list
- device_state.json: last known status per device
- logs.json: recent application logs
- templates.json: email templates
- notes.json: per-tenant notes
- approved_offline_state.json: offline state cache
- recovered.json: recovery history

## Privacy And Repository Hygiene (GDPR)
- Do not commit real tenant data, emails, or credentials.
- Remove exported spreadsheets or binary files before publishing.
- Verify backend/data contains only example values.

## Recommended Improvements (Roadmap)
- Hash passwords (bcrypt or argon2) instead of storing plain text.
- Enforce server-side role checks on all admin endpoints.
- Add rate limiting to /api/login.
- Migrate JSON storage to SQLite or Postgres for safer concurrent writes.

## Release Checklist (before GitHub)
- Confirm backend/.env is excluded from git.
- Confirm backend/data contains only example values.
- Remove any exported spreadsheets or external data files.
- Run a quick text scan for emails and credentials.

## Contact
- Replace example emails with real addresses before production use.
