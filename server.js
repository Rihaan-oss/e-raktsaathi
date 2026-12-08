require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const db = new Database(path.join(__dirname, "raktsaathi.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 phone TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user',
 sms_opt_in INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS donors (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 age INTEGER NOT NULL, blood_group TEXT NOT NULL, address TEXT NOT NULL, last_donation TEXT,
 health_status TEXT NOT NULL, illness_last_7_days TEXT NOT NULL, medicines_last_7_days TEXT NOT NULL,
 eligible_ack INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS blood_requests (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
 patient_name TEXT NOT NULL, age INTEGER NOT NULL, blood_group TEXT NOT NULL, units INTEGER NOT NULL,
 hospital TEXT NOT NULL, address TEXT NOT NULL, contact TEXT NOT NULL, urgency TEXT NOT NULL,
 details TEXT DEFAULT '', status TEXT DEFAULT 'Open', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS camps (
 id INTEGER PRIMARY KEY AUTOINCREMENT, organizer_id INTEGER NOT NULL REFERENCES users(id),
 title TEXT NOT NULL, venue TEXT NOT NULL, event_date TEXT NOT NULL, event_time TEXT NOT NULL,
 contact TEXT NOT NULL, description TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS camp_registrations (
 id INTEGER PRIMARY KEY AUTOINCREMENT, camp_id INTEGER NOT NULL REFERENCES camps(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(camp_id,user_id)
);
`);

// Safe migration for databases created by an earlier version.
const userColumns = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
if (!userColumns.includes("sms_opt_in")) db.exec("ALTER TABLE users ADD COLUMN sms_opt_in INTEGER NOT NULL DEFAULT 0");

// Promote the configured account to admin without deleting existing user data.
const configuredAdminEmail = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
if (configuredAdminEmail) {
 db.prepare("UPDATE users SET role = 'admin' WHERE lower(email) = ?").run(configuredAdminEmail);
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: true, legacyHeaders: false }));
const sessionMiddleware = session({
 secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
 resave: false, saveUninitialized: false,
 store: new SQLiteStore({ db: "sessions.sqlite", dir: __dirname }),
 cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);
app.use(express.static(path.join(__dirname, "public")));

const BLOOD_GROUPS = ["A+","A-","B+","B-","AB+","AB-","O+","O-"];
const clean = (v, max=300) => String(v ?? "").trim().slice(0,max);
const userSafe = u => ({ id:u.id, name:u.name, email:u.email, phone:u.phone, role:u.role });
function requireAuth(req,res,next){ if(!req.session.user) return res.status(401).json({error:"Please log in first."}); next(); }
function requireAdmin(req,res,next){ if(!req.session.user || req.session.user.role!=="admin") return res.status(403).json({error:"Admin access required."}); next(); }

io.on("connection", socket => {
 const u = socket.request.session.user;
 if (u) socket.join("community");
});

app.post("/api/register", async (req,res) => {
 try {
  const name=clean(req.body.name,100), email=clean(req.body.email,160).toLowerCase();
  const phone=clean(req.body.phone,25), password=String(req.body.password||""), smsOptIn=req.body.sms_opt_in==="true";
  if(!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone || password.length<8)
   return res.status(400).json({error:"Enter name, valid email, phone and a password of at least 8 characters."});
  const hash=await bcrypt.hash(password,12);
  const role = email === String(process.env.ADMIN_EMAIL||"").toLowerCase() ? "admin" : "user";
  const result=db.prepare("INSERT INTO users(name,email,phone,password_hash,role,sms_opt_in) VALUES(?,?,?,?,?,?)").run(name,email,phone,hash,role,smsOptIn?1:0);
  req.session.user={id:result.lastInsertRowid,name,email,phone,role};
  res.json({user:userSafe(req.session.user)});
 } catch(e){ res.status(400).json({error:e.code==="SQLITE_CONSTRAINT_UNIQUE"?"Email already registered.":"Could not create account."}); }
});
app.post("/api/login", async (req,res) => {
 const email=clean(req.body.email,160).toLowerCase(), password=String(req.body.password||"");
 const u=db.prepare("SELECT * FROM users WHERE email=?").get(email);
 if(!u || !(await bcrypt.compare(password,u.password_hash))) return res.status(401).json({error:"Incorrect email or password."});
 req.session.user={id:u.id,name:u.name,email:u.email,phone:u.phone,role:u.role};
 res.json({user:userSafe(req.session.user)});
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/me",(req,res)=>res.json({user:req.session.user?userSafe(req.session.user):null}));

app.post("/api/donor",requireAuth,(req,res)=>{
 const b=req.body;
 const age=Number(b.age), group=clean(b.blood_group,3);
 if(!Number.isInteger(age)||age<18||age>65||!BLOOD_GROUPS.includes(group)||!clean(b.address,300)||!clean(b.health_status,500)||!clean(b.illness_last_7_days,10)||!clean(b.medicines_last_7_days,10))
  return res.status(400).json({error:"Check required donor details. Donor registration is limited to ages 18–65 in this demo; clinical eligibility must be assessed by a qualified professional."});
 db.prepare(`INSERT INTO donors(user_id,age,blood_group,address,last_donation,health_status,illness_last_7_days,medicines_last_7_days,eligible_ack)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET age=excluded.age,blood_group=excluded.blood_group,address=excluded.address,last_donation=excluded.last_donation,health_status=excluded.health_status,illness_last_7_days=excluded.illness_last_7_days,medicines_last_7_days=excluded.medicines_last_7_days,eligible_ack=excluded.eligible_ack`)
 .run(req.session.user.id,age,group,clean(b.address,300),clean(b.last_donation,30),clean(b.health_status,500),clean(b.illness_last_7_days,10),clean(b.medicines_last_7_days,10),b.eligible_ack?1:0);
 res.json({ok:true,message:"Donor profile saved. A blood bank/doctor must confirm eligibility before donation."});
});
app.get("/api/donors",requireAuth,(req,res)=>{
 const group=clean(req.query.group,3);
 const rows=db.prepare(`SELECT d.id,u.name,u.phone,d.age,d.blood_group,d.address,d.last_donation
 FROM donors d JOIN users u ON u.id=d.user_id WHERE (?='' OR d.blood_group=?) ORDER BY d.created_at DESC LIMIT 100`).all(group,group);
 res.json({donors:rows});
});
app.post("/api/requests",requireAuth,async(req,res)=>{
 const b=req.body, age=Number(b.age), units=Number(b.units), group=clean(b.blood_group,3);
 if(!clean(b.patient_name,100)||!Number.isInteger(age)||age<0||age>120||!BLOOD_GROUPS.includes(group)||!Number.isInteger(units)||units<1||units>20||!clean(b.hospital,180)||!clean(b.address,300)||!clean(b.contact,25)||!["Routine","Urgent","Emergency"].includes(b.urgency))
  return res.status(400).json({error:"Please complete all required blood request fields."});
 const result=db.prepare(`INSERT INTO blood_requests(user_id,patient_name,age,blood_group,units,hospital,address,contact,urgency,details)
 VALUES(?,?,?,?,?,?,?,?,?,?)`).run(req.session.user.id,clean(b.patient_name,100),age,group,units,clean(b.hospital,180),clean(b.address,300),clean(b.contact,25),b.urgency,clean(b.details,500));
 const request={id:result.lastInsertRowid,patient_name:clean(b.patient_name,100),age,blood_group:group,units,hospital:clean(b.hospital,180),address:clean(b.address,300),contact:clean(b.contact,25),urgency:b.urgency};
 io.to("community").emit("blood-request",request);
 // SMS broadcast to registered users who explicitly opted in. Twilio credentials and
 // applicable Indian SMS/DLT compliance are required; messages are not sent without consent.
 if(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER){
  try {
   const twilio=require("twilio")(process.env.TWILIO_ACCOUNT_SID,process.env.TWILIO_AUTH_TOKEN);
   const targets=db.prepare("SELECT phone FROM users WHERE sms_opt_in=1 AND id<>?").all(req.session.user.id);
   const message=`e-Raktsaathi community alert: ${group} blood needed (${b.urgency}) at ${clean(b.hospital,100)}, ${clean(b.address,100)}. If you know someone who may help, please share this alert. Verify availability with the hospital/blood bank. Reply STOP to opt out if supported by your SMS provider.`;
   await Promise.allSettled(targets.map(row=>twilio.messages.create({from:process.env.TWILIO_PHONE_NUMBER,to:row.phone,body:message})));
  } catch(e){ console.error("SMS broadcast failed:",e.message); }
 }
 res.json({ok:true,id:result.lastInsertRowid,message:"Request published. Signed-in community members have been notified."});
});
app.get("/api/requests",requireAuth,(req,res)=>{
 const rows=db.prepare(`SELECT id,patient_name,age,blood_group,units,hospital,address,contact,urgency,status,created_at FROM blood_requests WHERE status='Open' ORDER BY created_at DESC LIMIT 100`).all();
 res.json({requests:rows});
});
app.post("/api/camps",requireAuth,(req,res)=>{
 const b=req.body;
 if(!clean(b.title,120)||!clean(b.venue,200)||!clean(b.event_date,20)||!clean(b.event_time,20)||!clean(b.contact,25))
  return res.status(400).json({error:"Complete the camp title, venue, date, time and contact."});
 db.prepare("INSERT INTO camps(organizer_id,title,venue,event_date,event_time,contact,description) VALUES(?,?,?,?,?,?,?)")
 .run(req.session.user.id,clean(b.title,120),clean(b.venue,200),clean(b.event_date,20),clean(b.event_time,20),clean(b.contact,25),clean(b.description,500));
 res.json({ok:true,message:"Camp created."});
});
app.get("/api/camps",requireAuth,(req,res)=>{
 res.json({camps:db.prepare(`SELECT c.id,c.title,c.venue,c.event_date,c.event_time,c.contact,c.description,u.name AS organizer
 FROM camps c JOIN users u ON u.id=c.organizer_id ORDER BY c.event_date ASC LIMIT 100`).all()});
});
app.post("/api/camps/:id/register",requireAuth,(req,res)=>{
 try { db.prepare("INSERT INTO camp_registrations(camp_id,user_id) VALUES(?,?)").run(Number(req.params.id),req.session.user.id); res.json({ok:true,message:"You are registered for this camp."}); }
 catch(e){res.status(400).json({error:"Could not register. You may already be registered, or the camp does not exist."});}
});
app.get("/api/admin/summary",requireAdmin,(req,res)=>{
 const count=table=>db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
 res.json({users:count("users"),donors:count("donors"),requests:count("blood_requests"),camps:count("camps")});
});
app.get("/api/admin/requests",requireAdmin,(req,res)=>{
 res.json({requests:db.prepare("SELECT * FROM blood_requests ORDER BY created_at DESC LIMIT 200").all()});
});
app.patch("/api/admin/requests/:id",requireAdmin,(req,res)=>{
 const status=clean(req.body.status,20);
 if(!["Open","Fulfilled","Closed"].includes(status)) return res.status(400).json({error:"Invalid status."});
 db.prepare("UPDATE blood_requests SET status=? WHERE id=?").run(status,Number(req.params.id)); res.json({ok:true});
});

app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
const port=Number(process.env.PORT)||3000;
server.listen(port,()=>console.log(`e-Raktsaathi running at http://localhost:${port}`));
