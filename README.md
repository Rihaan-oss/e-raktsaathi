# e-Raktsaathi — Community Blood Donation Management System

A responsive full-stack starter project built with Node.js, Express, SQLite and Socket.IO.

## Included
- Separate Home, Login/Register, Donor, Receiver, Camp Organizer, Ambulance and Certificate pages.
- SQLite database for users, donor profiles, blood requests, camps and camp registrations.
- Password hashing with bcrypt; session cookies; basic security headers and rate limiting.
- Real-time in-app notifications to connected, signed-in community users when a blood request is created.
- Optional Twilio SMS alert to administrator-configured phone numbers.
- Ambulance buttons open the phone dialer (`tel:108` and `tel:112`); this site cannot dispatch an ambulance.
- Admin summary and request status management.
- Printable sample donor certificate.

## Run locally
1. Install Node.js 18 or newer.
2. Extract this project and open a terminal in the project folder.
3. Run `npm install`.
4. Copy `.env.example` to `.env`.
5. Set a long random `SESSION_SECRET` and set `ADMIN_EMAIL` to the email of your intended admin account. On server startup, that existing account is promoted to admin; if it does not exist yet, register using that email first.
6. Run `npm start`.
7. Log out and log back in so the new admin role appears in your session.

## Optional SMS
Fill in `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` and `ADMIN_ALERT_NUMBERS` in `.env`. Phone numbers must use E.164 format (for example, +91...). SMS is sent only to the configured admin alert numbers, not every website visitor. In-app real-time alerts are sent to connected authenticated users.

## Important before public deployment
This is an educational starter, not a certified clinical or production system. It has not been security-audited. Before collecting real personal or health data:
- Deploy behind HTTPS; set `NODE_ENV=production`, use a strong secret and secure hosting.
- Add CSRF protection, stronger validation, audit logs, database backups, retention/deletion controls and privacy/consent notices.
- Restrict donor contact/health details to authorized roles; the demo donor search currently exposes donor name, phone, age, blood group and address to signed-in users.
- Obtain legal, clinical, blood-bank and institutional approvals. Never use this site to determine medical eligibility or blood compatibility.
- Verify ambulance contact numbers for the target district/state.

## Certificate notice
The certificate is deliberately marked **SAMPLE DESIGN — NOT AN OFFICIAL UNIVERSITY-ISSUED CERTIFICATE**. The university name and department are shown as requested, but written authorization, approved wording, authorized signature and any official seal must be obtained from Career Point University before representing it as an official certificate.

## Database
SQLite database is created automatically as `raktsaathi.sqlite` on first run. Tables: `users`, `donors`, `blood_requests`, `camps`, `camp_registrations`. Session storage is kept in `sessions.sqlite`.


## SMS alerts to community members
SMS alerts are sent only to registered users who tick the SMS consent checkbox during registration. Existing accounts default to opted out; users must explicitly opt in (or update their preference through an administrator-managed process). Configure `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` in `.env`. SMS delivery costs money and requires a Twilio account plus compliance with applicable Indian telecom/DLT rules and approved message templates/sender setup. Without credentials, in-app Socket.IO alerts continue to work for signed-in users.

The visible site name is **e-Raktsaathi**. The local database filename is `raktsaathi.sqlite`; keep your existing database and session files when replacing project code, and back them up first.
