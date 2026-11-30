const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("Set JWT_SECRET to a random string of at least 32 characters.");
  process.exit(1);
}

const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "chatly.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

const initialData = {
  users: [],
  rooms: [
    { id: "lobby", name: "The Lobby", description: "The place where everyone meets", createdAt: Date.now() },
    { id: "after-hours", name: "After Hours", description: "Late-night conversations", createdAt: Date.now() }
  ],
  messages: []
};
let db = initialData;
try {
  if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
} catch (error) {
  console.error("Could not read data/chatly.json:", error.message);
  process.exit(1);
}
let saveQueue = Promise.resolve();
function saveDb() {
  const snapshot = JSON.stringify(db, null, 2);
  saveQueue = saveQueue.then(() => new Promise((resolve, reject) => {
    const temp = DB_FILE + ".tmp";
    fs.writeFile(temp, snapshot, err => {
      if (err) return reject(err);
      fs.rename(temp, DB_FILE, err2 => err2 ? reject(err2) : resolve());
    });
  })).catch(err => console.error("Database save failed:", err));
  return saveQueue;
}

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

function cleanText(value, max = 1000) {
  return String(value || "").trim().slice(0, max);
}
function publicUser(user) {
  return { id: user.id, username: user.username, displayName: user.displayName, avatar: user.avatar || "" };
}
function sign(user) {
  return jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: "14d" });
}
function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = db.users.find(u => u.id === payload.id);
    if (!req.user) return res.status(401).json({ error: "Account not found." });
    next();
  } catch {
    res.status(401).json({ error: "Please sign in again." });
  }
}
function roomExists(id) { return db.rooms.some(room => room.id === id); }

app.get("/api/config", (req, res) => res.json({ inviteRequired: Boolean(process.env.INVITE_CODE) }));

app.post("/api/register", async (req, res) => {
  const username = cleanText(req.body.username, 20).toLowerCase();
  const displayName = cleanText(req.body.displayName, 32);
  const password = String(req.body.password || "");
  const inviteCode = String(req.body.inviteCode || "");
  if (process.env.INVITE_CODE && inviteCode !== process.env.INVITE_CODE)
    return res.status(403).json({ error: "That invite code is not correct." });
  if (!/^[a-z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: "Username must be 3–20 characters (letters, numbers, underscores)." });
  if (db.users.some(u => u.username === username))
    return res.status(409).json({ error: "That username is already taken." });
  if (password.length < 8)
    return res.status(400).json({ error: "Use a password with at least 8 characters." });
  if (!displayName) return res.status(400).json({ error: "Add a display name." });
  const user = {
    id: crypto.randomUUID(), username, displayName,
    passwordHash: await bcrypt.hash(password, 12),
    avatar: "", createdAt: Date.now()
  };
  db.users.push(user);
  await saveDb();
  res.json({ token: sign(user), user: publicUser(user) });
});

app.post("/api/login", async (req, res) => {
  const username = cleanText(req.body.username, 20).toLowerCase();
  const user = db.users.find(u => u.username === username);
  if (!user || !(await bcrypt.compare(String(req.body.password || ""), user.passwordHash)))
    return res.status(401).json({ error: "Username or password is incorrect." });
  res.json({ token: sign(user), user: publicUser(user) });
});

app.get("/api/me", auth, (req, res) => res.json({ user: publicUser(req.user) }));
app.get("/api/people", auth, (req, res) =>
  res.json({ people: db.users.filter(u => u.id !== req.user.id).map(publicUser) })
);
app.get("/api/rooms", auth, (req, res) => res.json({ rooms: db.rooms }));

app.post("/api/rooms", auth, async (req, res) => {
  const name = cleanText(req.body.name, 32);
  const description = cleanText(req.body.description, 90);
  if (!name) return res.status(400).json({ error: "Give the room a name." });
  const room = { id: crypto.randomUUID(), name, description, createdAt: Date.now() };
  db.rooms.push(room);
  await saveDb();
  io.emit("rooms:changed");
  res.json({ room });
});

app.get("/api/messages/:target", auth, (req, res) => {
  const target = req.params.target;
  const isRoom = roomExists(target);
  const isPerson = db.users.some(u => u.id === target && u.id !== req.user.id);
  if (!isRoom && !isPerson) return res.status(404).json({ error: "Chat not found." });
  const messages = db.messages.filter(m =>
    isRoom ? m.roomId === target : m.direct && (
      (m.senderId === req.user.id && m.recipientId === target) ||
      (m.senderId === target && m.recipientId === req.user.id)
    )
  ).slice(-150).map(m => ({ ...m, mine: m.senderId === req.user.id }));
  res.json({ messages });
});

app.patch("/api/profile", auth, async (req, res) => {
  const displayName = cleanText(req.body.displayName, 32);
  const avatar = cleanText(req.body.avatar, 500);
  if (!displayName) return res.status(400).json({ error: "Display name cannot be empty." });
  if (avatar && !/^https:\/\/|^data:image\//i.test(avatar))
    return res.status(400).json({ error: "Avatar must be an HTTPS image URL or image data URL." });
  req.user.displayName = displayName;
  req.user.avatar = avatar;
  await saveDb();
  res.json({ user: publicUser(req.user) });
});

app.use("/api", (req, res) => res.status(404).json({ error: "API route not found." }));

const online = new Map();
function emitPresence() {
  io.emit("presence", Array.from(online.values()).map(publicUser));
}
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.users.find(u => u.id === payload.id);
    if (!user) return next(new Error("Account not found"));
    socket.user = user;
    next();
  } catch { next(new Error("Please sign in again")); }
});

io.on("connection", socket => {
  const user = socket.user;
  online.set(user.id, user);
  emitPresence();

  socket.on("chat:join", target => {
    for (const room of socket.rooms) if (room !== socket.id) socket.leave(room);
    if (roomExists(target)) socket.join("room:" + target);
    else if (db.users.some(u => u.id === target && u.id !== user.id))
      socket.join("dm:" + [user.id, target].sort().join(":"));
  });

  socket.on("message:send", async payload => {
    const text = cleanText(payload?.text, 2000);
    const target = cleanText(payload?.target, 80);
    if (!text || !target) return;
    const isRoom = roomExists(target);
    const recipient = db.users.find(u => u.id === target && u.id !== user.id);
    if (!isRoom && !recipient) return;
    const message = {
      id: crypto.randomUUID(), senderId: user.id, senderName: user.displayName,
      senderAvatar: user.avatar || "", text, createdAt: Date.now(),
      ...(isRoom ? { roomId: target, direct: false } : { recipientId: target, direct: true })
    };
    db.messages.push(message);
    if (db.messages.length > 10000) db.messages = db.messages.slice(-10000);
    await saveDb();
    const outgoing = { ...message, mine: false };
    if (isRoom) io.to("room:" + target).emit("message:new", outgoing);
    else io.to("dm:" + [user.id, target].sort().join(":")).emit("message:new", outgoing);
  });

  socket.on("typing", payload => {
    const target = cleanText(payload?.target, 80);
    if (roomExists(target)) socket.to("room:" + target).emit("typing", { user: user.displayName, target });
    else if (db.users.some(u => u.id === target && u.id !== user.id))
      socket.to("dm:" + [user.id, target].sort().join(":")).emit("typing", { user: user.displayName, target });
  });

  socket.on("disconnect", () => {
    const stillConnected = Array.from(io.sockets.sockets.values()).some(s => s.user?.id === user.id);
    if (!stillConnected) online.delete(user.id);
    emitPresence();
  });
});

server.listen(PORT, () => console.log("Chatly listening on port " + PORT));
